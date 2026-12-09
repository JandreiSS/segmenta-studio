/**
 * Banco do modo local (uso sem login): fica só neste computador, no IndexedDB do
 * navegador ou do app de desktop. Nada daqui vai para o Supabase nem para o R2.
 *
 * Três "tabelas", todas com a chave `id`: projetos, imagens (com o arquivo, como Blob)
 * e análises (marcações e histórico de versões).
 */
import type { AnalysisStatus, AnalysisVersion, AnnotationMark } from '@/types';
import type { ProjectLabel } from '@/utils/classes';

export type StoreName = 'projects' | 'images' | 'analyses';

export interface LocalProject {
  id: string;
  name: string;
  description: string;
  labels: ProjectLabel[];
  createdAt: string;
  /** Próximo número de imagem (código IMG-0001, IMG-0002...). */
  nextImageNumber: number;
}

export interface LocalImage {
  id: string;
  projectId: string;
  code: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
  blob: Blob;
  createdAt: string;
  /** Anotações prontas importadas (YOLO/LabelMe): a análise abre com elas tracejadas. */
  preAnnotation?: AnnotationMark[];
}

export interface LocalAnalysis {
  /** Igual ao id da imagem: uma análise por imagem no modo local. */
  id: string;
  imageId: string;
  projectId: string;
  status: AnalysisStatus;
  currentVersion: number;
  marks: AnnotationMark[];
  observation: string;
  /** Do mais novo para o mais antigo, como o histórico do servidor. */
  history: AnalysisVersion[];
  lastSavedAt: string | null;
  finalizedAt: string | null;
}

export interface LocalStore {
  get<T>(store: StoreName, id: string): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  put<T extends { id: string }>(store: StoreName, value: T): Promise<void>;
  delete(store: StoreName, id: string): Promise<void>;
}

const DB_NAME = 'segmenta-local';
const DB_VERSION = 1;
const STORES: StoreName[] = ['projects', 'images', 'analyses'];

const promised = <T,>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Falha no banco local.'));
  });

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Não foi possível abrir o banco local.'));
    req.onblocked = () => reject(new Error('O banco local está aberto em outra aba com uma versão antiga. Feche as outras abas.'));
  });
}

export function indexedDbStore(): LocalStore {
  let db: Promise<IDBDatabase> | null = null;
  const tx = async (store: StoreName, mode: IDBTransactionMode) => {
    db ??= openDb();
    return (await db).transaction(store, mode).objectStore(store);
  };
  return {
    get: async <T,>(store: StoreName, id: string) => (await promised((await tx(store, 'readonly')).get(id))) as T | undefined,
    getAll: async <T,>(store: StoreName) => (await promised((await tx(store, 'readonly')).getAll())) as T[],
    put: async (store, value) => {
      await promised((await tx(store, 'readwrite')).put(value));
    },
    delete: async (store, id) => {
      await promised((await tx(store, 'readwrite')).delete(id));
    },
  };
}

/** Banco em memória: para os testes (e se o IndexedDB não existir). */
export function memoryStore(): LocalStore {
  const data: Record<StoreName, Map<string, unknown>> = { projects: new Map(), images: new Map(), analyses: new Map() };
  const clone = <T,>(v: T): T => (v instanceof Object && !(v instanceof Blob) ? structuredClone(v) : v);
  return {
    get: async <T,>(store: StoreName, id: string) => clone(data[store].get(id)) as T | undefined,
    getAll: async <T,>(store: StoreName) => [...data[store].values()].map(clone) as T[],
    put: async (store, value) => {
      data[store].set(value.id, clone(value));
    },
    delete: async (store, id) => {
      data[store].delete(id);
    },
  };
}

let current: LocalStore | null = null;

/** O banco local em uso. Pede ao navegador para não apagar os dados sozinho. */
export function localStore(): LocalStore {
  if (!current) {
    const hasIdb = typeof indexedDB !== 'undefined';
    current = hasIdb ? indexedDbStore() : memoryStore();
    if (hasIdb && typeof navigator !== 'undefined' && navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
  }
  return current;
}

/** Só para os testes. */
export function setLocalStore(store: LocalStore | null) {
  current = store;
}
