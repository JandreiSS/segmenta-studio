/**
 * Projetos, imagens e exportação do modo local (sem login). Monta os mesmos objetos que
 * as telas já usam (Project, Batch, ImageItem, EvaluatorAnalysis), para o editor e o
 * histórico funcionarem sem mudança. Cada projeto local tem um "lote" de mesmo id.
 */
import type { DocumentPickerAsset } from 'expo-document-picker';

import { type LocalAnalysis, type LocalImage, type LocalProject, localStore } from '@/data/local/db';
import { forgetImageUrl, imageUrl } from '@/data/local/localRepo';
import type { RoleData } from '@/data/repo';
import { env } from '@/config/env';
import { readAssetBytes } from '@/services/files';
import type { AnnotationMark, EvaluatorAnalysis, ImageItem, User } from '@/types';
import { countByClass, DEFAULT_LABELS, generateCsvExport, generateLabelmeJson, keyFromName, type ProjectLabel, sortLabels } from '@/utils/classes';
import { ImageFormatError, inspectImage } from '@/utils/imageMetadata';

export const LOCAL_USER: User = {
  id: 'local',
  name: 'Uso local',
  email: '',
  roles: ['Avaliador'],
  isActive: true,
  createdAt: new Date(0).toISOString(),
};

const now = () => new Date().toISOString();
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const toItem = (img: LocalImage, project: LocalProject, a: LocalAnalysis | undefined, url: string | null): ImageItem => ({
  id: img.id,
  code: img.code,
  batchId: project.id,
  batchName: project.name,
  imageUrl: url ?? '',
  opticalMagnification: '—',
  organ: img.fileName,
  uploadedAt: img.createdAt,
  width: img.width,
  height: img.height,
  assignedEvaluatorIds: [LOCAL_USER.id],
  requiredEvaluatorsCount: 1,
  status: a?.status === 'finalizada' ? 'validada' : a?.status === 'em_andamento' ? 'em_andamento' : 'pendente',
});

const toAnalysis = (a: LocalAnalysis): EvaluatorAnalysis => ({
  id: a.id,
  imageId: a.imageId,
  evaluatorId: LOCAL_USER.id,
  evaluatorCode: 'Minha análise',
  status: a.status,
  currentVersion: a.currentVersion,
  lastSavedAt: a.lastSavedAt ?? '',
  finalizedAt: a.finalizedAt ?? undefined,
  marks: a.marks,
  observation: a.observation,
  history: a.history,
  hashSHA256: '—',
});

/** Tudo o que as telas precisam, lido do banco local. */
export async function loadLocalData(): Promise<RoleData> {
  const db = localStore();
  const [projects, images, analyses] = await Promise.all([
    db.getAll<LocalProject>('projects'),
    db.getAll<LocalImage>('images'),
    db.getAll<LocalAnalysis>('analyses'),
  ]);
  projects.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  images.sort((a, b) => a.code.localeCompare(b.code));
  const urls = await Promise.all(images.map((i) => imageUrl(i.id)));
  const analysisOf = new Map(analyses.map((a) => [a.imageId, a]));
  const items = images.flatMap((img, k) => {
    const p = projects.find((x) => x.id === img.projectId);
    return p ? [toItem(img, p, analysisOf.get(img.id), urls[k])] : [];
  });
  return {
    users: [LOCAL_USER],
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      code: '',
      description: p.description,
      managerId: LOCAL_USER.id,
      managerName: LOCAL_USER.name,
      batchesCount: 1,
      createdAt: p.createdAt,
      status: 'ativo',
    })),
    batches: projects.map((p) => {
      const imgs = items.filter((i) => i.batchId === p.id);
      return {
        id: p.id,
        projectId: p.id,
        name: p.name,
        evaluatorsPerImage: 1,
        createdAt: p.createdAt,
        createdBy: LOCAL_USER.name,
        description: p.description,
        imagesCount: imgs.length,
        completedImagesCount: imgs.filter((i) => i.status === 'validada').length,
      };
    }),
    images: items,
    analyses: analyses.map(toAnalysis),
    auditLogs: [],
    validationFinalized: {},
    imageVersions: Object.fromEntries(items.map((i) => [i.id, i.id])),
    projectMembers: [],
    labelsByProject: Object.fromEntries(projects.map((p) => [p.id, p.labels])),
  };
}

