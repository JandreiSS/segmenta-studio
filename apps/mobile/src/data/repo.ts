/**
 * Acesso ao Supabase (Fase 4). Toda leitura passa pelo RLS com o token do
 * usuário; toda escrita sensível passa pelas RPCs de supabase/migrations, que
 * também gravam o log de auditoria com hash SHA-256 encadeado.
 */
import type { PostgrestError } from '@supabase/supabase-js';

import {
  type ProjectAnalysisRow,
  toAnalysis,
  toAuditLog,
  toBatch,
  toConsensus,
  toImage,
  toProject,
  toUser,
  toVersion,
} from '@/data/mappers';
import { getSignedImageUrls } from '@/services/cloudflare';
import { deviceLabel } from '@/services/device';
import { ApiError, invokeFunction, rpc, supabase } from '@/services/supabase';
import { keyFromName, type ProjectLabel } from '@/utils/classes';
import type {
  AnalysisVersion,
  AuditLog,
  Batch,
  ComparisonResult,
  DbAnalysisVersion,
  DbAuditLog,
  DbBatch,
  DbConsensusResult,
  DbImage,
  DbImageStatus,
  DbProfile,
  DbProject,
  EvaluatorAnalysis,
  ImageItem,
  MySession,
  OpenAnalysisResult,
  Project,
  ProjectMember,
  ReevaluationInfo,
  RpcFailure,
  SaveVersionResult,
  User,
  UserRole,
} from '@/types';

async function rows<T>(query: PromiseLike<{ data: unknown; error: PostgrestError | null }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new ApiError(error.message, error.code);
  return (data ?? []) as T[];
}

const unique = <T,>(list: T[]) => Array.from(new Set(list));
const AUDIT_LIMIT = 500;

export interface RoleData {
  users: User[];
  projects: Project[];
  batches: Batch[];
  images: ImageItem[];
  analyses: EvaluatorAnalysis[];
  auditLogs: AuditLog[];
  /** imageId → análises finalizadas (fila do validador). */
  validationFinalized: Record<string, number>;
  imageVersions: Record<string, string>; // imageId → imageVersionId
  /** R-27: equipes dos projetos (só o gestor carrega). */
  projectMembers?: ProjectMember[];
  /** R-24: classes de cada projeto (gestor e admin). */
  labelsByProject?: Record<string, ProjectLabel[]>;
}

interface VersionRow {
  id: string;
  image_id: string;
  version_number: number;
  width_px: number;
  height_px: number;
}

function latestVersions(list: VersionRow[]) {
  const map: Record<string, VersionRow> = {};
  for (const v of list) if (!map[v.image_id] || map[v.image_id].version_number < v.version_number) map[v.image_id] = v;
  return map;
}

// --- Sessão --------------------------------------------------------------------------

export const loadMySession = () => rpc<MySession>('my_session');

export async function loadProfile(id: string): Promise<User | null> {
  const list = await rows<DbProfile>(supabase.from('profiles').select('*').eq('id', id));
  return list[0] ? toUser(list[0]) : null;
}

// --- Leitura por papel ----------------------------------------------------------------

export async function loadRoleData(role: UserRole, me: User): Promise<RoleData> {
  const data = await (role === 'Avaliador' ? loadEvaluator(me)
    : role === 'Validador' ? loadValidator(me)
    : role === 'Gestor' ? loadManager(me)
    : loadAdmin(me));
  return { ...data, projectMembers: data.projectMembers ?? [], labelsByProject: data.labelsByProject ?? {} };
}

