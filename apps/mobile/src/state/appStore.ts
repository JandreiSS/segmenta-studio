/**
 * Estado global do app (porte do AppContext do protótipo para Zustand).
 *
 * Dois modos (src/data/mode.ts):
 *  - 'supabase': cada ação chama o banco (RPCs de supabase/migrations) ou uma
 *    Edge Function e depois recarrega os dados do papel ativo (refresh). O banco
 *    aplica o RLS e grava o log de auditoria com hash SHA-256 encadeado.
 *  - 'demo': dados de src/data/mockData.ts só na memória (sem backend).
 * As telas não mudam entre os modos.
 *
 * No modo demo, as regras (RN-07, RN-08, RF-29...) são repetidas aqui só para
 * dar retorno na tela; no modo real quem garante é o banco.
 */
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { toDbRoles } from '@/data/mappers';
import {
  INITIAL_ANALYSES,
  INITIAL_AUDIT_LOGS,
  INITIAL_BATCHES,
  INITIAL_IMAGES,
  INITIAL_PROJECTS,
  INITIAL_USERS,
} from '@/data/mockData';
import { DATA_MODE } from '@/data/mode';
import * as repo from '@/data/repo';
import { computePreAnnotationWeb } from '@/features/anotacao/colorThreshold';
import { sha256Hex, uploadImagesToBatch } from '@/services/cloudflare';
import { deviceLabel } from '@/services/device';
import { readAssetBytes } from '@/services/files';
import { invokeFunction, rpc, supabase } from '@/services/supabase';
import { clearAllDrafts } from '@/storage/drafts';
import { ImageFormatError, sanitizeImage } from '@/utils/imageMetadata';
import { env } from '@/config/env';
import type {
  ProjectMember,
  ReevaluationInfo,
  AnalysisVersion,
  AnnotationMark,
  AuditLog,
  Batch,
  ConsensusResult,
  EvaluatorAnalysis,
  ImageItem,
  Project,
  User,
  UserRole,
} from '@/types';
import { demoTempPassword, passwordProblem } from '@/utils/password';
import { countByClass, DEFAULT_LABELS, keyFromName, MAX_ACTIVE_LABELS, type ProjectLabel } from '@/utils/classes';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const ROLE_ORDER: UserRole[] = ['Admin', 'Gestor', 'Avaliador', 'Validador'];

/** Rota inicial de cada papel (Expo Router). */
export function roleHome(role: UserRole) {
  switch (role) {
    case 'Avaliador':
      return '/avaliador' as const;
    case 'Validador':
      return '/validador' as const;
    case 'Gestor':
      return '/gestor' as const;
    case 'Admin':
      return '/admin/usuarios' as const;
  }
}

