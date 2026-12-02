// R-29 (RF-35): comparar duas versões. As marcações são casadas pelo id: o que só existe
// na nova foi adicionado, o que só existe na antiga foi removido, e as que existem nas
// duas podem ter trocado de classe ou mudado de lugar.
import type { AnnotationMark } from '@/types';

import { diffVersions } from '../versionDiff';

const m = (id: string, label: string, x = 10, y = 10): AnnotationMark =>
  ({ id, type: 'point', label, isAutoSuggested: false, x, y, createdAt: '' });

it('lista adicionadas, removidas, com classe trocada e movidas, casadas pelo id', () => {
  const antiga = [m('a', 'reagente'), m('b', 'reagente'), m('c', 'nao_reagente', 20, 20), m('d', 'mitose')];
  const nova = [m('a', 'reagente'), m('b', 'mitose'), m('c', 'nao_reagente', 30, 20), m('e', 'reagente')];
  const d = diffVersions(antiga, nova);
  expect(d.added.map((x) => x.id)).toEqual(['e']);
  expect(d.removed.map((x) => x.id)).toEqual(['d']);
  expect(d.relabeled.map((x) => [x.mark.id, x.from, x.to])).toEqual([['b', 'reagente', 'mitose']]);
  expect(d.moved.map((x) => x.id)).toEqual(['c']);
  expect(d.unchanged).toBe(1);
});

it('versões iguais não têm diferença', () => {
  const v = [m('a', 'reagente'), m('b', 'mitose')];
  const d = diffVersions(v, [...v]);
  expect([d.added, d.removed, d.relabeled, d.moved].every((l) => l.length === 0)).toBe(true);
  expect(d.unchanged).toBe(2);
});

it('caixas e polígonos que mudaram de forma contam como movidos', () => {
  const caixa = { ...m('x', 'reagente'), type: 'box' as const, width: 5, height: 5 };
  expect(diffVersions([caixa], [{ ...caixa, width: 8 }]).moved.map((x) => x.id)).toEqual(['x']);
});