async function loadEvaluator(me: User): Promise<RoleData> {
  const own = await rows<ProjectAnalysisRow>(supabase.from('v_project_analyses').select('*').eq('evaluator_id', me.id));
  const imageIds = unique(own.map((r) => r.image_id));
  if (!imageIds.length) return { users: [me], projects: [], batches: [], images: [], analyses: [], auditLogs: [], validationFinalized: {}, imageVersions: {} };

  const [images, versions] = await Promise.all([
    rows<DbImage>(supabase.from('images').select('*').in('id', imageIds)),
    rows<VersionRow>(supabase.from('image_versions').select('id, image_id, version_number, width_px, height_px').in('image_id', imageIds)),
  ]);
  const batches = await rows<DbBatch>(supabase.from('batches').select('*').in('id', unique(images.map((i) => i.batch_id))));
  const latest = latestVersions(versions);
  const urls = await getSignedImageUrls(Object.values(latest).map((v) => v.id));

  return {
    users: [me],
    projects: [],
    batches: batches.map((b) => toBatch(b, [me], images.filter((i) => i.batch_id === b.id).length, 0)),
    images: images.map((i) => {
      const b = batches.find((x) => x.id === i.batch_id);
      const v = latest[i.id];
      const mine = own.find((r) => r.image_id === i.id);
      return toImage(i, {
        batch: b && { name: b.name, n: b.evaluators_per_image },
        version: v && { id: v.id, width: v.width_px, height: v.height_px },
        url: v && urls[v.id],
        evaluatorIds: [me.id], // o avaliador não sabe quem mais recebeu a imagem (RF-27)
        anyStarted: (mine?.current_version ?? 0) > 0,
      });
    }),
    analyses: withReevaluations(own.map((r) => toAnalysis(r)), await loadReevaluations(own.map((r) => r.analysis_id))),
    auditLogs: [],
    validationFinalized: {},
    imageVersions: Object.fromEntries(Object.values(latest).map((v) => [v.image_id, v.id])),
  };
}

interface QueueRow {
  image_id: string;
  image_code: string;
  status: DbImageStatus;
  batch_id: string;
  batch_name: string;
  project_id: string;
  organ: string | null;
  optical_magnification: string | null;
  evaluators_per_image: number;
  finalized_count: number;
  ready_since: string;
  image_version_id: string | null;
  width_px: number | null;
  height_px: number | null;
}

async function loadValidator(me: User): Promise<RoleData> {
  const queue = await rpc<QueueRow[]>('validation_queue', { p_include_validated: true });
  const urls = await getSignedImageUrls(queue.map((q) => q.image_version_id).filter((v): v is string => !!v));
  const images: ImageItem[] = queue.map((q) => ({
    id: q.image_id,
    code: q.image_code,
    batchId: q.batch_id,
    batchName: q.batch_name,
    imageUrl: (q.image_version_id && urls[q.image_version_id]) || '',
    opticalMagnification: q.optical_magnification ?? '—',
    organ: q.organ ?? 'Não informado',
    uploadedAt: q.ready_since,
    width: q.width_px ?? 1,
    height: q.height_px ?? 1,
    assignedEvaluatorIds: [], // a fila do banco já exclui imagens que o validador anotou (RN-08)
    requiredEvaluatorsCount: q.evaluators_per_image,
    status: q.status === 'validada' ? 'validada' : 'pronta_para_validacao',
    consensusResult:
      q.status === 'validada'
        ? { id: '', imageId: q.image_id, validatorId: '', validatorName: '', classCounts: {}, justification: '', frozenAt: q.ready_since, isImmutable: true, hashSHA256: '' }
        : undefined,
  }));
  return {
    users: [me],
    projects: [],
    batches: [],
    images,
    analyses: [],
    auditLogs: [],
    validationFinalized: Object.fromEntries(queue.map((q) => [q.image_id, Number(q.finalized_count)])),
    imageVersions: Object.fromEntries(queue.filter((q) => q.image_version_id).map((q) => [q.image_id, q.image_version_id as string])),
  };
}

