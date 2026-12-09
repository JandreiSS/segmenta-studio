import { generateLabelmeJson } from '../classes';
import { baseName, defaultMapping, parseAnnotationFile, sourceClasses, toPreAnnotation } from '../annotationImport';

const LABELS = [
  { key: 'reagente', name: 'Classe 1', color: '#3d6df2', symbol: 'circulo' as const, isActive: true, sortOrder: 1 },
  { key: 'nao_reagente', name: 'Classe 2', color: '#f2a33a', symbol: 'anel' as const, isActive: true, sortOrder: 2 },
];

it('liga imagem e anotação pelo nome, sem pasta nem extensão', () => {
  expect(baseName('kfold/fold_1/labels/ROI_16.txt')).toBe('roi_16');
  expect(baseName('roi_16.jpg')).toBe('roi_16');
  expect(baseName('C:\\x\\a.b.png')).toBe('a.b');
});

it('YOLO de detecção vira caixas em %, com o canto superior esquerdo', () => {
  const f = parseAnnotationFile('roi_16.txt', '0 0.5 0.5 0.2 0.1\n1 0.1 0.2 0.04 0.06\n\nlixo\n2 0.5 0.5 0 0\n');
  expect(f.format).toBe('yolo');
  expect(f.skipped).toBe(2);
  expect(f.marks).toEqual([
    { sourceClass: '0', type: 'box', x: 40, y: 45, width: 20, height: 10 },
    { sourceClass: '1', type: 'box', x: 8, y: 17, width: 4, height: 6 },
  ]);
});

it('YOLO de segmentação vira polígono', () => {
  const f = parseAnnotationFile('a.txt', '3 0.1 0.1 0.5 0.1 0.3 0.4');
  expect(f.marks[0]).toMatchObject({ sourceClass: '3', type: 'polygon', points: [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 30, y: 40 }] });
});

it('classes encontradas e a ligação inicial: número vai para a classe na mesma posição', () => {
  const f = parseAnnotationFile('a.txt', '0 0.5 0.5 0.1 0.1\n1 0.5 0.5 0.1 0.1\n1 0.2 0.2 0.1 0.1\n7 0.5 0.5 0.1 0.1');
  const classes = sourceClasses([f]);
  expect(classes).toEqual([{ name: '0', count: 1 }, { name: '1', count: 2 }, { name: '7', count: 1 }]);
  expect(defaultMapping(classes, LABELS)).toEqual({ 0: 'reagente', 1: 'nao_reagente', 7: null });
});

it('vira pré-anotação tracejada; classe sem ligação fica de fora; modo pontos usa o centro', () => {
  const f = parseAnnotationFile('a.txt', '0 0.5 0.5 0.2 0.1\n1 0.1 0.1 0.1 0.1');
  const caixas = toPreAnnotation(f, { 0: 'reagente', 1: null }, 'caixas', 'T');
  expect(caixas).toEqual([{ id: 'imp_0', label: 'reagente', isAutoSuggested: true, origin: 'pre_anotacao', createdAt: 'T',
                            type: 'box', x: 40, y: 45, width: 20, height: 10 }]);
  expect(toPreAnnotation(f, { 0: 'reagente', 1: 'nao_reagente' }, 'pontos', 'T').map((m) => [m.type, m.x, m.y]))
    .toEqual([['point', 50, 50], ['point', 10, 10]]);
});

it('LabelMe: lê o que o próprio app exporta (ida e volta)', () => {
  const marks = [
    { id: '1', type: 'box' as const, label: 'reagente', isAutoSuggested: false, x: 10, y: 20, width: 30, height: 40, createdAt: '' },
    { id: '2', type: 'point' as const, label: 'nao_reagente', isAutoSuggested: false, x: 50, y: 50, createdAt: '' },
  ];
  const f = parseAnnotationFile('LT01-0001.json', generateLabelmeJson('LT01-0001', 200, 100, marks, LABELS));
  expect(f.format).toBe('labelme');
  expect(f.marks).toEqual([
    { sourceClass: 'Classe 1', type: 'box', x: 10, y: 20, width: 30, height: 40 },
    { sourceClass: 'Classe 2', type: 'point', x: 50, y: 50 },
  ]);
  expect(defaultMapping(sourceClasses([f]), LABELS)).toEqual({ 'Classe 1': 'reagente', 'Classe 2': 'nao_reagente' });
});

it('arquivo que não é anotação: mensagem clara', () => {
  expect(() => parseAnnotationFile('a.json', '{"x":1}')).toThrow('formato LabelMe');
  expect(() => parseAnnotationFile('a.json', '{')).toThrow('JSON inválido');
  expect(() => parseAnnotationFile('a.csv', '')).toThrow('.txt (YOLO) ou .json (LabelMe)');
});
