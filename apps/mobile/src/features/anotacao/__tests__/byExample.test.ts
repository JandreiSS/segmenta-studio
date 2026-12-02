// Pré-marcar por exemplo: a partir das marcações da classe ativa (exemplos), acha na imagem
// as outras regiões de cor e tamanho parecidos e devolve sugestões (polígono ou ponto).
import { findSimilar } from '../byExample';

function imagem(w: number, h: number, discos: { cx: number; cy: number; r: number; cor: [number, number, number] }[]) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (const d of discos) {
        if ((x - d.cx) ** 2 + (y - d.cy) ** 2 <= d.r ** 2) data.set([...d.cor, 255], (y * w + x) * 4);
      }
    }
  }
  return { data, width: w, height: h };
}

const AZUL: [number, number, number] = [60, 90, 200];
const AZUL_ESCURO: [number, number, number] = [40, 60, 160];
const VERMELHO: [number, number, number] = [200, 60, 60];
const W = 300;
const H = 200;
const PEQUENOS = [
  { cx: 30, cy: 30 },
  { cx: 90, cy: 30 },
  { cx: 150, cy: 30 },
  { cx: 30, cy: 100 },
  { cx: 90, cy: 100 },
  { cx: 30, cy: 170 },
];
const cena = () =>
  imagem(W, H, [
    ...PEQUENOS.map((p) => ({ ...p, r: 12, cor: AZUL })),
    { cx: 250, cy: 40, r: 12, cor: VERMELHO }, // outra cor
    { cx: 220, cy: 140, r: 40, cor: AZUL }, // mesma cor, grande demais
  ]);
// Quadrado inscrito no primeiro disco, em pixels.
const EXEMPLO_POLIGONO = { x: 30, y: 30, points: [{ x: 22, y: 22 }, { x: 38, y: 22 }, { x: 38, y: 38 }, { x: 22, y: 38 }] };
const pct = (p: { cx: number; cy: number }) => ({ x: (p.cx / W) * 100, y: (p.cy / H) * 100 });
const perto = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < 2;

it('com um polígono de exemplo, acha os outros núcleos da mesma cor e tamanho (e não o próprio exemplo)', () => {
  const found = findSimilar(cena(), [EXEMPLO_POLIGONO], { tolerance: 45, existing: [{ x: 30, y: 30 }], shape: 'polygon' });
  expect(found).toHaveLength(5);
  for (const alvo of PEQUENOS.slice(1)) expect(found.some((f) => perto(f, pct(alvo)))).toBe(true);
  expect(found.every((f) => (f.polygon?.length ?? 0) >= 3)).toBe(true);
});

it('ignora outra cor e região muito maior que os exemplos', () => {
  const found = findSimilar(cena(), [EXEMPLO_POLIGONO], { tolerance: 45, existing: [], shape: 'polygon' });
  expect(found.some((f) => perto(f, pct({ cx: 250, cy: 40 })))).toBe(false);
  expect(found.some((f) => perto(f, pct({ cx: 220, cy: 140 })))).toBe(false);
});

it('um ponto também serve de exemplo, e as sugestões saem como pontos', () => {
  const found = findSimilar(cena(), [{ x: 30, y: 30 }], { tolerance: 45, existing: [{ x: 30, y: 30 }], shape: 'point' });
  expect(found).toHaveLength(5);
  expect(found.every((f) => f.polygon === undefined)).toBe(true);
});

it('vários exemplos de tons diferentes valem todos', () => {
  const img = imagem(W, H, [
    { cx: 30, cy: 30, r: 12, cor: AZUL },
    { cx: 90, cy: 30, r: 12, cor: AZUL_ESCURO },
    { cx: 150, cy: 100, r: 12, cor: AZUL },
    { cx: 220, cy: 100, r: 12, cor: AZUL_ESCURO },
  ]);
  const examples = [{ x: 30, y: 30 }, { x: 90, y: 30 }];
  const found = findSimilar(img, examples, { tolerance: 28, existing: examples, shape: 'point' });
  expect(found).toHaveLength(2);
});

it('dois núcleos ligados por uma faixa estreita viram duas sugestões', () => {
  const img = cena();
  for (let x = 102; x <= 138; x++) for (let y = 29; y <= 31; y++) img.data.set([...AZUL, 255], (y * W + x) * 4);
  const found = findSimilar(img, [EXEMPLO_POLIGONO], { tolerance: 45, existing: [{ x: 30, y: 30 }], shape: 'point' });
  expect(found.some((f) => perto(f, pct({ cx: 90, cy: 30 })))).toBe(true);
  expect(found.some((f) => perto(f, pct({ cx: 150, cy: 30 })))).toBe(true);
});

it('sem exemplos, não sugere nada', () => {
  expect(findSimilar(cena(), [], { tolerance: 45, existing: [], shape: 'point' })).toEqual([]);
});