async function loadManager(me: User): Promise<RoleData> {
  const projects = await rows<DbProject>(supabase.from('projects').select('*').eq('manager_id', me.id).order('created_at'));
  const pids = projects.map((p) => p.id);
  if (!pids.length) return { users: [me], projects: [], batches: [], images: [], analyses: [], auditLogs: [], validationFinalized: {}, imageVersions: {} };

  const [batches, images, versions, analysisRows, consensus, profiles, logs, memberRows, candidates, labelRows] = await Promise.all([
    rows<DbBatch>(supabase.from('batches').select('*').in('project_id', pids).order('created_at', { ascending: false })),
    rows<DbImage>(supabase.from('images').select('*').in('project_id', pids).order('code')),
    rows<VersionRow>(supabase.from('image_versions').select('id, image_id, version_number, width_px, height_px, images!inner(project_id)').in('images.project_id', pids)),
    rows<ProjectAnalysisRow>(supabase.from('v_project_analyses').select('*').in('project_id', pids)),
    rows<DbConsensusResult>(supabase.from('consensus_results').select('*, images!inner(project_id)').in('images.project_id', pids)),
    rows<DbProfile>(supabase.from('profiles').select('*').order('name')),
    rows<DbAuditLog>(supabase.from('audit_logs').select('*').in('project_id', pids).order('id', { ascending: false }).limit(AUDIT_LIMIT)),
    rows<DbProjectMember>(supabase.from('project_members').select('*').in('project_id', pids).order('added_at')),
    rpc<TeamCandidate[]>('team_candidates').catch(() => [] as TeamCandidate[]),
    loadLabels(pids),
  ]);
  const users = profiles.map(toUser);
  // R-27: candidatos à equipe (um validador novo não aparece pelo RLS de profiles).
  for (const c of candidates ?? []) {
    if (!users.some((u) => u.id === c.id)) {
      users.push({ id: c.id, name: c.name, email: c.email, roles: c.roles.map((r) => (r === 'avaliador' ? 'Avaliador' : 'Validador')), isActive: true, createdAt: '' });
    }
  }
  if (!users.some((u) => u.id === me.id)) users.push(me);
  const latest = latestVersions(versions);
  const urls = await getSignedImageUrls(Object.values(latest).map((v) => v.id));

  const mappedImages = images.map((i) => {
    const b = batches.find((x) => x.id === i.batch_id);
    const v = latest[i.id];
    const imageAnalyses = analysisRows.filter((r) => r.image_id === i.id);
    const c = consensus.find((x) => x.image_id === i.id);
    return toImage(i, {
      batch: b && { name: b.name, n: b.evaluators_per_image },
      version: v && { id: v.id, width: v.width_px, height: v.height_px },
      url: v && urls[v.id],
      evaluatorIds: imageAnalyses.map((r) => r.evaluator_id),
      anyStarted: imageAnalyses.some((r) => r.current_version > 0),
      consensus: c && toConsensus(c, users),
    });
  });

  return {
    users,
    projectMembers: memberRows.map(toMember),
    labelsByProject: labelRows,
    projects: projects.map((p) => toProject(p, users, batches.filter((b) => b.project_id === p.id).length)),
    batches: batches.map((b) => {
      const imgs = mappedImages.filter((i) => i.batchId === b.id);
      return toBatch(b, users, imgs.length, imgs.filter((i) => i.status === 'validada').length);
    }),
    images: mappedImages,
    analyses: withReevaluations(analysisRows.map((r) => toAnalysis(r)), await loadReevaluations(analysisRows.map((r) => r.analysis_id))),
    auditLogs: logs.map(toAuditLog),
    validationFinalized: {},
    imageVersions: Object.fromEntries(Object.values(latest).map((v) => [v.image_id, v.id])),
  };
}

async function loadAdmin(me: User): Promise<RoleData> {
  const [profiles, projects, batches, logs] = await Promise.all([
    rows<DbProfile>(supabase.from('profiles').select('*').order('name')),
    rows<DbProject>(supabase.from('projects').select('*').order('created_at')),
    rows<DbBatch>(supabase.from('batches').select('*')),
    rows<DbAuditLog>(supabase.from('audit_logs').select('*').order('id', { ascending: false }).limit(AUDIT_LIMIT)),
  ]);
  const labelsByProject = await loadLabels(projects.map((p) => p.id)).catch(() => ({}));
  const users = profiles.map(toUser);
  return {
    labelsByProject,
    users: users.length ? users : [me],
    projects: projects.map((p) => toProject(p, users, batches.filter((b) => b.project_id === p.id).length)),
    batches: batches.map((b) => toBatch(b, users, 0, 0)),
    images: [], // o admin não vê imagens nem anotações (papel do sistema, não do estudo)
    analyses: [],
    auditLogs: logs.map(toAuditLog),
    validationFinalized: {},
    imageVersions: {},
  };
}

// --- Avaliador -----------------------------------------------------------------------

