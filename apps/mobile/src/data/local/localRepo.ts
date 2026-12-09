/**
 * As mesmas operações do editor que src/data/repo.ts faz no servidor, aqui no banco local
 * (modo sem login). Segue as regras das RPCs: a "versão base" detecta outra aba salvando
 * antes (VERSION_CONFLICT), toda gravação cria versão no histórico, a análise finalizada
 * fica só de leitura e restaurar cria uma versão nova (nada é apagado).
 */
import { type LocalAnalysis, type LocalImage, type LocalProject, localStore } from '@/data/local/db';
import type { AnalysisVersion, AnnotationMark, OpenAnalysisResult, RpcFailure, SaveVersionResult } from '@/types';
import { countByClass } from '@/utils/classes';

const now = () => new Date().toISOString();
const DEVICE = 'Este computador';

const blobUrls = new Map<string, string>();

/** URL para exibir a imagem local (blob: do arquivo guardado no banco). */
export async function imageUrl(imageId: string): Promise<string | null> {
  const cached = blobUrls.get(imageId);
  if (cached) return cached;
  const img = await localStore().get<LocalImage>('images', imageId);
  if (!img || typeof URL === 'undefined' || !URL.createObjectURL) return null;
  try {
    const url = URL.createObjectURL(img.blob);
    blobUrls.set(imageId, url);
    return url;
  } catch {
    return null; // fora do navegador (celular, testes) não há URL blob:
  }
}

export function forgetImageUrl(imageId: string) {
  const url = blobUrls.get(imageId);
  if (url) URL.revokeObjectURL(url);
  blobUrls.delete(imageId);
}

/** Mesmo nome do servidor: aqui a "versão da imagem" é a própria imagem. */
export const getImageUrl = (imageVersionId: string) => imageUrl(imageVersionId);

export async function openAnalysis(analysisId: string): Promise<OpenAnalysisResult | RpcFailure> {
  const db = localStore();
  const a = await db.get<LocalAnalysis>('analyses', analysisId);
  const img = a && (await db.get<LocalImage>('images', a.imageId));
  const project = img && (await db.get<LocalProject>('projects', img.projectId));
  if (!a || !img || !project) return { ok: false, error: 'NOT_FOUND' };
  const latest = a.history[0];
  return {
    ok: true,
    analysis: {
      id: a.id,
      status: a.status,
      blind_code: '',
      current_version: a.currentVersion,
      assigned_at: img.createdAt,
      started_at: a.history.at(-1)?.createdAt ?? null,
      last_saved_at: a.lastSavedAt,
      finalized_at: a.finalizedAt,
      read_only: a.status === 'finalizada',
    },
    image: {
      id: img.id,
      code: img.code,
      organ: null,
      optical_magnification: null,
      batch_name: project.name,
      batch_code: '',
      project_name: project.name,
      image_version_id: img.id,
      width: img.width,
      height: img.height,
      mime_type: img.mimeType,
    },
    labels: project.labels.map((l) => ({ key: l.key, name: l.name, color: l.color, symbol: l.symbol, is_active: l.isActive })),
    latest_version: latest
      ? {
          version_number: latest.versionNumber,
          kind: (latest.kind ?? 'manual') as NonNullable<OpenAnalysisResult['latest_version']>['kind'],
          marks: latest.marks as unknown as NonNullable<OpenAnalysisResult['latest_version']>['marks'],
          observation: latest.observation,
          class_counts: latest.classCounts,
          created_at: latest.createdAt,
          content_sha256: '',
        }
      : null,
    pre_annotation: (img.preAnnotation ?? null) as OpenAnalysisResult['pre_annotation'],
  };
}

export async function loadHistory(analysisId: string): Promise<AnalysisVersion[]> {
  return (await localStore().get<LocalAnalysis>('analyses', analysisId))?.history ?? [];
}

type Kind = NonNullable<AnalysisVersion['kind']>;

/** Grava uma versão nova, conferindo a versão base (como save_analysis_version). */
async function writeVersion(
  analysisId: string,
  base: number,
  marks: AnnotationMark[],
  observation: string,
  kind: Kind,
  opts: { allowFinalized?: boolean; status?: LocalAnalysis['status'] } = {},
): Promise<SaveVersionResult | RpcFailure> {
  const db = localStore();
  const a = await db.get<LocalAnalysis>('analyses', analysisId);
  if (!a) return { ok: false, error: 'NOT_FOUND' };
  if (a.status === 'finalizada' && !opts.allowFinalized) return { ok: false, error: 'FORBIDDEN' };
  if (a.currentVersion !== base) return { ok: false, error: 'VERSION_CONFLICT', current_version: a.currentVersion };

  const at = now();
  const classCounts = countByClass(marks);
  const version: AnalysisVersion = { versionNumber: a.currentVersion + 1, createdAt: at, savedBy: DEVICE, classCounts, kind, marks, observation: observation.slice(0, 2000) };
  const status = opts.status ?? (kind === 'finalizacao' ? 'finalizada' : 'em_andamento');
  await db.put<LocalAnalysis>('analyses', {
    ...a,
    status,
    currentVersion: version.versionNumber,
    marks,
    observation: version.observation,
    history: [version, ...a.history],
    lastSavedAt: at,
    finalizedAt: status === 'finalizada' ? at : null,
  });
  return { ok: true, version_number: version.versionNumber, class_counts: classCounts, saved_at: at };
}

export const saveVersion = (analysisId: string, base: number, marks: unknown[], observation: string) =>
  writeVersion(analysisId, base, marks as AnnotationMark[], observation, 'manual');

export const finalizeVersion = (analysisId: string, base: number, marks: unknown[], observation: string) =>
  writeVersion(analysisId, base, marks as AnnotationMark[], observation, 'finalizacao');

export async function restoreVersion(analysisId: string, versionNumber: number, base: number): Promise<SaveVersionResult | RpcFailure> {
  const a = await localStore().get<LocalAnalysis>('analyses', analysisId);
  const v = a?.history.find((h) => h.versionNumber === versionNumber);
  if (!a || !v) return { ok: false, error: 'NOT_FOUND' };
  return writeVersion(analysisId, base, v.marks, v.observation, 'restauracao');
}

/** Sem fluxo de reavaliação no modo local: a pessoa reabre a própria análise finalizada. */
export async function reopenAnalysis(analysisId: string): Promise<SaveVersionResult | RpcFailure> {
  const a = await localStore().get<LocalAnalysis>('analyses', analysisId);
  if (!a) return { ok: false, error: 'NOT_FOUND' };
  if (a.status !== 'finalizada') return { ok: false, error: 'FORBIDDEN' };
  return writeVersion(analysisId, a.currentVersion, a.marks, a.observation, 'reabertura', { allowFinalized: true, status: 'em_andamento' });
}

// O rascunho no aparelho (storage/drafts.ts) já guarda o trabalho não salvo; não existe
// "rascunho no servidor" no modo local.
export const saveDraft = async (_analysisId: string, _base: number, _marks: unknown[], _observation: string) => ({ ok: true as const, saved_at: now() });
export const getDraft = async (_analysisId: string) => ({ ok: true, draft: null }) as import('@/data/repo').ServerDraft;
export const discardDraft = async (_analysisId: string) => ({ ok: true });