// --- Projetos ------------------------------------------------------------------------

export async function createLocalProject(name: string, description: string): Promise<string> {
  const project: LocalProject = {
    id: newId('lp'),
    name: name.trim(),
    description: description.trim(),
    labels: DEFAULT_LABELS.map((l) => ({ ...l })),
    createdAt: now(),
    nextImageNumber: 1,
  };
  await localStore().put('projects', project);
  return project.id;
}

export async function updateLocalProject(id: string, patch: { name?: string; description?: string; labels?: ProjectLabel[] }) {
  const db = localStore();
  const p = await db.get<LocalProject>('projects', id);
  if (!p) throw new Error('Projeto não encontrado.');
  await db.put<LocalProject>('projects', {
    ...p,
    ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
    ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
    ...(patch.labels ? { labels: patch.labels } : {}),
  });
}

/** Classes (como R-24): a chave nasce do nome e não muda; nada é apagado, só desativado. */
export async function createLocalLabel(projectId: string, data: { name: string; color: string; symbol: ProjectLabel['symbol'] }) {
  const p = await localStore().get<LocalProject>('projects', projectId);
  if (!p) throw new Error('Projeto não encontrado.');
  const label: ProjectLabel = {
    key: keyFromName(data.name, p.labels.map((l) => l.key)),
    name: data.name.trim(),
    color: data.color,
    symbol: data.symbol,
    isActive: true,
    sortOrder: Math.max(0, ...p.labels.map((l) => l.sortOrder)) + 1,
  };
  await updateLocalProject(projectId, { labels: [...p.labels, label] });
}

export async function updateLocalLabel(
  projectId: string,
  key: string,
  patch: { name?: string; color?: string; symbol?: ProjectLabel['symbol']; isActive?: boolean; sortOrder?: number },
) {
  const p = await localStore().get<LocalProject>('projects', projectId);
  if (!p) throw new Error('Projeto não encontrado.');
  const labels = p.labels.map((l) =>
    l.key !== key
      ? l
      : {
          ...l,
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
          ...(patch.symbol !== undefined ? { symbol: patch.symbol } : {}),
          ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
          ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
        },
  );
  await updateLocalProject(projectId, { labels });
}

export async function deleteLocalImage(imageId: string) {
  const db = localStore();
  await db.delete('analyses', imageId);
  await db.delete('images', imageId);
  forgetImageUrl(imageId);
}

export async function deleteLocalProject(projectId: string) {
  const db = localStore();
  const images = (await db.getAll<LocalImage>('images')).filter((i) => i.projectId === projectId);
  for (const img of images) await deleteLocalImage(img.id);
  await db.delete('projects', projectId);
}

// --- Importar imagens ------------------------------------------------------------------

export interface LocalImportReport {
  imported: string[];
  duplicates: string[];
  rejected: { filename: string; reason: string }[];
  /** Imagens que entraram com anotações prontas (pré-anotação). */
  preAnnotated?: number;
}

