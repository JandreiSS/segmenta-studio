// R-29 (RF-35): diferença entre duas versões de uma análise, casando as marcações pelo id.
import type { AnnotationMark } from '@/types';

export interface VersionDiff {
  /** Só na versão nova. */
  added: AnnotationMark[];
  /** Só na versão antiga. */
  removed: AnnotationMark[];
  /** Nas duas, com outra classe (a marcação da versão nova). */
  relabeled: { mark: AnnotationMark; from: string; to: string }[];
  /** Nas duas, mesma classe, mas em outro lugar ou com outra forma (versão nova). */
  moved: AnnotationMark[];
  /** Iguais nas duas. */
  unchanged: number;
}

const EPS = 0.01; // coordenadas em % da imagem

const sameShape = (a: AnnotationMark, b: AnnotationMark) =>
  a.type === b.type &&
  Math.abs(a.x - b.x) < EPS &&
  Math.abs(a.y - b.y) < EPS &&
  Math.abs((a.width ?? 0) - (b.width ?? 0)) < EPS &&
  Math.abs((a.height ?? 0) - (b.height ?? 0)) < EPS &&
  (a.points ?? []).length === (b.points ?? []).length &&
  (a.points ?? []).every((p, i) => Math.abs(p.x - b.points![i].x) < EPS && Math.abs(p.y - b.points![i].y) < EPS);

export function diffVersions(older: AnnotationMark[], newer: AnnotationMark[]): VersionDiff {
  const before = new Map(older.map((m) => [m.id, m]));
  const after = new Map(newer.map((m) => [m.id, m]));
  const diff: VersionDiff = { added: [], removed: [], relabeled: [], moved: [], unchanged: 0 };
  for (const m of newer) {
    const old = before.get(m.id);
    if (!old) diff.added.push(m);
    else if (old.label !== m.label) diff.relabeled.push({ mark: m, from: old.label, to: m.label });
    else if (!sameShape(old, m)) diff.moved.push(m);
    else diff.unchanged += 1;
  }
  for (const m of older) if (!after.has(m.id)) diff.removed.push(m);
  return diff;
}