export const openAnalysis = (analysisId: string) =>
  rpc<OpenAnalysisResult | RpcFailure>('open_analysis', { p_analysis_id: analysisId, p_device: deviceLabel() });

export async function loadHistory(analysisId: string): Promise<AnalysisVersion[]> {
  const list = await rows<DbAnalysisVersion>(
    supabase.from('analysis_versions').select('*').eq('analysis_id', analysisId).order('version_number', { ascending: false }),
  );
  return list.map(toVersion);
}

export async function loadPreAnnotation(imageVersionId: string) {
  const list = await rows<{ pre_annotation: unknown[] | null }>(supabase.from('image_versions').select('pre_annotation').eq('id', imageVersionId));
  return (list[0]?.pre_annotation ?? []) as import('@/types').AnnotationMark[];
}

export const saveVersion = (analysisId: string, base: number, marks: unknown[], observation: string) =>
  rpc<SaveVersionResult | RpcFailure>('save_analysis_version', {
    p_analysis_id: analysisId,
    p_base_version: base,
    p_marks: marks,
    p_observation: observation,
    p_device: deviceLabel(),
    p_kind: 'manual', // R-28: só o salvar de propósito cria versão
  });

// R-28: rascunho da análise no servidor. Uma linha por análise, sobrescrita; não cria
// versão nem entra no log. Some sozinho quando nasce uma versão (salvar, finalizar, restaurar).
export interface ServerDraft {
  ok: boolean;
  error?: string;
  draft: true | null;
  marks?: unknown[];
  observation?: string;
  base_version?: number;
  updated_at?: string;
}

export const saveDraft = (analysisId: string, base: number, marks: unknown[], observation: string) =>
  rpc<{ ok: boolean; error?: string; saved_at?: string }>('save_analysis_draft', {
    p_analysis_id: analysisId,
    p_base_version: base,
    p_marks: marks,
    p_observation: observation,
    p_device: deviceLabel(),
  });

export const getDraft = (analysisId: string) => rpc<ServerDraft>('get_analysis_draft', { p_analysis_id: analysisId });

export const discardDraft = (analysisId: string) => rpc<{ ok: boolean }>('discard_analysis_draft', { p_analysis_id: analysisId });

export const finalizeVersion = (analysisId: string, base: number, marks: unknown[], observation: string) =>
  rpc<SaveVersionResult | RpcFailure>('finalize_analysis', {
    p_analysis_id: analysisId,
    p_base_version: base,
    p_marks: marks,
    p_observation: observation,
    p_device: deviceLabel(),
  });

export const restoreVersion = (analysisId: string, versionNumber: number, base: number) =>
  rpc<SaveVersionResult | RpcFailure>('restore_analysis_version', {
    p_analysis_id: analysisId,
    p_version_number: versionNumber,
    p_base_version: base,
    p_device: deviceLabel(),
  });

// --- Validador ------------------------------------------------------------------------

export const loadComparison = (imageId: string) =>
  rpc<ComparisonResult | RpcFailure>('get_comparison', { p_image_id: imageId, p_device: deviceLabel() });

/** R-09: fecha adotando uma análise ou gravando as marcações de consenso (sem índice). */
export function submitValidation(input: {
  imageId: string;
  adoptedBlindCode?: string;
  consensusMarks?: unknown[];
  justification: string;
}) {
  return rpc<{ ok: boolean; error?: string }>('submit_validation', {
    p_image_id: input.imageId,
    p_kind: input.adoptedBlindCode ? 'escolha' : 'consenso',
    p_justification: input.justification,
    p_adopted_blind_code: input.adoptedBlindCode ?? null,
    p_consensus_marks: input.adoptedBlindCode ? null : (input.consensusMarks ?? []),
    p_device: deviceLabel(),
  });
}

// --- Gestor ---------------------------------------------------------------------------

/** Chave do formulário (request_id): repetir o envio não cria outra linha (ON CONFLICT DO NOTHING). */
const ONCE = { onConflict: 'request_id', ignoreDuplicates: true } as const;

