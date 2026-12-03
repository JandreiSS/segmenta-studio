/**
 * Pré-anotação com IA local: YOLOE, DINOv2/DINOv3 + SAM 2.1 e, se instalado, SAM 3.
 *
 * Só existe no app de desktop (Tauri, apps/desktop). O instalador do app não traz a IA:
 * na primeira vez, o app baixa o "pacote de IA" (Python portátil com os motores) e,
 * depois, cada modelo quando ele é escolhido. O Tauri sobe o serviço em 127.0.0.1 com um
 * token sorteado. No navegador comum e no celular a função fica escondida. Para
 * desenvolver no navegador, EXPO_PUBLIC_VLM_URL e EXPO_PUBLIC_VLM_TOKEN apontam para um
 * serviço rodando à mão (services/vlm).
 *
 * Como no pré-marcar por exemplo (RF-17), tudo o que volta vira sugestão tracejada com
 * origem `pre_anotacao`, e nada entra na análise sem a revisão do avaliador.
 */
import { Platform } from 'react-native';

import type { AnnotationMark } from '@/types';

export type VlmEngine = 'yoloe' | 'dinov2' | 'dinov3' | 'sam3';
export type VlmMode = 'exemplos' | 'texto';
export type VlmShape = 'polygon' | 'box';
export type ModelName = 'yoloe' | 'dinov2' | 'dinov3';

export interface VlmConfig {
  url: string;
  token: string;
}

export interface VlmStatus {
  device: string;
  models_dir: string;
  engines: {
    yoloe: { weights: string; downloaded: boolean; loaded: boolean };
    dinov2: { downloaded: boolean };
    dinov3: { downloaded: boolean; note: string };
    sam2: { downloaded: boolean };
    sam3: { weights: string | null; downloaded: boolean; note: string };
  };
}

export interface VlmDetection {
  key: string;
  conf: number | null;
  box: { x: number; y: number; width: number; height: number };
  polygon: { x: number; y: number }[] | null;
}

export interface VlmResult {
  engine: VlmEngine;
  model: string;
  width: number;
  height: number;
  ms: number;
  detections: VlmDetection[];
}

/** Estado do pacote de IA no desktop (comando ai_info do Tauri). */
export interface PackInfo {
  installed: boolean;
  running: boolean;
  installing: boolean;
  version: string;
  source: string;
  data_dir: string;
}

export interface PackProgress {
  phase: 'baixando' | 'conferindo' | 'descompactando' | 'iniciando';
  done: number;
  total: number;
}