// Hash de demonstração (FNV-1a). Na Fase 4 o hash SHA-256 real vem do banco.
function demoHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ text.charCodeAt(text.length - 1 - i), 2246822519) >>> 0;
  }
  return `0x${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

const newId = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

export interface NewImageInput {
  code?: string;
  imageUrl: string;
  width: number;
  height: number;
  sha256: string;
  organ?: string;
  opticalMagnification?: string;
}

export interface UploadSummary {
  uploaded: string[];
  duplicates: string[];
  rejected: { filename: string; reason: string }[];
  sanitized: number;
}

const real = DATA_MODE === 'supabase';
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado.');

const TWO_FACTOR_ERRORS: Record<string, string> = {
  INVALID_CODE: 'Código incorreto.',
  EXPIRED: 'O código expirou. Toque em "Reenviar código".',
  TOO_MANY_ATTEMPTS: 'Muitas tentativas com este código. Peça um novo.',
  NO_CHALLENGE: 'Nenhum código ativo para esta sessão. Toque em "Reenviar código".',
  INACTIVE: 'Usuário desativado.',
};

interface AppState {
  // Sessão
  booting: boolean;
  currentUser: User | null;
  pendingUserId: string | null; // senha conferida, aguardando o código 2FA
  activeRole: UserRole;
  activeProjectId: string | null; // projeto em foco do gestor
  isOnline: boolean;
  toastMessage: string | null;
  /** 'warning': alerta amarelo (ex.: upload com duplicadas ou recusadas). */
  toastTone: 'success' | 'warning';

  // Dados
  users: User[];
  projects: Project[];
  batches: Batch[];
  images: ImageItem[];
  analyses: EvaluatorAnalysis[];
  auditLogs: AuditLog[];
  imageHashes: Record<string, string>; // sha256 → imageId (detecção de duplicadas)
  validationFinalized: Record<string, number>; // imageId → análises finalizadas (fila do validador)
  imageVersions: Record<string, string>; // imageId → imageVersionId
  loading: boolean;

  // Navegação auxiliar
  lastAnnotationImageId: string | null;
  lastComparisonImageId: string | null;

  // Sessão e utilidades
  showToast: (message: string, tone?: 'success' | 'warning') => void;
  setIsOnline: (online: boolean) => void;
  setActiveRole: (role: UserRole) => void;
  setActiveProjectId: (projectId: string) => void;
  setLastAnnotationImage: (imageId: string) => void;
  setLastComparisonImage: (imageId: string) => void;
  addAuditLog: (action: string, category: AuditLog['category'], details?: string, imageId?: string, batchId?: string, extra?: { projectId?: string; highlight?: boolean }) => void;

  /** Recarrega os dados do papel ativo (modo real). */
  refresh: () => Promise<void>;
  /** Ao abrir o app: retoma a sessão salva se o 2FA dela já foi confirmado. */
  restoreSession: () => Promise<void>;

  // Autenticação (RF-01 a RF-03)
  login: (email: string, password: string) => Promise<Result<{ twoFactorRequired: boolean; role?: UserRole }>>;
  verify2FA: (code: string) => Promise<Result<{ role: UserRole }>>;
  resend2FA: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  resetPassword: (password: string) => Promise<Result>;
  logout: () => Promise<void>;

  // Avaliador (RF-21, RF-33, RF-34)
  saveAnalysis: (imageId: string, marks: AnnotationMark[], observation: string) => Promise<Result<{ version: number }>>;
  finalizeAnalysis: (imageId: string, marks: AnnotationMark[], observation: string) => Promise<Result<{ version: number }>>;
  restoreVersion: (imageId: string, versionNumber: number) => Promise<Result<{ version: number; marks: AnnotationMark[]; observation: string }>>;

  // Validador (RF-32)
  submitConsensus: (data: {
    imageId: string;
    adoptedAnalysisCode: string;
    /** Letra da análise adotada; ausente = consenso (marcações em que todas concordam). */
    adoptedBlindCode?: string;
    /** R-09: marcações do consenso (quando não adota uma análise). */
    consensusMarks?: AnnotationMark[];
    /** Contagem por classe do resultado (adotada ou consenso). */
    classCounts: Record<string, number>;
    justification: string;
  }) => Promise<Result>;

  // Gestor (RF-08 a RF-10, RF-29, RF-40)
  /** `requestId`: chave gerada ao abrir o formulário; reenviar com a mesma chave não duplica. */
  createBatch: (projectId: string, name: string, evaluatorsPerImage: number, description: string, requestId: string) => Promise<Result>;
  registerImages: (batchId: string, files: NewImageInput[]) => Promise<{ uploaded: string[]; duplicates: string[] }>;
  /** Higieniza, calcula o SHA-256 e envia (modo real: R2 + conferência no servidor + pré-anotação). */
  uploadImages: (batchId: string, assets: DocumentPickerAsset[], onProgress?: (text: string) => void) => Promise<UploadSummary>;
  assignEvaluators: (imageIds: string[], evaluatorIds: string[]) => Promise<Result<{ created: number }>>;

  // Admin (RF-04, RF-06, RF-07, RF-09)
  /** RF-04: 'senha' gera a senha provisória (devolvida uma vez); 'convite' manda o link por e-mail. */
  createUser: (data: { name: string; email: string; institution?: string; roles: UserRole[] }, modo?: 'senha' | 'convite') => Promise<Result<{ tempPassword?: string }>>;
  /** RF-04: o admin gera uma nova senha provisória para outra pessoa. */
  resetUserPassword: (userId: string) => Promise<Result<{ tempPassword: string }>>;
  /** Gestor: órgão e aumento de uma imagem do lote. */
  updateImageMetadata: (imageId: string, organ: string, opticalMagnification: string) => Promise<Result>;
  /** Gestor: retira a imagem do lote (com motivo); análises pendentes são canceladas. */
  withdrawImage: (imageId: string, reason: string) => Promise<Result<{ cancelled: number }>>;
  /** RF-04: a pessoa troca a senha provisória no primeiro login. */
  changeMyPassword: (current: string, next: string) => Promise<Result<{ role: UserRole }>>;
  toggleUserActive: (userId: string) => Promise<Result>;
  updateUserRoles: (userId: string, roles: UserRole[]) => Promise<Result>;
  createProject: (name: string, description: string, managerId: string, requestId: string) => Promise<Result>;
  /** R-25: o admin edita o projeto e troca o gestor. */
  updateProject: (projectId: string, patch: repo.ProjectPatch) => Promise<Result>;
  /** R-27: equipe do projeto (gestor). */
  projectMembers: ProjectMember[];
  /** R-24: classes de cada projeto (gestor e admin). */
  labelsByProject: Record<string, ProjectLabel[]>;
  createLabel: (projectId: string, data: { name: string; color: string; symbol: ProjectLabel['symbol'] }) => Promise<Result>;
  updateLabel: (projectId: string, key: string, patch: repo.LabelPatch) => Promise<Result>;
  /** R-30: o avaliador pede a reavaliação de uma análise finalizada. */
  requestReevaluation: (analysisId: string, reason: string) => Promise<Result>;
  /** R-30: o gestor aprova ou recusa (recusar exige justificativa). */
  decideReevaluation: (analysisId: string, approve: boolean, note: string) => Promise<Result>;
  addProjectMember: (projectId: string, profileId: string, role: ProjectMember['role']) => Promise<Result>;
  removeProjectMember: (projectId: string, profileId: string, role: ProjectMember['role']) => Promise<Result<{ suspended: number }>>;
  /** R-27: decisões da gestão sobre análises de quem saiu (só na demonstração; no modo real ficam no banco). */
  inclusionDecisions: Record<string, { include: boolean; justification: string; at: string }>;
  decideAnalysisInclusion: (analysisId: string, include: boolean, justification: string) => Promise<Result>;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** Classes do projeto a que a imagem pertence (R-24); sem projeto conhecido, as padrão. */
export function labelsOfImage(state: { images: ImageItem[]; batches: Batch[]; labelsByProject: Record<string, ProjectLabel[]> }, imageId: string | null | undefined): ProjectLabel[] {
  const image = state.images.find((i) => i.id === imageId);
  const projectId = state.batches.find((b) => b.id === image?.batchId)?.projectId;
  return (projectId && state.labelsByProject[projectId]) || DEFAULT_LABELS;
}

/** Demonstração: cada projeto começa com quem já avalia nele e com os validadores ativos (R-27). */
function demoMembers(): ProjectMember[] {
  const now = new Date().toISOString();
  const projectOfImage = (imageId: string) =>
    INITIAL_BATCHES.find((b) => b.id === INITIAL_IMAGES.find((i) => i.id === imageId)?.batchId)?.projectId;
  const list: ProjectMember[] = [];
  for (const p of INITIAL_PROJECTS) {
    const evaluators = new Set(INITIAL_ANALYSES.filter((a) => projectOfImage(a.imageId) === p.id).map((a) => a.evaluatorId));
    for (const id of evaluators) list.push({ projectId: p.id, profileId: id, role: 'Avaliador', addedAt: now, removedAt: null });
    for (const u of INITIAL_USERS.filter((x) => x.isActive && x.roles.includes('Validador') && x.id !== p.managerId)) {
      list.push({ projectId: p.id, profileId: u.id, role: 'Validador', addedAt: now, removedAt: null });
    }
  }
  return list;
}

export const useAppStore = create<AppState>()((set, get) => {
  const me = () => get().currentUser;

  const versionFrom = (number: number, marks: AnnotationMark[], observation: string): AnalysisVersion => {
    return {
      versionNumber: number,
      createdAt: new Date().toISOString(),
      savedBy: deviceLabel(),
      classCounts: countByClass(marks),
      marks,
      observation,
    };
  };

  // Grava uma nova versão na análise do usuário (cria a análise se preciso).
  const appendVersion = (imageId: string, marks: AnnotationMark[], observation: string, finalize: boolean) => {
    const user = me();
    if (!user) return { ok: false as const, error: 'Sessão expirada.' };
    const image = get().images.find((i) => i.id === imageId);
    if (!image || !image.assignedEvaluatorIds.includes(user.id)) {
      get().addAuditLog('ACESSO_NEGADO', 'security', `Tentativa de salvar análise da imagem ${imageId}.`, imageId);
      return { ok: false as const, error: 'Imagem não encontrada.' };
    }
    const existing = get().analyses.find((a) => a.imageId === imageId && a.evaluatorId === user.id);
    if (existing?.status === 'finalizada') return { ok: false as const, error: 'Análise finalizada não aceita edição.' };

    const number = (existing?.currentVersion ?? 0) + 1;
    const now = new Date().toISOString();
    const version = versionFrom(number, marks, observation);
    const letter = String.fromCharCode(65 + image.assignedEvaluatorIds.indexOf(user.id));
    const analysis: EvaluatorAnalysis = {
      id: existing?.id ?? newId('an'),
      imageId,
      evaluatorId: user.id,
      evaluatorCode: existing?.evaluatorCode ?? `Análise ${letter}`,
      status: finalize ? 'finalizada' : 'em_andamento',
      currentVersion: number,
      lastSavedAt: now,
      finalizedAt: finalize ? now : undefined,
      marks,
      observation,
      history: [version, ...(existing?.history ?? [])],
      hashSHA256: demoHash(JSON.stringify(marks) + observation + number),
    };

    set((s) => ({
      analyses: existing ? s.analyses.map((a) => (a.id === existing.id ? analysis : a)) : [...s.analyses, analysis],
      images: s.images.map((img) => {
        if (img.id !== imageId) return img;
        if (!finalize) return img.status === 'pendente' ? { ...img, status: 'em_andamento' } : img;
        const finalized = s.analyses.filter((a) => a.imageId === imageId && a.status === 'finalizada' && a.evaluatorId !== user.id).length + 1;
        if (finalized < img.requiredEvaluatorsCount) return img;
        // RN-05: só vai para comparação com as N análises finalizadas. Com N = 1 a imagem já termina.
        return { ...img, status: img.requiredEvaluatorsCount >= 2 ? 'pronta_para_validacao' : 'validada' };
      }),
    }));
    get().addAuditLog(
      finalize ? 'ANALISE_FINALIZADA' : 'ANALISE_SALVA',
      'annotation',
      `${image.code} · versão v${number}.`,
      imageId,
      image.batchId,
    );
    return { ok: true as const, version: number };
  };

  // Modo real: depois do 2FA (ou ao retomar a sessão), carrega o perfil e os dados.
  const finishLogin = async (): Promise<Result<{ role: UserRole }>> => {
    const session = await repo.loadMySession();
    if (!session.authenticated || !session.user_id || !session.is_active) {
      await supabase.auth.signOut();
      return { ok: false, error: 'Usuário desativado ou sessão inválida.' };
    }
    const user = (await repo.loadProfile(session.user_id)) ?? {
      id: session.user_id,
      name: session.name ?? '',
      email: session.email ?? '',
      roles: [],
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    if (!user.roles.length) {
      await supabase.auth.signOut();
      return { ok: false, error: 'Sua conta ainda não tem papel atribuído. Fale com o administrador.' };
    }
    const role = ROLE_ORDER.find((r) => user.roles.includes(r)) ?? user.roles[0];
    set({ currentUser: user, pendingUserId: null, activeRole: role, activeProjectId: null });
    await get().refresh();
    return { ok: true, role };
  };

  const emptyData = { users: [], projects: [], batches: [], images: [], analyses: [], auditLogs: [], validationFinalized: {}, imageVersions: {}, projectMembers: [], labelsByProject: {} };

  /** Modo real: executa a ação no banco, recarrega os dados e traduz erros em { ok: false }. */
  const remote = async <T extends object = object>(fn: () => Promise<T | { ok: false; error?: string } | void>): Promise<Result<T>> => {
    try {
      const res = await fn();
      if (res && 'ok' in res && res.ok === false) {
        return { ok: false, error: res.error === 'NOT_FOUND' || res.error === 'FORBIDDEN' ? 'Acesso negado ou registro inexistente.' : (res.error ?? 'Operação recusada.') };
      }
      await get().refresh();
      return { ok: true, ...((res ?? {}) as T) };
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  };

  return {
    booting: real,
    currentUser: null,
    pendingUserId: null,
    activeRole: 'Avaliador',
    activeProjectId: null,
    isOnline: true,
    toastMessage: null,
    toastTone: 'success',
    users: real ? [] : INITIAL_USERS,
    projects: real ? [] : INITIAL_PROJECTS,
    batches: real ? [] : INITIAL_BATCHES,
    images: real ? [] : INITIAL_IMAGES,
    analyses: real ? [] : INITIAL_ANALYSES,
    auditLogs: real ? [] : INITIAL_AUDIT_LOGS,
    projectMembers: real ? [] : demoMembers(),
    labelsByProject: real ? {} : Object.fromEntries(INITIAL_PROJECTS.map((p) => [p.id, DEFAULT_LABELS])),
    inclusionDecisions: {},
    imageHashes: {},
    validationFinalized: {},
    imageVersions: {},
    loading: false,
    lastAnnotationImageId: null,
    lastComparisonImageId: null,

    refresh: async () => {
      const user = me();
      if (!real || !user) return;
      set({ loading: true });
      try {
        const data = await repo.loadRoleData(get().activeRole, user);
        set({ ...data, loading: false });
      } catch (e) {
        set({ loading: false });
        get().showToast(`Não foi possível carregar os dados: ${errorText(e)}`);
      }
    },
    restoreSession: async () => {
      if (!real) return;
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) return;
        const session = await repo.loadMySession();
        // Sessão com 2FA pendente não é retomada: volta para o login.
        if (session.authenticated && session.is_active && session.two_factor_verified !== false) await finishLogin();
      } catch {
        // sem rede ou sessão expirada: segue para o login
      } finally {
        set({ booting: false });
      }
    },

    showToast: (message, tone = 'success') => {
      clearTimeout(toastTimer);
      set({ toastMessage: message, toastTone: tone });
      // Alerta fica um pouco mais na tela, para dar tempo de ler.
      toastTimer = setTimeout(() => set({ toastMessage: null }), tone === 'warning' ? 7000 : 4000);
    },
    setIsOnline: (isOnline) => set({ isOnline }),
    setActiveRole: (activeRole) => {
      set({ activeRole, ...(real ? emptyData : {}) });
      get().addAuditLog('PERFIL_TROCADO', 'auth', `Papel ativo: ${activeRole}.`);
      void get().refresh();
    },
    setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
    setLastAnnotationImage: (lastAnnotationImageId) => set({ lastAnnotationImageId }),
    setLastComparisonImage: (lastComparisonImageId) => set({ lastComparisonImageId }),

    addAuditLog: (action, category, details, imageId, batchId, extra) => {
      if (real) {
        // Ações críticas já são registradas pelas RPCs; aqui só as do próprio app.
        const projectId = action === 'EXPORTACAO' ? (get().activeProjectId ?? get().projects.find((p) => p.managerId === me()?.id)?.id) : undefined;
        void repo.logEvent(action, category, details, { imageId, batchId, projectId });
        return;
      }
      const user = me();
      const previous = get().auditLogs[0]?.hashSHA256 ?? '';
      const timestamp = new Date().toISOString();
      const log: AuditLog = {
        id: newId('log'),
        userId: user?.id ?? 'system',
        userName: user?.name ?? 'Sistema',
        action,
        category,
        timestamp,
        ipAddress: '—', // o banco registra o IP real (Fase 4)
        device: deviceLabel(),
        imageId,
        batchId,
        projectId: extra?.projectId,
        highlight: extra?.highlight,
        details,
        hashSHA256: demoHash(previous + action + timestamp + (details ?? '')),
      };
      set((s) => ({ auditLogs: [log, ...s.auditLogs] }));
    },

    // --- Autenticação -----------------------------------------------------------
    login: async (email, password) => {
      if (real) {
        try {
          // A Edge Function confere a senha e limita tentativas; com o 2FA ligado, envia o código.
          const res = await invokeFunction<{ access_token: string; refresh_token: string; two_factor_required: boolean }>('auth-login', {
            email,
            password,
            device: deviceLabel(),
          });
          const { data, error } = await supabase.auth.setSession({ access_token: res.access_token, refresh_token: res.refresh_token });
          if (error || !data.user) return { ok: false, error: 'Não foi possível iniciar a sessão.' };
          set({ pendingUserId: data.user.id });
          // RF-04: senha provisória — entra, mas a tela "Crie sua senha" segura o resto (o banco também).
          if (!res.two_factor_required && (await repo.loadMySession()).must_change_password) {
            const done = await finishLogin();
            return done.ok ? { ok: true, twoFactorRequired: false, role: done.role } : done;
          }
          if (!res.two_factor_required) {
            await rpc('register_login', { p_device: deviceLabel() });
            const done = await finishLogin();
            return done.ok ? { ok: true, twoFactorRequired: false, role: done.role } : done;
          }
          return { ok: true, twoFactorRequired: true };
        } catch (e) {
          return { ok: false, error: errorText(e) };
        }
      }
      const user = get().users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
      // Mensagem genérica: não revela se o e-mail existe (RF-01)
      if (!user || !user.isActive || !password) return { ok: false, error: 'E-mail ou senha inválidos' };
      // Demonstração igual ao modo real com o 2FA desligado (RF-02 revisado): entra direto.
      const role = ROLE_ORDER.find((r) => user.roles.includes(r)) ?? user.roles[0];
      const managed = get().projects.find((p) => p.managerId === user.id);
      set({
        currentUser: { ...user, lastLogin: new Date().toISOString() },
        pendingUserId: null,
        activeRole: role,
        activeProjectId: managed?.id ?? null,
      });
      get().addAuditLog('LOGIN_OK', 'auth', 'Login com e-mail e senha.');
      return { ok: true, twoFactorRequired: false, role };
    },
    verify2FA: async (code) => {
      if (real) {
        try {
          const res = await rpc<{ ok: boolean; error?: string; attempts_left?: number }>('verify_two_factor_code', { p_code: code, p_device: deviceLabel() });
          if (!res.ok) {
            const base = TWO_FACTOR_ERRORS[res.error ?? ''] ?? 'Código de verificação incorreto ou expirado.';
            return { ok: false, error: res.attempts_left !== undefined ? `${base} Restam ${res.attempts_left} tentativa(s).` : base };
          }
          return await finishLogin();
        } catch (e) {
          return { ok: false, error: errorText(e) };
        }
      }
      const user = get().users.find((u) => u.id === get().pendingUserId);
      if (!user) return { ok: false, error: 'Sessão de login expirada. Entre novamente.' };
      if (!/^\d{6}$/.test(code)) return { ok: false, error: 'Código de verificação incorreto ou expirado.' };
      const role = ROLE_ORDER.find((r) => user.roles.includes(r)) ?? user.roles[0];
      const managed = get().projects.find((p) => p.managerId === user.id);
      set({
        currentUser: { ...user, lastLogin: new Date().toISOString() },
        pendingUserId: null,
        activeRole: role,
        activeProjectId: managed?.id ?? null,
      });
      get().addAuditLog('LOGIN_OK', 'auth', '2FA validado com sucesso.');
      return { ok: true, role };
    },
    resend2FA: async () => {
      if (real) {
        try {
          await invokeFunction('auth-resend-2fa', {});
        } catch (e) {
          get().showToast(errorText(e));
          return;
        }
      }
      get().showToast('Novo código de verificação enviado para o seu e-mail institucional.');
    },
    requestPasswordReset: async (email) => {
      // A resposta na tela é a mesma para e-mail cadastrado ou não (RF-03).
      if (!real) return;
      const redirectTo = Platform.OS === 'web' && typeof window !== 'undefined' ? `${window.location.origin}/redefinir-senha` : undefined;
      await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
    },
    resetPassword: async (password) => {
      if (password.length < 8) return { ok: false, error: 'A senha deve possuir no mínimo 8 caracteres.' };
      if (!/[A-Z]/.test(password) || !/\d/.test(password)) {
        return { ok: false, error: 'Use ao menos uma letra maiúscula e um número.' };
      }
      if (real) {
        // O link do e-mail abre uma sessão de recuperação (detectSessionInUrl na web).
        const { data } = await supabase.auth.getSession();
        if (!data.session) return { ok: false, error: 'Link inválido ou expirado. Peça um novo em "Esqueci a senha".' };
        const { error } = await supabase.auth.updateUser({ password });
        if (error) return { ok: false, error: error.message };
        await supabase.auth.signOut({ scope: 'global' }); // encerra todas as sessões (RF-03)
      }
      return { ok: true };
    },
    logout: async () => {
      if (real) {
        await repo.logEvent('LOGOUT', 'auth', 'Usuário desconectado.'); // antes de encerrar a sessão
        await supabase.auth.signOut().catch(() => undefined);
        set(emptyData);
      } else {
        get().addAuditLog('LOGOUT', 'auth', 'Usuário desconectado.');
      }
      await clearAllDrafts(); // rascunhos só vivem até o logout (seção 8 dos requisitos)
      set({ currentUser: null, pendingUserId: null, lastAnnotationImageId: null, lastComparisonImageId: null });
    },

    // --- Avaliador ------------------------------------------------------------------
    saveAnalysis: async (imageId, marks, observation) => appendVersion(imageId, marks, observation, false),
    finalizeAnalysis: async (imageId, marks, observation) => appendVersion(imageId, marks, observation, true),
    restoreVersion: async (imageId, versionNumber) => {
      const user = me();
      const analysis = get().analyses.find((a) => a.imageId === imageId && a.evaluatorId === user?.id);
      const source = analysis?.history.find((v) => v.versionNumber === versionNumber);
      if (!analysis || !source) return { ok: false, error: 'Versão não encontrada.' };
      // Restaurar a versão k cria uma versão NOVA igual a k (RF-34).
      const result = appendVersion(imageId, source.marks, source.observation, false);
      if (!result.ok) return result;
      get().addAuditLog('VERSAO_RESTAURADA', 'annotation', `v${versionNumber} restaurada como v${result.version}.`, imageId);
      return { ok: true, version: result.version, marks: source.marks, observation: source.observation };
    },

    // --- Validador ------------------------------------------------------------------
    submitConsensus: async (data) => {
      if (real) {
        return remote(() =>
          repo.submitValidation({
            imageId: data.imageId,
            adoptedBlindCode: data.adoptedBlindCode,
            consensusMarks: data.consensusMarks,
            justification: data.justification,
          }),
        );
      }
      const user = me();
      const image = get().images.find((i) => i.id === data.imageId);
      if (!user || !image) return { ok: false, error: 'Imagem não encontrada.' };
      if (image.assignedEvaluatorIds.includes(user.id)) {
        return { ok: false, error: 'RN-08: você não pode validar uma imagem que também anotou.' };
      }
      if (image.status === 'validada') return { ok: false, error: 'Esta imagem já tem resultado validado.' };
      if (data.justification.trim().length < 10) return { ok: false, error: 'A justificativa técnica é obrigatória.' };
      const result: ConsensusResult = {
        id: newId('cons'),
        imageId: image.id,
        validatorId: user.id,
        validatorName: user.name,
        adoptedAnalysisCode: data.adoptedAnalysisCode,
        classCounts: data.classCounts,
        justification: data.justification.trim(),
        frozenAt: new Date().toISOString(),
        isImmutable: true,
        hashSHA256: demoHash(JSON.stringify(data)),
      };
      set((s) => ({
        images: s.images.map((img) => (img.id === image.id ? { ...img, status: 'validada', consensusResult: result } : img)),
      }));
      get().addAuditLog('VALIDACAO_REGISTRADA', 'validation', `${image.code} · ${data.adoptedAnalysisCode}.`, image.id);
      return { ok: true };
    },

    // --- Gestor ---------------------------------------------------------------------
    createBatch: async (projectId, name, evaluatorsPerImage, description, requestId) => {
      const user = me();
      if (!name.trim()) return { ok: false, error: 'O nome do lote é obrigatório.' };
      if (evaluatorsPerImage < 1 || evaluatorsPerImage > 26) return { ok: false, error: 'N deve ficar entre 1 e 26.' };
      if (real) return remote(() => repo.createBatch(projectId, name.trim(), evaluatorsPerImage, description.trim(), requestId));
      const batch: Batch = {
        id: newId('batch'),
        projectId,
        name: name.trim(),
        evaluatorsPerImage,
        createdAt: new Date().toISOString(),
        createdBy: user?.name ?? 'Gestor',
        description: description.trim(),
        imagesCount: 0,
        completedImagesCount: 0,
      };
      set((s) => ({ batches: [batch, ...s.batches] }));
      get().addAuditLog('LOTE_CRIADO', 'batch', `${batch.name} · N=${evaluatorsPerImage}.`, undefined, batch.id);
      return { ok: true };
    },

    registerImages: async (batchId, files) => {
      const batch = get().batches.find((b) => b.id === batchId);
      const uploaded: string[] = [];
      const duplicates: string[] = [];
      if (!batch) return { uploaded, duplicates };
      for (const file of files) {
        if (get().imageHashes[file.sha256]) {
          duplicates.push(get().images.find((i) => i.id === get().imageHashes[file.sha256])?.code ?? file.sha256.slice(0, 8));
          continue;
        }
        const sequence = get().images.filter((i) => i.batchId === batchId).length + 1;
        const prefix = batch.name.match(/#(\d+)/)?.[1] ?? 'LT';
        const code = `LT${prefix.slice(-2)}-${String(sequence).padStart(4, '0')}`;
        const image: ImageItem = {
          id: newId('img'),
          code,
          batchId,
          batchName: batch.name,
          imageUrl: file.imageUrl,
          opticalMagnification: file.opticalMagnification ?? '40x Óptico IHC DAB',
          organ: file.organ ?? 'Não informado',
          uploadedAt: new Date().toISOString(),
          width: file.width,
          height: file.height,
          assignedEvaluatorIds: [],
          requiredEvaluatorsCount: batch.evaluatorsPerImage,
          status: 'pendente',
        };
        set((s) => ({ images: [...s.images, image], imageHashes: { ...s.imageHashes, [file.sha256]: image.id } }));
        get().addAuditLog('UPLOAD', 'batch', `${code} · SHA-256 ${file.sha256.slice(0, 16)}…`, image.id, batchId);
        uploaded.push(code);
      }
      return { uploaded, duplicates };
    },

    uploadImages: async (batchId, assets, onProgress) => {
      if (real) {
        // R2 (quarentena) + r2-confirm-upload + pré-anotação por limiar de cor (só na web: D10).
        const report = await uploadImagesToBatch(assets, {
          batchId,
          onProgress: (done, total, name) => onProgress?.(`Enviado ${done} de ${total}: ${name}`),
          onRegistered: async (imageVersionId, bytes, mime) => {
            if (Platform.OS !== 'web') return;
            const marks = await computePreAnnotationWeb(bytes, mime);
            if (marks) await repo.setPreAnnotation(imageVersionId, marks);
          },
        });
        await get().refresh();
        return {
          uploaded: report.uploadedCodes,
          duplicates: report.duplicateFiles.map((d) => d.existingCode ?? d.filename),
          rejected: report.rejected,
          sanitized: report.sanitized,
        };
      }
      const maxBytes = env.uploadMaxMb * 1024 * 1024;
      const summary: UploadSummary = { uploaded: [], duplicates: [], rejected: [], sanitized: 0 };
      const ready: NewImageInput[] = [];
      for (const [i, asset] of assets.entries()) {
        onProgress?.(`Processando ${i + 1} de ${assets.length}: ${asset.name}`);
        try {
          if (asset.size && asset.size > maxBytes) throw new ImageFormatError(`Arquivo acima de ${env.uploadMaxMb} MB.`);
          const clean = sanitizeImage(await readAssetBytes(asset));
          if (clean.removed.length) summary.sanitized += 1;
          const imageUrl =
            Platform.OS === 'web' ? URL.createObjectURL(new Blob([clean.bytes], { type: clean.mimeType })) : asset.uri;
          ready.push({ imageUrl, width: clean.width, height: clean.height, sha256: await sha256Hex(clean.bytes) });
        } catch (e) {
          summary.rejected.push({ filename: asset.name, reason: errorText(e) });
        }
      }
      const registered = await get().registerImages(batchId, ready);
      return { ...summary, uploaded: registered.uploaded, duplicates: registered.duplicates };
    },

    assignEvaluators: async (imageIds, evaluatorIds) => {
      const user = me();
      const { images, users, batches, projects } = get();
      const targets = images.filter((i) => imageIds.includes(i.id));
      if (!targets.length || !evaluatorIds.length) return { ok: false, error: 'Selecione imagens e ao menos 1 avaliador.' };
      if (real) {
        // O banco aplica RN-07, RF-29 e o papel Avaliador; as mensagens de erro já vêm em português.
        return remote(async () => {
          const res = await repo.assignEvaluators(imageIds, evaluatorIds);
          return { ...res, created: res.created ?? 0 };
        });
      }

      for (const image of targets) {
        const project = projects.find((p) => p.id === batches.find((b) => b.id === image.batchId)?.projectId);
        // RN-07: o gestor do projeto não pode ser avaliador nele
        if (evaluatorIds.includes(user?.id ?? '') || (project && evaluatorIds.includes(project.managerId))) {
          return { ok: false, error: 'Gestores não podem se autoatribuir análises para assegurar o protocolo cego (RN-07).' };
        }
        const merged = Array.from(new Set([...image.assignedEvaluatorIds, ...evaluatorIds]));
        // RF-29: cada imagem recebe exatamente N avaliadores distintos
        if (merged.length > image.requiredEvaluatorsCount) {
          return { ok: false, error: `${image.code} já tem ${image.assignedEvaluatorIds.length} avaliador(es); o limite do lote é N=${image.requiredEvaluatorsCount}.` };
        }
      }
      const invalid = evaluatorIds.find((id) => {
        const u = users.find((x) => x.id === id);
        return !u || !u.isActive || !u.roles.includes('Avaliador');
      });
      if (invalid) return { ok: false, error: 'Todo usuário atribuído precisa estar ativo e ter o papel Avaliador.' };

      let created = 0;
      set((s) => ({
        images: s.images.map((img) => {
          if (!imageIds.includes(img.id)) return img;
          const merged = Array.from(new Set([...img.assignedEvaluatorIds, ...evaluatorIds]));
          created += merged.length - img.assignedEvaluatorIds.length;
          return { ...img, assignedEvaluatorIds: merged };
        }),
      }));
      for (const image of targets) {
        get().addAuditLog('ATRIBUICAO', 'batch', `${image.code} · ${evaluatorIds.length} avaliador(es).`, image.id, image.batchId);
      }
      return { ok: true, created };
    },

    // --- Admin ----------------------------------------------------------------------
    createUser: async ({ name, email, institution, roles }, modo = 'senha') => {
      if (!name.trim() || !email.trim()) return { ok: false, error: 'Nome e e-mail são obrigatórios.' };
      if (!roles.length) return { ok: false, error: 'O usuário deve possuir pelo menos um papel atribuído.' };
      if (get().users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) {
        return { ok: false, error: 'Já existe um usuário com este e-mail.' };
      }
      if (real) {
        // Edge Function com o service_role: senha provisória (devolvida uma vez) ou convite por e-mail.
        return remote(async () => {
          const res = await repo.createUserAccount({ name: name.trim(), email: email.trim(), institution, roles: toDbRoles(roles) }, modo);
          return { tempPassword: res.temp_password };
        });
      }
      const user: User = {
        id: newId('usr'),
        name: name.trim(),
        email: email.trim().toLowerCase(),
        institution: institution?.trim() || undefined,
        roles,
        isActive: true,
        createdAt: new Date().toISOString(),
        mustChangePassword: modo === 'senha',
      };
      set((s) => ({ users: [...s.users, user] }));
      get().addAuditLog('USUARIO_CRIADO', 'user_management', `${user.name} · papéis: ${roles.join(', ')}. ${modo === 'senha' ? 'Senha provisória gerada.' : 'Convite enviado por e-mail.'}`);
      return { ok: true, tempPassword: modo === 'senha' ? demoTempPassword() : undefined };
    },
    updateImageMetadata: async (imageId, organ, opticalMagnification) => {
      if (real) {
        return remote(async () => {
          const res = await repo.updateImageMetadata(imageId, organ, opticalMagnification);
          return res.ok ? undefined : { ok: false as const, error: res.error === 'WITHDRAWN' ? 'A imagem foi retirada do lote.' : res.error };
        });
      }
      set((s) => ({ images: s.images.map((i) => (i.id === imageId ? { ...i, organ: organ.trim() || 'Não informado', opticalMagnification: opticalMagnification.trim() || '—' } : i)) }));
      get().addAuditLog('IMAGEM_ATUALIZADA', 'batch', `${organ.trim() || '—'} · ${opticalMagnification.trim() || '—'}`, imageId);
      return { ok: true };
    },
    withdrawImage: async (imageId, reason) => {
      if (reason.trim().length < 10) return { ok: false, error: 'Retirar exige um motivo (mínimo de 10 caracteres).' };
      if (real) {
        return remote<{ cancelled: number }>(async () => {
          const res = await repo.withdrawImage(imageId, reason.trim());
          return res.ok ? { cancelled: res.cancelled ?? 0 } : { ok: false as const, error: res.error };
        });
      }
      const started = get().analyses.some((a) => a.imageId === imageId && (a.status !== 'pendente' || a.currentVersion > 0));
      if (started) return { ok: false, error: 'Um avaliador já começou a analisar esta imagem: ela não pode mais ser retirada.' };
      const cancelled = get().analyses.filter((a) => a.imageId === imageId).length;
      set((s) => ({
        images: s.images.map((i) => (i.id === imageId ? { ...i, withdrawnAt: new Date().toISOString(), withdrawReason: reason.trim() } : i)),
        analyses: s.analyses.filter((a) => a.imageId !== imageId || a.evaluatorId === me()?.id),
      }));
      get().addAuditLog('IMAGEM_RETIRADA', 'batch', reason.trim(), imageId);
      return { ok: true, cancelled };
    },
    resetUserPassword: async (userId) => {
      if (userId === me()?.id) return { ok: false, error: 'Use a troca de senha da sua própria conta.' };
      if (real) {
        return remote(async () => {
          const res = await repo.resetUserPassword(userId);
          return { tempPassword: res.temp_password };
        });
      }
      const target = get().users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Usuário não encontrado.' };
      set((s) => ({ users: s.users.map((u) => (u.id === userId ? { ...u, mustChangePassword: true } : u)) }));
      get().addAuditLog('SENHA_PROVISORIA_GERADA', 'user_management', target.email);
      return { ok: true, tempPassword: demoTempPassword() };
    },
    changeMyPassword: async (current, next) => {
      const problem = passwordProblem(next);
      if (problem) return { ok: false, error: problem };
      if (next === current) return { ok: false, error: 'A senha nova precisa ser diferente da provisória.' };
      const user = me();
      if (!user) return { ok: false, error: 'Sessão expirada. Entre novamente.' };
      if (real) {
        try {
          await repo.changeMyPassword(current, next);
          const session = await repo.loadMySession();
          if (!session.two_factor_required) await rpc('register_login', { p_device: deviceLabel() });
          return await finishLogin();
        } catch (e) {
          return { ok: false, error: errorText(e) };
        }
      }
      const updated = { ...user, mustChangePassword: false };
      set((s) => ({ currentUser: updated, users: s.users.map((u) => (u.id === user.id ? updated : u)) }));
      get().addAuditLog('SENHA_PROVISORIA_TROCADA', 'user_management', user.email);
      return { ok: true, role: get().activeRole };
    },
    toggleUserActive: async (userId) => {
      if (userId === me()?.id) return { ok: false, error: 'Você não pode desativar a própria conta.' };
      const target = get().users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Usuário não encontrado.' };
      if (real) return remote(() => repo.adminUpdateUser(userId, { isActive: !target.isActive }));
      set((s) => ({ users: s.users.map((u) => (u.id === userId ? { ...u, isActive: !u.isActive } : u)) }));
      get().addAuditLog(target.isActive ? 'USUARIO_DESATIVADO' : 'USUARIO_REATIVADO', 'user_management', target.name);
      return { ok: true };
    },
    updateUserRoles: async (userId, roles) => {
      if (!roles.length) return { ok: false, error: 'O usuário deve possuir pelo menos um papel atribuído.' };
      if (userId === me()?.id && !roles.includes('Admin')) {
        return { ok: false, error: 'Você não pode remover o próprio papel de administrador.' };
      }
      const target = get().users.find((u) => u.id === userId);
      if (real) return remote(() => repo.adminUpdateUser(userId, { roles: toDbRoles(roles) }));
      set((s) => ({ users: s.users.map((u) => (u.id === userId ? { ...u, roles } : u)) }));
      get().addAuditLog('PAPEIS_ALTERADOS', 'user_management', `${target?.name}: ${roles.join(', ')}.`);
      return { ok: true };
    },
    createProject: async (name, description, managerId, requestId) => {
      if (!name.trim()) return { ok: false, error: 'O nome do projeto é obrigatório.' };
      const manager = get().users.find((u) => u.id === managerId);
      if (!manager || !manager.isActive || !manager.roles.includes('Gestor')) {
        return { ok: false, error: 'O gestor designado precisa estar ativo e ter o papel Gestor.' };
      }
      if (real) return remote(() => repo.createProject(name.trim(), description.trim(), managerId, requestId));
      const project: Project = {
        id: newId('proj'),
        name: name.trim(),
        code: `ESTUDO-${name.trim().substring(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}-${Date.now().toString().slice(-4)}`,
        description: description.trim(),
        managerId,
        managerName: manager.name,
        batchesCount: 0,
        createdAt: new Date().toISOString(),
        status: 'ativo',
      };
      set((s) => ({ projects: [...s.projects, project] }));
      get().addAuditLog('PROJETO_CRIADO', 'batch', `${project.name} · gestor: ${manager.name}.`);
      return { ok: true };
    },
    addProjectMember: async (projectId, profileId, role) => {
      if (real) {
        return remote(async () => {
          const res = await repo.addProjectMember(projectId, profileId, role);
          return res.ok ? undefined : { ok: false as const, error: res.error };
        });
      }
      const project = get().projects.find((p) => p.id === projectId);
      const person = get().users.find((u) => u.id === profileId);
      if (!project || !person) return { ok: false, error: 'Acesso negado ou registro inexistente.' };
      if (!person.isActive || !person.roles.includes(role)) return { ok: false, error: `A pessoa precisa estar ativa e ter o papel ${role}.` };
      if (project.managerId === profileId) return { ok: false, error: 'RN-07: o gestor do projeto não entra na equipe dele (protocolo duplo-cego).' };
      if (repo.teamOf(get().projectMembers, projectId, role).includes(profileId)) return { ok: true };
      set((s) => ({ projectMembers: [...s.projectMembers, { projectId, profileId, role, addedAt: new Date().toISOString(), removedAt: null }] }));
      get().addAuditLog('EQUIPE_INCLUSAO', 'batch', `${person.name} entrou na equipe de ${project.name} como ${role}.`);
      return { ok: true };
    },
    removeProjectMember: async (projectId, profileId, role) => {
      if (real) {
        return remote<{ suspended: number }>(async () => {
          const res = await repo.removeProjectMember(projectId, profileId, role);
          return res.ok ? { suspended: res.suspended ?? 0 } : { ok: false as const, error: res.error };
        });
      }
      const project = get().projects.find((p) => p.id === projectId);
      const person = get().users.find((u) => u.id === profileId);
      const imageIds = new Set(get().images.filter((i) => get().batches.some((b) => b.id === i.batchId && b.projectId === projectId)).map((i) => i.id));
      const suspended = role === 'Avaliador'
        ? get().analyses.filter((a) => a.evaluatorId === profileId && imageIds.has(a.imageId) && a.status !== 'finalizada').length
        : 0;
      const now = new Date().toISOString();
      set((s) => ({
        projectMembers: s.projectMembers.map((m) =>
          m.projectId === projectId && m.profileId === profileId && m.role === role && !m.removedAt ? { ...m, removedAt: now } : m),
      }));
      get().addAuditLog('EQUIPE_RETIRADA', 'batch', `${person?.name ?? 'Pessoa'} saiu da equipe de ${project?.name ?? 'projeto'} (${role}).`);
      return { ok: true, suspended };
    },
    decideAnalysisInclusion: async (analysisId, include, justification) => {
      if (justification.trim().length < 10) return { ok: false, error: 'A decisão exige justificativa (mínimo de 10 caracteres).' };
      if (real) {
        try {
          const res = await repo.setAnalysisInclusion(analysisId, include, justification.trim());
          return res.ok ? { ok: true } : { ok: false, error: 'Acesso negado ou registro inexistente.' };
        } catch (e) {
          return { ok: false, error: errorText(e) };
        }
      }
      set((s) => ({ inclusionDecisions: { ...s.inclusionDecisions, [analysisId]: { include, justification: justification.trim(), at: new Date().toISOString() } } }));
      get().addAuditLog(include ? 'ANALISE_INCLUIDA_NO_RESULTADO' : 'ANALISE_EXCLUIDA_DO_RESULTADO', 'validation', justification.trim());
      return { ok: true };
    },
    createLabel: async (projectId, data) => {
      const list = get().labelsByProject[projectId] ?? DEFAULT_LABELS;
      if (data.name.trim().length < 1 || data.name.trim().length > 80) return { ok: false, error: 'O nome da classe deve ter de 1 a 80 caracteres.' };
      if (!/^#[0-9a-fA-F]{6}$/.test(data.color)) return { ok: false, error: 'Escolha uma cor válida.' };
      if (list.filter((l) => l.isActive).length >= MAX_ACTIVE_LABELS) {
        return { ok: false, error: `O projeto já tem ${MAX_ACTIVE_LABELS} classes ativas. Desative uma antes de criar outra.` };
      }
      if (list.some((l) => l.name.trim().toLowerCase() === data.name.trim().toLowerCase())) return { ok: false, error: 'Já existe uma classe com esse nome.' };
      if (real) return remote(() => repo.createLabel(projectId, data, list));
      const label: ProjectLabel = {
        key: keyFromName(data.name, list.map((l) => l.key)), name: data.name.trim(), color: data.color, symbol: data.symbol,
        isActive: true, sortOrder: Math.max(0, ...list.map((l) => l.sortOrder)) + 1,
      };
      set((s) => ({ labelsByProject: { ...s.labelsByProject, [projectId]: [...list, label] } }));
      get().addAuditLog('CLASSE_CRIADA', 'batch', `Classe ${label.key} · Nome: ${label.name} · Cor: ${label.color}`, undefined, undefined, { projectId, highlight: true });
      return { ok: true };
    },
    updateLabel: async (projectId, key, patch) => {
      const list = get().labelsByProject[projectId] ?? DEFAULT_LABELS;
      const old = list.find((l) => l.key === key);
      if (!old) return { ok: false, error: 'Classe não encontrada.' };
      if (patch.name !== undefined && (patch.name.trim().length < 1 || patch.name.trim().length > 80)) return { ok: false, error: 'O nome da classe deve ter de 1 a 80 caracteres.' };
      if (patch.isActive && !old.isActive && list.filter((l) => l.isActive).length >= MAX_ACTIVE_LABELS) {
        return { ok: false, error: `O projeto já tem ${MAX_ACTIVE_LABELS} classes ativas. Desative uma antes de reativar outra.` };
      }
      if (real) return remote(() => repo.updateLabel(projectId, key, patch));
      const updated: ProjectLabel = {
        ...old,
        name: patch.name?.trim() ?? old.name, color: patch.color ?? old.color, symbol: patch.symbol ?? old.symbol,
        isActive: patch.isActive ?? old.isActive, sortOrder: patch.sortOrder ?? old.sortOrder,
      };
      set((s) => ({ labelsByProject: { ...s.labelsByProject, [projectId]: list.map((l) => (l.key === key ? updated : l)) } }));
      const changes = [
        old.name !== updated.name && `Nome: ${old.name} → ${updated.name}`,
        old.color !== updated.color && `Cor: ${old.color} → ${updated.color}`,
        old.symbol !== updated.symbol && `Símbolo: ${old.symbol} → ${updated.symbol}`,
      ].filter(Boolean);
      if (changes.length) get().addAuditLog('CLASSE_ALTERADA', 'batch', [`Classe ${key}`, ...changes].join(' · '), undefined, undefined, { projectId, highlight: true });
      if (old.isActive !== updated.isActive) {
        get().addAuditLog(updated.isActive ? 'CLASSE_REATIVADA' : 'CLASSE_DESATIVADA', 'batch', `Classe ${key} · ${updated.name}`, undefined, undefined, { projectId, highlight: true });
      }
      return { ok: true };
    },
    requestReevaluation: async (analysisId, reason) => {
      if (reason.trim().length < 10) return { ok: false, error: 'O pedido exige um motivo (mínimo de 10 caracteres).' };
      if (real) return remote(() => repo.requestReevaluation(analysisId, reason.trim()));
      const analysis = get().analyses.find((a) => a.id === analysisId);
      if (!analysis || analysis.status !== 'finalizada') return { ok: false, error: 'Só análise finalizada pode ser reavaliada.' };
      if (analysis.reevaluation?.status === 'pendente') return { ok: false, error: 'Já existe um pedido de reavaliação pendente.' };
      const image = get().images.find((i) => i.id === analysis.imageId);
      if (image?.status === 'validada') return { ok: false, error: 'A imagem já tem resultado validado: a análise não reabre.' };
      const reevaluation: ReevaluationInfo = { id: newId('reav'), status: 'pendente', reason: reason.trim(), requestedAt: new Date().toISOString() };
      set((s) => ({ analyses: s.analyses.map((a) => (a.id === analysisId ? { ...a, reevaluation } : a)) }));
      get().addAuditLog('REAVALIACAO_PEDIDA', 'annotation', reason.trim(), analysis.imageId);
      return { ok: true };
    },
    decideReevaluation: async (analysisId, approve, note) => {
      const analysis = get().analyses.find((a) => a.id === analysisId);
      const request = analysis?.reevaluation;
      if (!analysis || !request || request.status !== 'pendente') return { ok: false, error: 'Pedido não encontrado ou já decidido.' };
      if (!approve && note.trim().length < 10) return { ok: false, error: 'Recusar exige justificativa (mínimo de 10 caracteres).' };
      if (real) return remote(() => repo.decideReevaluation(request.id, approve, note.trim() || null));
      if (!approve) {
        set((s) => ({ analyses: s.analyses.map((a) => (a.id === analysisId ? { ...a, reevaluation: { ...request, status: 'recusado', decisionNote: note.trim() } } : a)) }));
        get().addAuditLog('REAVALIACAO_RECUSADA', 'annotation', note.trim(), analysis.imageId);
        return { ok: true };
      }
      const final = analysis.history[0];
      const reopened: AnalysisVersion = { ...(final ?? versionFrom(analysis.currentVersion, analysis.marks, analysis.observation)), versionNumber: analysis.currentVersion + 1, kind: 'reabertura', createdAt: new Date().toISOString() };
      set((s) => ({
        analyses: s.analyses.map((a) => (a.id === analysisId
          ? { ...a, status: 'em_andamento', finalizedAt: undefined, currentVersion: reopened.versionNumber, history: [reopened, ...a.history], reevaluated: true, reevaluation: { ...request, status: 'aprovado' } }
          : a)),
        images: s.images.map((i) => (i.id === analysis.imageId && i.status === 'pronta_para_validacao' ? { ...i, status: 'em_andamento' as const } : i)),
      }));
      get().addAuditLog('REAVALIACAO_APROVADA', 'annotation', `v${reopened.versionNumber} (reabertura)`, analysis.imageId);
      return { ok: true };
    },
    updateProject: async (projectId, patch) => {
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) return { ok: false, error: 'Projeto não encontrado.' };
      if (patch.name !== undefined && patch.name.trim().length < 3) return { ok: false, error: 'O nome do projeto precisa de ao menos 3 letras.' };
      const changingManager = patch.managerId !== undefined && patch.managerId !== project.managerId;
      const manager = changingManager ? get().users.find((u) => u.id === patch.managerId) : undefined;
      if (changingManager && (!manager || !manager.isActive || !manager.roles.includes('Gestor'))) {
        return { ok: false, error: 'O gestor designado precisa estar ativo e ter o papel Gestor.' };
      }
      if (real) return remote(() => repo.updateProject(projectId, patch));
      // Demonstração: mesma regra do banco (RN-07).
      const imageIds = new Set(get().images.filter((i) => get().batches.some((b) => b.id === i.batchId && b.projectId === projectId)).map((i) => i.id));
      if (changingManager && get().analyses.some((a) => a.evaluatorId === patch.managerId && imageIds.has(a.imageId))) {
        return { ok: false, error: 'RN-07: este usuário já é avaliador no projeto e não pode ser o gestor dele.' };
      }
      const updated: Project = {
        ...project,
        name: patch.name?.trim() ?? project.name,
        description: patch.description?.trim() ?? project.description,
        status: patch.status ?? project.status,
        managerId: manager?.id ?? project.managerId,
        managerName: manager?.name ?? project.managerName,
      };
      set((s) => ({ projects: s.projects.map((p) => (p.id === projectId ? updated : p)) }));
      get().addAuditLog(changingManager ? 'GESTOR_DESIGNADO' : 'PROJETO_ATUALIZADO', 'batch',
        changingManager ? `${updated.name} · gestor: ${project.managerName} → ${updated.managerName}.` : `${updated.name} atualizado.`);
      return { ok: true };
    },
  };
});
