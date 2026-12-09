// CÓPIA de apps/mobile/src/utils/annotationImport.ts (o teste annotationImportCopy confere).
// Importação de anotações prontas como pré-anotação (09/12/2026).
//
// Formatos aceitos, um arquivo por imagem, ligados pelo nome (roi_16.jpg <-> roi_16.txt):
//  - YOLO (.txt): uma linha por objeto, coordenadas normalizadas (0 a 1).
//      detecção:     "classe cx cy largura altura"  -> caixa (ou ponto no centro)
//      segmentação:  "classe x1 y1 x2 y2 x3 y3 ..." -> polígono
//  - LabelMe (.json): shapes em pixels (rectangle, point, polygon, circle), o mesmo
//    formato que o app exporta.
// As classes do arquivo ("0", "1" no YOLO; o nome no LabelMe) são ligadas às classes do
// projeto na tela de envio. As marcações entram tracejadas (sugestões), como as da IA.
import type { AnnotationMark } from './annotationTypes.ts';

export type ImportMode = 'caixas' | 'pontos';

/** Marcação lida do arquivo, antes de ligar a classe do arquivo a uma classe do projeto. */
export interface RawMark {
  sourceClass: string;
  type: AnnotationMark['type'];
  x: number;
  y: number;
  width?: number;
  height?: number;
  points?: { x: number; y: number }[];
}

export interface ParsedAnnotationFile {
  /** Nome do arquivo sem extensão e sem pasta, em minúsculas (chave de ligação com a imagem). */
  base: string;
  fileName: string;
  format: 'yolo' | 'labelme';
  marks: RawMark[];
  /** Linhas ou formas que não deu para ler. */
  skipped: number;
}

export const ANNOTATION_EXTENSIONS = ['txt', 'json'];

/** "pasta/roi_16.JPG" -> "roi_16" */
export function baseName(fileName: string): string {
  const last = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = last.lastIndexOf('.');
  return (dot > 0 ? last.slice(0, dot) : last).toLowerCase();
}

const clamp = (v: number) => Math.min(100, Math.max(0, v));
const round = (v: number) => Math.round(v * 10000) / 10000;
const pct = (v: number) => round(clamp(v * 100));

export function parseYolo(text: string): { marks: RawMark[]; skipped: number } {
  const marks: RawMark[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (!parts[0]) continue;
    const nums = parts.slice(1).map(Number);
    const ok = /^\d+$/.test(parts[0]) && nums.length >= 4 && nums.every((n) => Number.isFinite(n) && n >= -0.01 && n <= 1.01);
    if (!ok) {
      skipped++;
      continue;
    }
    const sourceClass = parts[0];
    if (nums.length === 4) {
      const [cx, cy, w, h] = nums;
      if (w <= 0 || h <= 0) {
        skipped++;
        continue;
      }
      marks.push({ sourceClass, type: 'box', x: pct(cx - w / 2), y: pct(cy - h / 2), width: pct(w), height: pct(h) });
    } else if (nums.length >= 6 && nums.length % 2 === 0) {
      const points = [];
      for (let k = 0; k < nums.length; k += 2) points.push({ x: pct(nums[k]), y: pct(nums[k + 1]) });
      marks.push({ sourceClass, type: 'polygon', x: points[0].x, y: points[0].y, points });
    } else {
      skipped++;
    }
  }
  return { marks, skipped };
}

interface LabelmeShape {
  label?: unknown;
  shape_type?: unknown;
  points?: unknown;
}

