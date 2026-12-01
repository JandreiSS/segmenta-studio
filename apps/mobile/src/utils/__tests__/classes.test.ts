// R-09 + R-24: o app é genérico. Sem índice; cada projeto tem as próprias classes e tudo
// (painel, comparação, exportação) usa a contagem de cada classe.
import type { AnnotationMark } from '@/types';
import {
  DEFAULT_LABELS,
  calculateSpatialCoincidence,
  classRows,
  countByClass,
  generateCsvExport,
  generateLabelmeJson,
  labelOf,
  type ProjectLabel,
} from '@/utils/classes';

const marca = (id: string, label: string, x = 10, y = 10): AnnotationMark =>
  ({ id, type: 'point', label, isAutoSuggested: false, x, y, createdAt: '' });

const CLASSES: ProjectLabel[] = [
  ...DEFAULT_LABELS,
  { key: 'mitose', name: 'Mitose', color: '#22aa55', symbol: 'triangulo', isActive: true, sortOrder: 3 },
  { key: 'antiga', name: 'Antiga', color: '#999999', symbol: 'quadrado', isActive: false, sortOrder: 4 },
];

it('conta as marcações de cada classe, qualquer que seja a chave', () => {
  expect(countByClass([marca('1', 'reagente'), marca('2', 'mitose'), marca('3', 'mitose')])).toEqual({ reagente: 1, mitose: 2 });
  expect(countByClass([])).toEqual({});
});

it('o painel tem uma linha por classe ativa, na ordem do projeto, e mostra a inativa só se ela tiver marcações', () => {
  expect(classRows(CLASSES, { mitose: 2 }).map((r) => [r.label.key, r.count])).toEqual([
    ['reagente', 0], ['nao_reagente', 0], ['mitose', 2],
  ]);
  expect(classRows(CLASSES, { antiga: 1 }).map((r) => r.label.key)).toEqual(['reagente', 'nao_reagente', 'mitose', 'antiga']);
});

it('classe desconhecida (removida do projeto) aparece com nome genérico, sem quebrar', () => {
  expect(labelOf(CLASSES, 'sumiu')).toMatchObject({ key: 'sumiu', name: 'sumiu', isActive: false });
  expect(labelOf(CLASSES, 'mitose').name).toBe('Mitose');
});

it('a concordância espacial continua comparando marcações da mesma classe', () => {
  expect(calculateSpatialCoincidence([marca('a', 'mitose', 10, 10)], [marca('b', 'mitose', 11, 10)])).toBe(100);
  expect(calculateSpatialCoincidence([marca('a', 'mitose', 10, 10)], [marca('b', 'reagente', 10, 10)])).toBe(0);
});

it('o CSV tem uma coluna por classe e nenhuma de índice', () => {
  const csv = generateCsvExport('Lote 1', CLASSES, [
    { imageCode: 'LT01-0001', evaluatorCode: 'A', counts: { mitose: 2, reagente: 1 }, status: 'finalizada', lastSavedAt: 'x', observation: '' },
  ]);
  const [cabecalho, linha] = csv.split('\n');
  expect(cabecalho).toBe('Lote;Codigo_Imagem;Avaliador_Anonimizado;Reagente (DAB);Não reagente (Hematoxilina);Mitose;Antiga;Total;Status;Data_Hora;Observacoes');
  expect(linha.split(';').slice(3, 8)).toEqual(['1', '0', '2', '0', '3']);
  expect(csv).not.toMatch(/ki67|Ki-67|Indice/i);
});

it('o LabelMe usa o nome da classe do projeto', () => {
  const json = JSON.parse(generateLabelmeJson('LT01-0001', 100, 100, [marca('1', 'mitose')], CLASSES));
  expect(json.shapes[0].label).toBe('Mitose');
});