/** JPG e PNG (o navegador não exibe TIFF). Recusa duplicadas pelo SHA-256 no projeto. */
export async function importLocalImages(
  projectId: string,
  assets: Pick<DocumentPickerAsset, 'name' | 'size' | 'uri' | 'file' | 'mimeType'>[],
  onProgress?: (done: number, total: number, name: string) => void,
  readBytes: (asset: DocumentPickerAsset) => Promise<Uint8Array> = readAssetBytes,
  preAnnotationFor?: (fileName: string) => AnnotationMark[] | null,
): Promise<LocalImportReport> {
  const db = localStore();
  const project = await db.get<LocalProject>('projects', projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const existing = (await db.getAll<LocalImage>('images')).filter((i) => i.projectId === projectId);
  const known = new Map(existing.map((i) => [i.sha256, i.code]));
  const report: LocalImportReport = { imported: [], duplicates: [], rejected: [] };
  const maxBytes = env.uploadMaxMb * 1024 * 1024;
  let next = project.nextImageNumber;

  for (const [k, asset] of assets.entries()) {
    try {
      if (asset.size && asset.size > maxBytes) throw new ImageFormatError(`Arquivo acima de ${env.uploadMaxMb} MB.`);
      const bytes = new Uint8Array(await readBytes(asset as DocumentPickerAsset));
      const info = inspectImage(bytes);
      if (info.mimeType === 'image/tiff') throw new ImageFormatError('TIFF ainda não é aceito no uso local. Converta para PNG ou JPG.');
      const sha256 = await sha256Hex(bytes);
      const dup = known.get(sha256);
      if (dup) {
        report.duplicates.push(`${asset.name} (igual a ${dup})`);
      } else {
        const code = `IMG-${String(next++).padStart(4, '0')}`;
        const img: LocalImage = {
          id: newId('li'),
          projectId,
          code,
          fileName: asset.name,
          mimeType: info.mimeType,
          width: info.width,
          height: info.height,
          sizeBytes: bytes.byteLength,
          sha256,
          blob: new Blob([bytes], { type: info.mimeType }),
          createdAt: now(),
        };
        const pre = preAnnotationFor?.(asset.name);
        if (pre?.length) {
          img.preAnnotation = pre;
          report.preAnnotated = (report.preAnnotated ?? 0) + 1;
        }
        await db.put('images', img);
        await db.put<LocalAnalysis>('analyses', {
          id: img.id,
          imageId: img.id,
          projectId,
          status: 'pendente',
          currentVersion: 0,
          marks: [],
          observation: '',
          history: [],
          lastSavedAt: null,
          finalizedAt: null,
        });
        known.set(sha256, code);
        report.imported.push(code);
      }
    } catch (e) {
      report.rejected.push({ filename: asset.name, reason: e instanceof Error ? e.message : 'Arquivo inválido.' });
    }
    onProgress?.(k + 1, assets.length, asset.name);
  }
  if (next !== project.nextImageNumber) await db.put<LocalProject>('projects', { ...project, nextImageNumber: next });
  return report;
}

// --- Exportar ------------------------------------------------------------------------

const STATUS_TEXT: Record<LocalAnalysis['status'], string> = { pendente: 'Pendente', em_andamento: 'Em andamento', finalizada: 'Finalizada' };

/** CSV com a contagem por classe de cada imagem do projeto. */
export async function exportProjectCsv(projectId: string): Promise<{ name: string; content: string }> {
  const { project, images, analyses } = await projectContent(projectId);
  const content = generateCsvExport(
    project.name,
    project.labels,
    images.map((img) => {
      const a = analyses.get(img.id);
      return {
        imageCode: `${img.code} (${img.fileName})`,
        evaluatorCode: 'Local',
        counts: countByClass(a?.marks ?? []),
        status: STATUS_TEXT[a?.status ?? 'pendente'],
        lastSavedAt: a?.lastSavedAt ?? '',
        observation: a?.observation ?? '',
      };
    }),
  );
  return { name: `${fileSafe(project.name)}-contagens.csv`, content };
}

/** JSON com as classes e as marcações de todas as imagens (formato Labelme por imagem). */
export async function exportProjectJson(projectId: string): Promise<{ name: string; content: string }> {
  const { project, images, analyses } = await projectContent(projectId);
  const labels = sortLabels(project.labels);
  const content = JSON.stringify(
    {
      app: 'Segmenta Studio (uso local)',
      exportedAt: now(),
      project: { name: project.name, description: project.description, labels },
      images: images.map((img) => {
        const a = analyses.get(img.id);
        return {
          code: img.code,
          fileName: img.fileName,
          width: img.width,
          height: img.height,
          sha256: img.sha256,
          status: a?.status ?? 'pendente',
          version: a?.currentVersion ?? 0,
          classCounts: countByClass(a?.marks ?? []),
          observation: a?.observation ?? '',
          marks: a?.marks ?? [],
          labelme: JSON.parse(generateLabelmeJson(img.code, img.width, img.height, a?.marks ?? [], labels)),
        };
      }),
    },
    null,
    2,
  );
  return { name: `${fileSafe(project.name)}-anotacoes.json`, content };
}

async function projectContent(projectId: string) {
  const db = localStore();
  const project = await db.get<LocalProject>('projects', projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const images = (await db.getAll<LocalImage>('images')).filter((i) => i.projectId === projectId).sort((a, b) => a.code.localeCompare(b.code));
  const analyses = new Map((await db.getAll<LocalAnalysis>('analyses')).filter((a) => a.projectId === projectId).map((a) => [a.imageId, a]));
  return { project, images, analyses };
}

const fileSafe = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'projeto';
