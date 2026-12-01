/**
 * Segmentação por clique (ferramenta "Segmentar", fase 1). Sem IA e sem bibliotecas:
 *  1. cor de referência = média 3x3 em volta do pixel clicado;
 *  2. crescimento de região (4 vizinhos) enquanto a cor estiver a até `tolerance` da
 *     referência (distância no RGB), sem ultrapassar o limite de área;
 *  3. marcações que já existem são "outros núcleos": cada pixel fica com o ponto mais
 *     próximo (o clique ou uma marcação), então dois núcleos encostados não se fundem;
 *  4. corte de "pescoço": um afinamento (abertura morfológica) separa partes ligadas por uma
 *     faixa estreita, e fica só a do clique, reconstituída até a borda original;
 *  5. a borda externa é rastreada (Moore) e simplificada (Douglas-Peucker) até virar um
 *     polígono leve, que o usuário ainda pode editar à mão.
 * Entrada e saída: pixels da imagem reduzida; o polígono sai em % da imagem, como as
 * marcações. O motor pode ser trocado por IA no futuro sem mudar quem chama.
 */

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface SegmentOptions {
  /** Distância máxima de cor (RGB, 0 a ~441) até a cor do clique. */
  tolerance: number;
  /** Outras marcações (em pixels desta imagem): a região não passa para o lado delas. */
  blockers?: { x: number; y: number }[];
  /** Área máxima, em fração da imagem (padrão 15%). */
  maxAreaFraction?: number;
  /** Área máxima em pixels (ex.: 3x o tamanho típico dos núcleos já marcados). Vale o menor limite. */
  maxAreaPx?: number;
  /** Raio do corte de "pescoço" entre células ligadas por faixa estreita (padrão 2 px; 0 desliga). */
  neckRadius?: number;
  /** Área mínima, em pixels (padrão 12). */
  minArea?: number;
  /** Máximo de vértices do polígono (padrão 60). */
  maxVertices?: number;
}

export type SegmentResult =
  | { ok: true; polygon: { x: number; y: number }[]; areaPx: number }
  | { ok: false; reason: 'fora' | 'grande' | 'pequena' };

/** Níveis de tolerância oferecidos na tela. */
export const TOLERANCE_LEVELS = { baixa: 28, media: 45, alta: 70 } as const;

export function segmentAt(img: Pixels, sx: number, sy: number, opts: SegmentOptions): SegmentResult {
  const { width: w, height: h, data } = img;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return { ok: false, reason: 'fora' };

  // 1. cor de referência
  let rr = 0;
  let gg = 0;
  let bb = 0;
  let k = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = x0 + dx;
      const y = y0 + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 4;
      rr += data[i];
      gg += data[i + 1];
      bb += data[i + 2];
      k++;
    }
  }
  rr /= k;
  gg /= k;
  bb /= k;
  const tol2 = opts.tolerance * opts.tolerance;
  // Marcações em cima do próprio clique não contam como vizinhas.
  const blockers = (opts.blockers ?? []).filter((b) => Math.hypot(b.x - sx, b.y - sy) > 3);
  const mine = (x: number, y: number) => {
    const d = (x - sx) ** 2 + (y - sy) ** 2;
    return blockers.every((b) => (x - b.x) ** 2 + (y - b.y) ** 2 > d);
  };

  // 2 e 3. crescimento de região
  const n = w * h;
  const maxArea = Math.floor(Math.min((opts.maxAreaFraction ?? 0.15) * n, opts.maxAreaPx ?? Infinity));
  // O crescimento vai um pouco além do limite: o corte de pescoço ainda pode separar a
  // célula do clique do que vazou; o limite de verdade é conferido depois do corte.
  const growCap = Math.min(n, maxArea * 3);
  const mask = new Uint8Array(n);
  const stack = new Int32Array(n);
  let top = 0;
  let area = 0;
  stack[top++] = y0 * w + x0;
  mask[y0 * w + x0] = 1;
  while (top > 0) {
    const p = stack[--top];
    area++;
    if (area > growCap) return { ok: false, reason: 'grande' };
    const px = p % w;
    const py = (p - px) / w;
    const neighbors = [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1];
    for (const q of neighbors) {
      if (q < 0 || mask[q]) continue;
      const i = q * 4;
      const d = (data[i] - rr) ** 2 + (data[i + 1] - gg) ** 2 + (data[i + 2] - bb) ** 2;
      const qx = q % w;
      if (d <= tol2 && mine(qx, (q - qx) / w)) {
        mask[q] = 1;
        stack[top++] = q;
      }
    }
  }
  area = cutNeck(mask, w, h, y0 * w + x0, opts.neckRadius ?? 2) ?? area;
  if (area > maxArea) return { ok: false, reason: 'grande' };
  if (area < (opts.minArea ?? 12)) return { ok: false, reason: 'pequena' };

  // 5. borda externa e simplificação
  const contour = traceBoundary((q) => mask[q] === 1, w, h, y0 * w + x0);
  let eps = 0.9;
  let simple = simplifyClosed(contour, eps);
  while (simple.length > (opts.maxVertices ?? 60) && eps < 50) {
    eps *= 1.4;
    simple = simplifyClosed(contour, eps);
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    ok: true,
    areaPx: area,
    polygon: simple.map((p) => ({ x: round(((p.x + 0.5) / w) * 100), y: round(((p.y + 0.5) / h) * 100) })),
  };
}

