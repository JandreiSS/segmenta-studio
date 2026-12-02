// R-09: sem índice, o "Consenso" do validador grava as marcações em que TODAS as análises
// que contam concordam (mesma classe, no mesmo lugar, dentro da tolerância).
import type { AnnotationMark } from '@/types';

import { type BlindAnalysis, consensusMarks } from '../comparison';

const m = (id: string, label: string, x: number, y = 10): AnnotationMark =>
  ({ id, type: 'point', label, isAutoSuggested: false, x, y, createdAt: '' });
const analise = (code: string, marks: AnnotationMark[], counts = true): BlindAnalysis =>
  ({ code, color: '', version: 1, classCounts: {}, total: marks.length, hash: '', marks, observation: '', counts });

it('fica só o que todas as análises marcaram, na mesma classe e no mesmo lugar', () => {
  const a = analise('A', [m('a1', 'mitose', 10), m('a2', 'reagente', 50), m('a3', 'reagente', 80)]);
  const b = analise('B', [m('b1', 'mitose', 11), m('b2', 'nao_reagente', 50), m('b3', 'reagente', 80.5)]);
  const consenso = consensusMarks([a, b]);
  expect(consenso.map((x) => [x.label, x.x])).toEqual([['mitose', 10], ['reagente', 80]]);
  expect(new Set(consenso.map((x) => x.id)).size).toBe(consenso.length); // ids únicos
});

it('análise excluída pela gestão não entra no consenso', () => {
  const a = analise('A', [m('a1', 'mitose', 10)]);
  const excluida = analise('B', [], false);
  expect(consensusMarks([a, excluida]).map((x) => x.label)).toEqual(['mitose']);
});

it('sem análises que contam, o consenso é vazio', () => {
  expect(consensusMarks([analise('A', [m('a1', 'mitose', 10)], false)])).toEqual([]);
});