export async function createBatch(projectId: string, name: string, n: number, description: string, requestId: string) {
  const existing = await rows<{ code: string }>(supabase.from('batches').select('code').eq('project_id', projectId));
  let seq = existing.length + 1;
  for (let attempt = 0; attempt < 5; attempt++, seq++) {
    const code = `LT${String(seq).padStart(2, '0')}`;
    if (existing.some((b) => b.code === code)) continue;
    const { error } = await supabase
      .from('batches')
      .upsert({ project_id: projectId, code, name, description, evaluators_per_image: n, request_id: requestId }, ONCE);
    if (!error) return;
    if (error.code !== '23505') throw new ApiError(error.message, error.code); // 23505 = código repetido: tenta o próximo
  }
  throw new ApiError('Não foi possível gerar o código do lote.', 'BATCH_CODE');
}

export const assignEvaluators = (imageIds: string[], evaluatorIds: string[]) =>
  rpc<{ ok: boolean; created?: number; error?: string }>('assign_evaluators', {
    p_image_ids: imageIds,
    p_evaluator_ids: evaluatorIds,
    p_device: deviceLabel(),
  });

export const setPreAnnotation = (imageVersionId: string, marks: unknown[]) =>
  rpc<{ ok: boolean }>('set_pre_annotation', { p_image_version_id: imageVersionId, p_marks: marks, p_device: deviceLabel() });

// --- Admin ----------------------------------------------------------------------------

export const adminUpdateUser = (userId: string, patch: { roles?: string[]; isActive?: boolean }) =>
  rpc<{ ok: boolean }>('admin_update_user', {
    p_user_id: userId,
    p_roles: patch.roles ?? null,
    p_is_active: patch.isActive ?? null,
  });