export function parseLabelme(text: string): { marks: RawMark[]; skipped: number } {
  const doc = JSON.parse(text) as { shapes?: LabelmeShape[]; imageWidth?: number; imageHeight?: number };
  const w = Number(doc.imageWidth);
  const h = Number(doc.imageHeight);
  if (!Array.isArray(doc.shapes) || !(w > 0) || !(h > 0)) throw new Error('JSON sem "shapes", "imageWidth" e "imageHeight" (formato LabelMe).');
  const marks: RawMark[] = [];
  let skipped = 0;
  for (const s of doc.shapes) {
    const pts = Array.isArray(s.points) ? (s.points as unknown[]).filter((p): p is [number, number] =>
      Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))) : [];
    const label = typeof s.label === 'string' || typeof s.label === 'number' ? String(s.label).trim() : '';
    const P = pts.map(([x, y]) => ({ x: pct(Number(x) / w), y: pct(Number(y) / h) }));
    const type = String(s.shape_type ?? (P.length === 1 ? 'point' : 'polygon'));
    if (!label || !P.length) {
      skipped++;
    } else if (type === 'point') {
      marks.push({ sourceClass: label, type: 'point', x: P[0].x, y: P[0].y });
    } else if (type === 'rectangle' && P.length >= 2) {
      const x = Math.min(P[0].x, P[1].x);
      const y = Math.min(P[0].y, P[1].y);
      marks.push({ sourceClass: label, type: 'box', x, y, width: round(Math.abs(P[1].x - P[0].x)), height: round(Math.abs(P[1].y - P[0].y)) });
    } else if (type === 'circle' && P.length >= 2) {
      const r = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y);
      marks.push({ sourceClass: label, type: 'box', x: pct((P[0].x - r) / 100), y: pct((P[0].y - r) / 100), width: round(2 * r), height: round(2 * r) });
    } else if (type === 'polygon' && P.length >= 3) {
      marks.push({ sourceClass: label, type: 'polygon', x: P[0].x, y: P[0].y, points: P });
    } else {
      skipped++;
    }
  }
  return { marks, skipped };
}

/** Lê um arquivo de anotação; lança erro com mensagem em português se não der. */
export function parseAnnotationFile(fileName: string, text: string): ParsedAnnotationFile {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'txt') return { base: baseName(fileName), fileName, format: 'yolo', ...parseYolo(text) };
  if (ext === 'json') {
    try {
      return { base: baseName(fileName), fileName, format: 'labelme', ...parseLabelme(text) };
    } catch (e) {
      throw new Error(e instanceof SyntaxError ? 'JSON inválido.' : e instanceof Error ? e.message : 'Arquivo inválido.');
    }
  }
  throw new Error('Use .txt (YOLO) ou .json (LabelMe).');
}

/** Classes que aparecem nos arquivos, com quantas marcações cada uma tem. */
export function sourceClasses(files: ParsedAnnotationFile[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const f of files) for (const m of f.marks) counts.set(m.sourceClass, (counts.get(m.sourceClass) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (/^\d+$/.test(a.name) && /^\d+$/.test(b.name) ? Number(a.name) - Number(b.name) : a.name.localeCompare(b.name)));
}

/**
 * Sugestão inicial de ligação: nome igual ao de uma classe do projeto; senão, YOLO "0" vai
 * para a primeira classe, "1" para a segunda...
 */
export function defaultMapping(classes: { name: string }[], labels: { key: string; name: string }[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const c of classes) {
    const byName = labels.find((l) => l.name.trim().toLowerCase() === c.name.toLowerCase() || l.key === c.name.toLowerCase());
    const byIndex = /^\d+$/.test(c.name) ? labels[Number(c.name)] : undefined;
    out[c.name] = (byName ?? byIndex)?.key ?? null;
  }
  return out;
}

/**
 * Marcações de pré-anotação de um arquivo, já com as classes do projeto. Classe sem
 * ligação (null) fica de fora. No modo "pontos", caixas e polígonos viram o ponto central.
 */
export function toPreAnnotation(
  file: ParsedAnnotationFile,
  mapping: Record<string, string | null>,
  mode: ImportMode,
  now = new Date().toISOString(),
): AnnotationMark[] {
  const out: AnnotationMark[] = [];
  file.marks.forEach((m, k) => {
    const label = mapping[m.sourceClass];
    if (!label) return;
    const base = { id: `imp_${k}`, label, isAutoSuggested: true, origin: 'pre_anotacao' as const, createdAt: now };
    if (mode === 'pontos' && m.type !== 'point') {
      const pts = m.type === 'polygon' && m.points?.length ? m.points : null;
      const cx = pts ? pts.reduce((s, p) => s + p.x, 0) / pts.length : m.x + (m.width ?? 0) / 2;
      const cy = pts ? pts.reduce((s, p) => s + p.y, 0) / pts.length : m.y + (m.height ?? 0) / 2;
      out.push({ ...base, type: 'point', x: round(cx), y: round(cy) });
    } else {
      out.push({ ...base, type: m.type, x: m.x, y: m.y,
                 ...(m.width !== undefined ? { width: m.width, height: m.height } : {}),
                 ...(m.points ? { points: m.points } : {}) });
    }
  });
  return out;
}