/**
 * Abertura morfológica com reconstrução: erode `r` vezes, fica com o pedaço que contém o
 * clique (ou o mais próximo dele) e volta a crescer, só dentro da região original. Altera
 * `mask` e devolve a nova área; null quando não há o que cortar (região fina demais).
 */
function cutNeck(mask: Uint8Array, w: number, h: number, seed: number, r: number): number | null {
  if (r <= 0) return null;
  const n = w * h;
  let core = mask.slice();
  for (let k = 0; k < r; k++) {
    const next = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      if (!core[p]) continue;
      const x = p % w;
      if (x > 0 && x < w - 1 && p >= w && p < n - w && core[p - 1] && core[p + 1] && core[p - w] && core[p + w]) next[p] = 1;
    }
    core = next;
  }
  // Pixel do núcleo mais perto do clique (busca dentro da região original).
  let start = core[seed] ? seed : -1;
  if (start < 0) {
    const seen = new Uint8Array(n);
    const queue = [seed];
    seen[seed] = 1;
    for (let qi = 0; qi < queue.length && start < 0; qi++) {
      const p = queue[qi];
      if (core[p]) start = p;
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < n && !seen[q] && mask[q]) {
          seen[q] = 1;
          queue.push(q);
        }
      }
    }
  }
  if (start < 0) return null;
  // Só o pedaço conectado ao clique.
  const keep = new Uint8Array(n);
  const stack = [start];
  keep[start] = 1;
  while (stack.length) {
    const p = stack.pop() as number;
    const x = p % w;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
      if (q >= 0 && q < n && !keep[q] && core[q]) {
        keep[q] = 1;
        stack.push(q);
      }
    }
  }
  // Reconstrução: cresce r + 1 vezes, só dentro da região original.
  for (let k = 0; k <= r; k++) {
    const grown = keep.slice();
    for (let p = 0; p < n; p++) {
      if (keep[p] || !mask[p]) continue;
      const x = p % w;
      if ((x > 0 && keep[p - 1]) || (x < w - 1 && keep[p + 1]) || (p >= w && keep[p - w]) || (p < n - w && keep[p + w])) grown[p] = 1;
    }
    keep.set(grown);
  }
  let area = 0;
  for (let p = 0; p < n; p++) {
    mask[p] = keep[p];
    area += keep[p];
  }
  return area;
}

/** Rastreamento de Moore da borda externa da região (`inside`) que contém `seed`. */
export function traceBoundary(inside: (p: number) => boolean, w: number, h: number, seed: number): { x: number; y: number }[] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && inside(y * w + x);
  // Ponto de partida: o pixel da região mais à esquerda na linha do clique (borda garantida).
  let sx = seed % w;
  const sy = (seed - sx) / w;
  while (at(sx - 1, sy)) sx--;
  // Vizinhos no sentido horário, começando pelo oeste.
  const dirs = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
  const out: { x: number; y: number }[] = [{ x: sx, y: sy }];
  let cx = sx;
  let cy = sy;
  let back = 0; // de onde viemos: o oeste (fora da região)
  for (let guard = 0; guard < w * h * 4; guard++) {
    let found = false;
    for (let t = 1; t <= 8; t++) {
      const d = (back + t) % 8;
      const nx = cx + dirs[d][0];
      const ny = cy + dirs[d][1];
      if (at(nx, ny)) {
        back = (d + 4) % 8; // a direção de volta, vista do novo pixel
        cx = nx;
        cy = ny;
        found = true;
        break;
      }
    }
    if (!found) break; // pixel isolado
    if (cx === sx && cy === sy) break;
    out.push({ x: cx, y: cy });
  }
  return out;
}

/** Douglas-Peucker num contorno fechado. */
export function simplifyClosed(pts: { x: number; y: number }[], eps: number): { x: number; y: number }[] {
  if (pts.length <= 4) return pts;
  // Divide no ponto mais distante do primeiro, e simplifica as duas metades abertas.
  let far = 0;
  let best = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i].x - pts[0].x) ** 2 + (pts[i].y - pts[0].y) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const a = simplifyOpen(pts.slice(0, far + 1), eps);
  const b = simplifyOpen([...pts.slice(far), pts[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function simplifyOpen(pts: { x: number; y: number }[], eps: number): { x: number; y: number }[] {
  if (pts.length < 3) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const len = Math.hypot(last.x - first.x, last.y - first.y) || 1;
  let index = 0;
  let max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((last.x - first.x) * (first.y - pts[i].y) - (first.x - pts[i].x) * (last.y - first.y)) / len;
    if (d > max) {
      max = d;
      index = i;
    }
  }
  if (max <= eps) return [first, last];
  const left = simplifyOpen(pts.slice(0, index + 1), eps);
  const right = simplifyOpen(pts.slice(index), eps);
  return [...left.slice(0, -1), ...right];
}
