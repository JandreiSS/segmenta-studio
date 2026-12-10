import { marksInRect } from '@/features/anotacao/geometry';
import type { AnnotationMark } from '@/types';

const mk = (m: Partial<AnnotationMark> & { id: string }): AnnotationMark =>
  ({ type: 'point', label: 'reagente', x: 0, y: 0, createdAt: '', isAutoSuggested: false, ...m }) as AnnotationMark;

describe('marksInRect (seleção por área)', () => {
  const marks = [
    mk({ id: 'dentro', x: 20, y: 20 }),
    mk({ id: 'fora', x: 80, y: 80 }),
    mk({ id: 'caixa-cruza', type: 'box', x: 35, y: 35, width: 20, height: 20 }),
    mk({ id: 'caixa-fora', type: 'box', x: 60, y: 60, width: 5, height: 5 }),
    mk({ id: 'poligono-vertice', type: 'polygon', x: 50, y: 10, points: [{ x: 38, y: 5 }, { x: 60, y: 5 }, { x: 60, y: 15 }] }),
  ];

  it('pega pontos dentro, caixas que cruzam e polígonos com vértice dentro', () => {
    expect(marksInRect(marks, { x1: 10, y1: 0, x2: 40, y2: 40 })).toEqual(['dentro', 'caixa-cruza', 'poligono-vertice']);
  });

  it('o arrasto pode ir em qualquer direção', () => {
    expect(marksInRect(marks, { x1: 40, y1: 40, x2: 10, y2: 0 })).toEqual(['dentro', 'caixa-cruza', 'poligono-vertice']);
  });
});