export async function createProject(name: string, description: string, managerId: string, requestId: string, keepMetadata = false) {
  const abbr = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 8) || 'ESTUDO';
  const code = `${abbr}-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const { error } = await supabase.from('projects').upsert({ code, name, description, manager_id: managerId, request_id: requestId, keep_metadata: keepMetadata }, ONCE);
  if (error) throw new ApiError(error.message, error.code);
}

// --- Classes do projeto (R-24) ------------------------------------------------------

interface DbLabelRow {
  project_id: string;
  key: string;
  name: string;
  color: string;
  symbol: ProjectLabel['symbol'];
  is_active: boolean;
  sort_order: number;
}

/** Classes de cada projeto, na ordem do projeto (inclui as inativas). */
export async function loadLabels(projectIds: string[]): Promise<Record<string, ProjectLabel[]>> {
  if (!projectIds.length) return {};
  const list = await rows<DbLabelRow>(supabase.from('labels').select('project_id, key, name, color, symbol, is_active, sort_order')
    .in('project_id', projectIds).order('sort_order'));
  const byProject: Record<string, ProjectLabel[]> = {};
  for (const l of list) {
    (byProject[l.project_id] ??= []).push({ key: l.key, name: l.name, color: l.color, symbol: l.symbol, isActive: l.is_active, sortOrder: l.sort_order });
  }
  return byProject;
}

/** R-24: cria uma classe; a chave nasce do nome e fica fixa (renomear não muda a chave). */
export async function createLabel(
  projectId: string,
  data: { name: string; color: string; symbol: ProjectLabel['symbol'] },
  existing: { key: string; sortOrder: number }[],
) {
  const { error } = await supabase.from('labels').insert({
    project_id: projectId,
    key: keyFromName(data.name, existing.map((l) => l.key)),
    name: data.name.trim(),
    color: data.color,
    symbol: data.symbol,
    sort_order: Math.max(0, ...existing.map((l) => l.sortOrder)) + 1,
  });
  if (error) throw new ApiError(error.message, error.code);
}

export interface LabelPatch {
  name?: string;
  color?: string;
  symbol?: ProjectLabel['symbol'];
  isActive?: boolean;
  sortOrder?: number;
}

/** R-24: renomeia, recolore, troca o símbolo, reordena ou (des)ativa. O banco registra no log. */
export async function updateLabel(projectId: string, key: string, patch: LabelPatch) {
  const changes: Record<string, unknown> = {};
  if (patch.name !== undefined) changes.name = patch.name.trim();
  if (patch.color !== undefined) changes.color = patch.color;
  if (patch.symbol !== undefined) changes.symbol = patch.symbol;
  if (patch.isActive !== undefined) changes.is_active = patch.isActive;
  if (patch.sortOrder !== undefined) changes.sort_order = patch.sortOrder;
  const { data, error } = await supabase.from('labels').update(changes).eq('project_id', projectId).eq('key', key).select('key');
  if (error) throw new ApiError(error.message, error.code);
  if (!data?.length) throw new ApiError('Só o administrador e o gestor do projeto editam as classes.', '42501');
}

// --- Equipe do projeto (R-27) ---------------------------------------------------------

interface DbProjectMember {
  project_id: string;
  profile_id: string;
  role: 'avaliador' | 'validador';
  added_at: string;
  removed_at: string | null;
}

interface TeamCandidate {
  id: string;
  name: string;
  email: string;
  roles: ('avaliador' | 'validador')[];
}

const toMember = (m: DbProjectMember): ProjectMember => ({
  projectId: m.project_id,
  profileId: m.profile_id,
  role: m.role === 'avaliador' ? 'Avaliador' : 'Validador',
  addedAt: m.added_at,
  removedAt: m.removed_at,
});

/** Quem está na equipe agora, no projeto e no papel pedidos. */
export const teamOf = (members: ProjectMember[], projectId: string | null | undefined, role: ProjectMember['role']) =>
  members.filter((m) => m.projectId === projectId && m.role === role && !m.removedAt).map((m) => m.profileId);

const roleToDb = (role: ProjectMember['role']) => (role === 'Avaliador' ? 'avaliador' : 'validador');

export const addProjectMember = (projectId: string, profileId: string, role: ProjectMember['role']) =>
  rpc<{ ok: boolean; error?: string; already?: boolean }>('add_project_member', {
    p_project_id: projectId, p_profile_id: profileId, p_role: roleToDb(role), p_device: deviceLabel(),
  });

/** Convite pelo e-mail (contas de cadastro aberto não veem a lista de usuários). */
export const addProjectMemberByEmail = (projectId: string, email: string, role: ProjectMember['role']) =>
  rpc<{ ok: boolean; error?: string; already?: boolean }>('add_project_member_by_email', {
    p_project_id: projectId, p_email: email.trim(), p_role: roleToDb(role), p_device: deviceLabel(),
  });

// --- Projetos com as imagens no Google Drive -----------------------------------------

export const createDriveProject = (name: string, description: string, requestId: string) =>
  rpc<{ ok: boolean; project_id: string; code: string; error?: string }>('create_drive_project', {
    p_name: name, p_description: description, p_request_id: requestId,
  });

export const createDriveBatch = (projectId: string, name: string, folderId: string, n: number, requestId: string) =>
  rpc<{ ok: boolean; batch_id?: string; code?: string; error?: string }>('create_drive_batch', {
    p_project_id: projectId, p_name: name, p_folder_id: folderId, p_evaluators_per_image: n, p_request_id: requestId,
  });

export interface DriveSyncResult {
  ok: boolean;
  total: number;
  imported: string[];
  already: number;
  duplicates: string[];
  rejected: { name: string; reason: string }[];
  ignored: number;
  /** Imagens que receberam a pré-anotação (anotações prontas da pasta). */
  pre_annotated?: number;
}

/** Prévia da pasta do lote: imagens e anotações prontas (YOLO/LabelMe) encontradas. */
export interface DriveSyncPreview {
  ok: boolean;
  images: number;
  annotation_files: number;
  /** Imagens com arquivo de anotação de mesmo nome. */
  matched: number;
  classes: { name: string; count: number }[];
  has_shapes: boolean;
  skipped_lines: number;
  annotation_errors: { name: string; reason: string }[];
}

/** Traz para o lote as imagens novas da pasta do Drive (Edge Function drive-sync). */
export const syncDriveBatch = (batchId: string, annotations?: { mapping: Record<string, string | null>; mode: 'caixas' | 'pontos' }) =>
  invokeFunction<DriveSyncResult>('drive-sync', { batch_id: batchId, device: deviceLabel(), ...(annotations ? { annotations } : {}) });

export const previewDriveBatch = (batchId: string) =>
  invokeFunction<DriveSyncPreview>('drive-sync', { batch_id: batchId, preview: true, device: deviceLabel() });

export const removeProjectMember = (projectId: string, profileId: string, role: ProjectMember['role']) =>
  rpc<{ ok: boolean; error?: string; suspended?: number }>('remove_project_member', {
    p_project_id: projectId, p_profile_id: profileId, p_role: roleToDb(role), p_device: deviceLabel(),
  });

/** R-27: análises finalizadas de quem saiu da equipe, para o gestor decidir se contam. */
export interface RemovedMemberAnalysis {
  analysis_id: string;
  image_id: string;
  image_code: string;
  image_status: string;
  blind_code: string;
  evaluator_id: string;
  evaluator_name: string;
  finalized_at: string;
  counts: boolean;
  last_justification: string | null;
  decided_at: string | null;
}

export const removedMemberAnalyses = (projectId: string) =>
  rpc<RemovedMemberAnalysis[]>('removed_member_analyses', { p_project_id: projectId });

export const setAnalysisInclusion = (analysisId: string, include: boolean, justification: string) =>
  rpc<{ ok: boolean; error?: string }>('set_analysis_inclusion', {
    p_analysis_id: analysisId, p_include: include, p_justification: justification, p_device: deviceLabel(),
  });

// --- Reavaliação (R-30) -----------------------------------------------------------------

interface DbReevaluation {
  id: string;
  analysis_id: string;
  status: ReevaluationInfo['status'];
  reason: string;
  requested_at: string;
  decision_note: string | null;
}

/** Pedidos mais recentes por análise (o RLS mostra os próprios ao avaliador e os do projeto ao gestor). */
export async function loadReevaluations(analysisIds: string[]): Promise<Record<string, ReevaluationInfo>> {
  if (!analysisIds.length) return {};
  const list = await rows<DbReevaluation>(
    supabase.from('reevaluation_requests').select('id, analysis_id, status, reason, requested_at, decision_note')
      .in('analysis_id', analysisIds).order('requested_at', { ascending: false }),
  ).catch(() => [] as DbReevaluation[]);
  const latest: Record<string, ReevaluationInfo> = {};
  for (const r of list) {
    latest[r.analysis_id] ??= { id: r.id, status: r.status, reason: r.reason, requestedAt: r.requested_at, decisionNote: r.decision_note ?? undefined };
  }
  return latest;
}

const withReevaluations = (analyses: EvaluatorAnalysis[], latest: Record<string, ReevaluationInfo>) =>
  analyses.map((a) => (latest[a.id] ? { ...a, reevaluation: latest[a.id] } : a));

export const requestReevaluation = (analysisId: string, reason: string) =>
  rpc<{ ok: boolean; error?: string }>('request_reevaluation', { p_analysis_id: analysisId, p_reason: reason, p_device: deviceLabel() });

export const decideReevaluation = (requestId: string, approve: boolean, note: string | null) =>
  rpc<{ ok: boolean; error?: string }>('decide_reevaluation', { p_request_id: requestId, p_approve: approve, p_note: note, p_device: deviceLabel() });

/** As duas finalizações mais recentes, em ordem: a de antes e a de depois da reavaliação. */
export function lastTwoFinalizations(history: import('@/types').AnalysisVersion[]) {
  const finals = history.filter((v) => v.kind === 'finalizacao').sort((a, b) => b.versionNumber - a.versionNumber);
  return finals.length >= 2 ? [finals[1], finals[0]] : null;
}

// --- Imagens do lote -----------------------------------------------------------------------

export const updateImageMetadata = (imageId: string, organ: string, opticalMagnification: string) =>
  rpc<{ ok: boolean; error?: string }>('update_image_metadata', {
    p_image_id: imageId,
    p_organ: organ.trim() || null,
    p_optical_magnification: opticalMagnification.trim() || null,
    p_device: deviceLabel(),
  });

/** Retira a imagem com motivo; o banco recusa se alguém já começou a analisar. */
export const withdrawImage = (imageId: string, reason: string) =>
  rpc<{ ok: boolean; error?: string; cancelled?: number }>('withdraw_image', { p_image_id: imageId, p_reason: reason, p_device: deviceLabel() });

// --- Cadastro e senha (RF-04) -------------------------------------------------------------

/** Cadastro pelo admin: 'senha' devolve a senha provisória UMA vez; 'convite' manda o link por e-mail. */
export const createUserAccount = (data: { name: string; email: string; institution?: string; roles: string[] }, modo: 'senha' | 'convite') =>
  invokeFunction<{ ok: boolean; user_id: string; invite_sent: boolean; temp_password?: string }>('admin-create-user', { ...data, modo });

/** Cadastro aberto: a própria pessoa cria a conta (gestor, avaliador e validador dos projetos com Drive). */
export const signUp = (data: { name: string; email: string; institution?: string; password: string; accept_terms: boolean }) =>
  invokeFunction<{ ok: boolean; user_id: string }>('auth-signup', { ...data, device: deviceLabel() });

export const resetUserPassword = (userId: string) =>
  invokeFunction<{ ok: boolean; temp_password: string }>('admin-reset-password', { user_id: userId });

/** Só o admin: exclui a imagem por inteiro (registro, análises e o arquivo no R2). */
export const adminDeleteImage = (imageId: string) =>
  invokeFunction<{ ok: boolean; code: string; analyses: number; files: number; files_failed: number }>('admin-delete', {
    kind: 'image',
    image_id: imageId,
    device: deviceLabel(),
  });

/** Só o admin: anonimiza o usuário (nome, e-mail e acesso somem; as análises ficam). */
export const adminDeleteUser = (userId: string) =>
  invokeFunction<{ ok: boolean }>('admin-delete', { kind: 'user', user_id: userId, device: deviceLabel() });

export const changeMyPassword = (current: string, next: string) =>
  invokeFunction<{ ok: boolean }>('auth-change-password', { current_password: current, new_password: next });

// --- Meus dados (R-21) -------------------------------------------------------------------

/** Tudo o que o banco guarda sobre o usuário logado (e nada de terceiros). Vai para o log. */
export const exportMyData = () => rpc<Record<string, unknown>>('export_my_data', { p_device: deviceLabel() });

export const myDataFileName = (date = new Date()) => `meus-dados-${date.toISOString().slice(0, 10)}.json`;

export interface ProjectPatch {
  name?: string;
  description?: string;
  status?: Project['status'];
  managerId?: string;
}

/**
 * R-25: o admin edita nome, descrição, situação e gestor. O banco confere tudo (só admin,
 * gestor ativo com o papel, RN-07) e registra no log (PROJETO_ATUALIZADO, GESTOR_DESIGNADO).
 */
export async function updateProject(projectId: string, patch: ProjectPatch) {
  const changes: Record<string, string> = {};
  if (patch.name !== undefined) changes.name = patch.name.trim();
  if (patch.description !== undefined) changes.description = patch.description.trim();
  if (patch.status !== undefined) changes.status = patch.status;
  if (patch.managerId !== undefined) changes.manager_id = patch.managerId;
  const { data, error } = await supabase.from('projects').update(changes).eq('id', projectId).select('id');
  if (error) throw new ApiError(error.message, error.code);
  // O RLS não dá erro quando bloqueia: só não altera nenhuma linha.
  if (!data?.length) throw new ApiError('Só o administrador edita projetos.', '42501');
}

// --- Log ------------------------------------------------------------------------------

const APP_LOGGABLE = new Set(['LOGOUT', 'SESSAO_EXPIRADA', 'EXPORTACAO', 'UPLOAD_RECUSADO', 'PERFIL_TROCADO', 'HISTORICO_ABERTO', 'PRE_MARCACAO_EXECUTADA', 'RASCUNHO_SINCRONIZADO']);

/** Ações que o próprio app registra; as críticas já são registradas pelas RPCs. */
export async function logEvent(action: string, category: AuditLog['category'], details?: string, refs: { imageId?: string; batchId?: string; projectId?: string } = {}) {
  if (!APP_LOGGABLE.has(action)) return;
  try {
    await rpc('log_event', {
      p_action: action,
      p_category: category,
      p_details: details ? { detalhe: details } : {},
      p_image_id: refs.imageId ?? null,
      p_batch_id: refs.batchId ?? null,
      p_project_id: refs.projectId ?? null,
      p_device: deviceLabel(),
    });
  } catch {
    // o log do app é complementar: falha de rede não bloqueia a ação
  }
}