interface TauriGlobal {
  core: { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  event: { listen: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void> };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

const tauri = (): TauriGlobal | null =>
  Platform.OS === 'web' && typeof window !== 'undefined' && window.__TAURI__?.core ? window.__TAURI__ : null;

function devConfig(): VlmConfig | null {
  const url = process.env.EXPO_PUBLIC_VLM_URL ?? '';
  if (Platform.OS === 'web' && __DEV__ && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) {
    return { url, token: process.env.EXPO_PUBLIC_VLM_TOKEN ?? '' };
  }
  return null;
}

/** A IA aparece no app de desktop (ou no navegador, só em desenvolvimento). */
export const canUseVlm = () => !!tauri() || !!devConfig();
export const isDesktop = () => !!tauri();

const errText = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : 'Erro desconhecido.');

/** No desktop: o pacote de IA está instalado? (No modo dev, sempre "instalado".) */
export async function packInfo(): Promise<PackInfo | null> {
  const t = tauri();
  if (!t) return null;
  return t.core.invoke<PackInfo>('ai_info');
}

/** Baixa e instala o pacote de IA, avisando o progresso. */
export async function installPack(onProgress: (p: PackProgress) => void): Promise<void> {
  const t = tauri();
  if (!t) return;
  const unlisten = await t.event.listen<PackProgress>('ai-progress', (e) => onProgress(e.payload));
  try {
    await t.core.invoke('ai_install');
  } catch (e) {
    throw new Error(errText(e));
  } finally {
    unlisten();
  }
}

let cached: VlmConfig | null = null;

async function config(): Promise<VlmConfig> {
  const dev = devConfig();
  if (dev && !tauri()) return dev;
  if (cached) return cached;
  const t = tauri();
  if (!t) throw new Error('A IA só está disponível no app de desktop.');
  try {
    cached = await t.core.invoke<VlmConfig>('ai_start');
    return cached;
  } catch (e) {
    throw new Error(errText(e));
  }
}

async function call<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const cfg = await config();
  let res: Response;
  try {
    res = await fetch(`${cfg.url}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${cfg.token}` },
    });
  } catch {
    // O serviço pode ter caído: no desktop, pede ao Tauri para subir de novo uma vez.
    if (retry && tauri()) {
      cached = null;
      return call<T>(path, init, false);
    }
    throw new Error('O serviço de IA não está respondendo.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `Erro ${res.status} no serviço de IA.`);
  return body as T;
}

export const vlmStatus = () => call<VlmStatus>('/status');

/** Baixa os pesos de um modelo (uma vez só). DINO baixa junto o SAM 2.1. */
export const vlmDownload = (name: ModelName) => call<VlmStatus>(`/models/${name}/download`, { method: 'POST' });

/** Caixa (em %) que representa um exemplo para o prompt visual do YOLOE. */
export function exampleBox(m: AnnotationMark, pointSize: number) {
  if (m.type === 'box') return { x: m.x, y: m.y, width: m.width ?? 0, height: m.height ?? 0 };
  if (m.type === 'polygon' && (m.points?.length ?? 0) >= 3) {
    const xs = m.points!.map((p) => p.x);
    const ys = m.points!.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  // Ponto: sem tamanho próprio, usa o tamanho típico dos outros exemplos (ou o padrão).
  return { x: m.x - pointSize / 2, y: m.y - pointSize / 2, width: pointSize, height: pointSize };
}

/** Lado típico (mediana, em %) das caixas e polígonos marcados; padrão de 3% da imagem. */
export function typicalSize(marks: AnnotationMark[]): number {
  const sizes = marks
    .filter((m) => m.type !== 'point')
    .map((m) => {
      const b = exampleBox(m, 0);
      return Math.sqrt(Math.max(b.width, 0.01) * Math.max(b.height, 0.01));
    })
    .filter((s) => s <= 20) // regiões de interesse não contam como tamanho de objeto
    .sort((a, b) => a - b);
  return sizes.length ? sizes[Math.floor(sizes.length / 2)] : 3;
}

export interface PredictInput {
  imageUri: string;
  engine: VlmEngine;
  mode: VlmMode;
  shape: VlmShape;
  conf: number;
  /** DINO: 0 (só muito parecidos) a 1 (aceita bem diferentes). */
  sensitivity?: number;
  prompts?: { key: string; text: string }[];
  examples?: { key: string; x: number; y: number; width: number; height: number }[];
}

export async function vlmPredict(input: PredictInput): Promise<VlmResult> {
  let blob: Blob;
  try {
    const res = await fetch(input.imageUri, { mode: 'cors' });
    if (!res.ok) throw new Error(String(res.status));
    blob = await res.blob();
  } catch {
    throw new Error('Não foi possível ler esta imagem para enviar à IA.');
  }
  const form = new FormData();
  form.append('file', blob, 'imagem');
  form.append('engine', input.engine);
  form.append('mode', input.mode);
  form.append('shape', input.shape);
  form.append('conf', String(input.conf));
  form.append('sensitivity', String(input.sensitivity ?? 0.5));
  form.append('prompts', JSON.stringify(input.prompts ?? []));
  form.append('examples', JSON.stringify(input.examples ?? []));
  return call<VlmResult>('/predict', { method: 'POST', body: form });
}

/**
 * A detecção já está marcada quando o centro dela cai numa marcação de tamanho parecido.
 * Uma caixa grande (por exemplo, a região de interesse) não esconde o que há dentro dela.
 */
const alreadyMarked = (d: VlmDetection, m: AnnotationMark) => {
  const b = exampleBox(m, Math.max(1.5, Math.sqrt(d.box.width * d.box.height)));
  const p = { x: d.box.x + d.box.width / 2, y: d.box.y + d.box.height / 2 };
  const similar = b.width * b.height <= 4 * Math.max(d.box.width * d.box.height, 0.01);
  return similar && p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
};

/**
 * Converte as detecções em sugestões no formato do editor, sem repetir o que já está
 * marcado (o centro da detecção cai dentro de uma marcação existente).
 */
export function detectionsToMarks(
  detections: VlmDetection[],
  existing: AnnotationMark[],
  shape: VlmShape,
): Omit<AnnotationMark, 'id' | 'createdAt' | 'isAutoSuggested'>[] {
  const out: Omit<AnnotationMark, 'id' | 'createdAt' | 'isAutoSuggested'>[] = [];
  for (const d of detections) {
    const center = { x: d.box.x + d.box.width / 2, y: d.box.y + d.box.height / 2 };
    if (existing.some((m) => alreadyMarked(d, m))) continue;
    if (shape === 'polygon' && d.polygon && d.polygon.length >= 3) {
      out.push({ type: 'polygon', label: d.key, x: center.x, y: center.y, points: d.polygon });
    } else {
      out.push({ type: 'box', label: d.key, x: d.box.x, y: d.box.y, width: d.box.width, height: d.box.height });
    }
  }
  return out;
}
