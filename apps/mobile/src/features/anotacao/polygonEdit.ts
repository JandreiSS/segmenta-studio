// Edição manual dos vértices de um polígono (segmentação, fase 1). Coordenadas em % da
// imagem; a conversão para a tela vem de quem chama, para estas funções serem puras.
import { simplifyClosed } from '@/features/anotacao/segmentation';

type Pt = { x: number; y: number };

export type Handle = { kind: 'vertex' | 'mid'; index: number };

/** O vértice (prioridade) ou o ponto do meio de uma borda mais perto do toque, dentro da tolerância em px. */
export function pickHandle(points: Pt[], toScreen: (p: Pt) => Pt, sx: number, sy: number, tolerance = 14): Handle | null {
  let best: Handle | null = null;
  let bestD = tolerance;
  points.forEach((p, i) => {
    const s = toScreen(p);
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = { kind: 'vertex', index: i };
    }
  });
  if (best) return best;
  bestD = tolerance;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    const s = toScreen({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = { kind: 'mid', index: i };
    }
  });
  return best;
}

export const moveVertex = (points: Pt[], index: number, to: Pt): Pt[] => points.map((p, i) => (i === index ? to : p));

/** Novo vértice entre `index` e o seguinte. */
export const insertVertex = (points: Pt[], index: number, at: Pt): Pt[] => [...points.slice(0, index + 1), at, ...points.slice(index + 1)];

/** Remove o vértice, mas um polígono nunca fica com menos de 3. */
export const removeVertex = (points: Pt[], index: number): Pt[] => (points.length <= 3 ? points : points.filter((_, i) => i !== index));

export const polygonCenter = (points: Pt[]): Pt => ({
  x: Math.round((points.reduce((s, p) => s + p.x, 0) / points.length) * 100) / 100,
  y: Math.round((points.reduce((s, p) => s + p.y, 0) / points.length) * 100) / 100,
});

/** Ponto do meio de cada borda (para desenhar as alças de inserir vértice). */
export const midpoints = (points: Pt[]): Pt[] =>
  points.map((p, i) => {
    const q = points[(i + 1) % points.length];
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  });

/**
 * Soltar um vértice: se ele cair em cima de um vizinho (até `mergePx` na tela), os dois
 * viram um só (o polígono nunca fica com menos de 3); senão, só muda de lugar.
 */
export function dropVertex(points: Pt[], index: number, to: Pt, toScreen: (p: Pt) => Pt, mergePx = 10): Pt[] {
  if (points.length > 3) {
    const at = toScreen(to);
    for (const j of [(index + points.length - 1) % points.length, (index + 1) % points.length]) {
      const s = toScreen(points[j]);
      if (Math.hypot(s.x - at.x, s.y - at.y) <= mergePx) return points.filter((_, i) => i !== index);
    }
  }
  return moveVertex(points, index, to);
}

/** Tira vértices quase alinhados (tolerância em % da imagem), mantendo a forma; mínimo de 3. */
export function simplifyPolygon(points: Pt[], tolerance = 0.35): Pt[] {
  const simple = simplifyClosed(points, tolerance);
  return simple.length >= 3 ? simple : points;
}
