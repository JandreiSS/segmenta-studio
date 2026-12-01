/**
 * Pré-marcar por exemplo (genérico: serve para qualquer classe e coloração). Sem IA:
 *  1. cada exemplo (marcação da classe ativa) dá uma cor de referência (média dentro do
 *     polígono, ou 3x3 em volta do ponto) e um tamanho (área do polígono, ou da região
 *     que a segmentação acha em volta do ponto);
 *  2. a máscara junta os pixels perto de QUALQUER cor de referência;
 *  3. uma abertura morfológica separa regiões ligadas por faixa estreita;
 *  4. cada região conectada vira sugestão se o tamanho for compatível com os exemplos
 *     (entre 30% do menor e 3x o maior) e se ainda não houver marcação dentro dela.
 * Entrada em pixels da imagem reduzida; saída em % da imagem, como as marcações.
 */
import { type Pixels, segmentAt, simplifyClosed, traceBoundary } from './segmentation';

type Pt = { x: number; y: number };

/** Exemplo em pixels: o centro e, se for polígono, os vértices. */
export interface Example extends Pt {
  points?: Pt[];
}

export interface Suggestion extends Pt {
  polygon?: Pt[];
}

export interface SimilarOptions {
  /** Distância máxima de cor (RGB) até alguma cor de referência. */
  tolerance: number;
  /** Centros das marcações que já existem (pixels): regiões com uma delas dentro são puladas. */
  existing: Pt[];
  /** Formato das sugestões (segue o dos exemplos). */
  shape: 'polygon' | 'point';
  /** Raio do corte entre regiões ligadas por faixa estreita (padrão 2 px). */
  neckRadius?: number;
  /** Máximo de sugestões (padrão 200). */
  maxResults?: number;
}

function polygonArea(points: Pt[]): number {
  let a = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    a += p.x * q.y - q.x * p.y;
  });
  return Math.abs(a) / 2;
}

function insidePolygon(points: Pt[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function meanColor(img: Pixels, ex: Example): [number, number, number] | null {
  const { width: w, height: h, data } = img;
  let r = 0;
  let g = 0;
  let b = 0;
  let k = 0;
  const add = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    k++;
  };
  if (ex.points && ex.points.length >= 3) {
    const xs = ex.points.map((p) => p.x);
    const ys = ex.points.map((p) => p.y);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
        if (insidePolygon(ex.points, x, y)) add(x, y);
      }
    }
  }
  if (!k) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) add(Math.floor(ex.x) + dx, Math.floor(ex.y) + dy);
  }
  return k ? [r / k, g / k, b / k] : null;
}

function exampleArea(img: Pixels, e: Example, tolerance: number): number {
  if (e.points && e.points.length >= 3) return polygonArea(e.points);
  const r = segmentAt(img, e.x, e.y, { tolerance });
  return r.ok ? r.areaPx : 0;
}

export function findSimilar(img: Pixels, examples: Example[], opts: SimilarOptions): Suggestion[] {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const refs = examples.map((e) => meanColor(img, e)).filter((c): c is [number, number, number] => !!c);
  if (!refs.length) return [];

  // 1. tamanho dos exemplos
  const sizes = examples.map((e) => exampleArea(img, e, opts.tolerance)).filter((a) => a > 0);
  const minArea = sizes.length ? Math.max(12, 0.3 * Math.min(...sizes)) : 12;
  const maxArea = sizes.length ? 3 * Math.max(...sizes) : 0.03 * n;

  // 2. máscara de cor
  const tol2 = opts.tolerance * opts.tolerance;
  const mask = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    for (const [r, g, b] of refs) {
      if ((data[i] - r) ** 2 + (data[i + 1] - g) ** 2 + (data[i + 2] - b) ** 2 <= tol2) {
        mask[p] = 1;
        break;
      }
    }
  }

  // 3. abertura: erode, rotula o que sobrou e volta a crescer só dentro da máscara
  const radius = opts.neckRadius ?? 2;
  let core = mask;
  for (let k = 0; k < radius; k++) {
    const next = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      if (!core[p]) continue;
      const x = p % w;
      if (x > 0 && x < w - 1 && p >= w && p < n - w && core[p - 1] && core[p + 1] && core[p - w] && core[p + w]) next[p] = 1;
    }
    core = next;
  }
  const label = new Int32Array(n);
  let count = 0;
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (!core[s] || label[s]) continue;
    label[s] = ++count;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop() as number;
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < n && core[q] && !label[q]) {
          label[q] = count;
          stack.push(q);
        }
      }
    }
  }
  for (let k = 0; k <= radius; k++) {
    const grown = label.slice();
    for (let p = 0; p < n; p++) {
      if (label[p] || !mask[p]) continue;
      const x = p % w;
      grown[p] = (x > 0 && label[p - 1]) || (x < w - 1 && label[p + 1]) || (p >= w && label[p - w]) || (p < n - w && label[p + w]) || 0;
    }
    label.set(grown);
  }

  // 4. regiões de tamanho compatível e sem marcação dentro
  const area = new Int32Array(count + 1);
  const sumX = new Float64Array(count + 1);
  const sumY = new Float64Array(count + 1);
  const first = new Int32Array(count + 1).fill(-1);
  for (let p = 0; p < n; p++) {
    const l = label[p];
    if (!l) continue;
    area[l]++;
    sumX[l] += p % w;
    sumY[l] += Math.floor(p / w);
    if (first[l] < 0) first[l] = p;
  }
  const taken = new Uint8Array(count + 1);
  for (const e of opts.existing) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = Math.floor(e.x) + dx;
        const y = Math.floor(e.y) + dy;
        if (x >= 0 && y >= 0 && x < w && y < h) taken[label[y * w + x]] = 1;
      }
    }
  }

  const round = (v: number) => Math.round(v * 100) / 100;
  const toPct = (x: number, y: number) => ({ x: round(((x + 0.5) / w) * 100), y: round(((y + 0.5) / h) * 100) });
  const out: Suggestion[] = [];
  for (let l = 1; l <= count && out.length < (opts.maxResults ?? 200); l++) {
    if (taken[l] || area[l] < minArea || area[l] > maxArea) continue;
    const center = toPct(sumX[l] / area[l], sumY[l] / area[l]);
    if (opts.shape === 'point') {
      out.push(center);
      continue;
    }
    const contour = traceBoundary((q) => label[q] === l, w, h, first[l]);
    let eps = 0.9;
    let simple = simplifyClosed(contour, eps);
    while (simple.length > 40 && eps < 50) {
      eps *= 1.4;
      simple = simplifyClosed(contour, eps);
    }
    if (simple.length < 3) continue;
    out.push({ ...center, polygon: simple.map((p) => toPct(p.x, p.y)) });
  }
  return out;
}
