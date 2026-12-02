// Segmentação por clique (fase 1): a partir do pixel clicado, a região cresce enquanto a
// cor for parecida, vira um contorno e é simplificada num polígono editável.
import { segmentAt } from '../segmentation';

/** Imagem sintética: fundo branco com discos coloridos. */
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

/** Área de um polígono em % (fórmula do laço). */
const area = (pts: { x: number; y: number }[]) =>
  Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

const AZUL: [number, number, number] = [60, 90, 200];

it('um clique num núcleo vira um polígono que acompanha a borda dele', () => {
  const img = imagem(200, 200, [{ cx: 100, cy: 100, r: 30, cor: AZUL }]);
  const r = segmentAt(img, 100, 100, { tolerance: 40 });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const esperado = (Math.PI * 30 * 30) / (200 * 200) * 10000; // área do disco em %²
  expect(Math.abs(area(r.polygon) - esperado) / esperado).toBeLessThan(0.08);
  expect(r.polygon.length).toBeGreaterThanOrEqual(8);
  expect(r.polygon.length).toBeLessThanOrEqual(60); // leve o bastante para editar à mão
  for (const p of r.polygon) expect(Math.hypot(p.x - 50, p.y - 50)).toBeLessThan(17); // dentro do disco (+1 px)
});

it('dois núcleos encostados: uma marcação existente no vizinho impede que eles se fundam', () => {
  const img = imagem(300, 200, [{ cx: 70, cy: 60, r: 30, cor: AZUL }, { cx: 128, cy: 60, r: 30, cor: AZUL }]);
  const semAjuda = segmentAt(img, 70, 60, { tolerance: 40 });
  const comAjuda = segmentAt(img, 70, 60, { tolerance: 40, blockers: [{ x: 128, y: 60 }] });
  expect(semAjuda.ok && comAjuda.ok).toBe(true);
  if (!semAjuda.ok || !comAjuda.ok) return;
  expect(Math.max(...semAjuda.polygon.map((p) => p.x))).toBeGreaterThan(50); // engoliu o vizinho (borda em 158 px = 52,7%)
  expect(Math.max(...comAjuda.polygon.map((p) => p.x))).toBeLessThan(35); // parou no meio, perto de 99 px = 33%
});

it('clique no fundo, que se espalha pela imagem toda, é recusado com explicação', () => {
  const img = imagem(200, 200, [{ cx: 100, cy: 100, r: 20, cor: AZUL }]);
  const r = segmentAt(img, 5, 5, { tolerance: 40 });
  expect(r).toEqual({ ok: false, reason: 'grande' });
});

it('tolerância baixa demais numa borda: região minúscula é recusada', () => {
  const img = imagem(100, 100, [{ cx: 50, cy: 50, r: 1, cor: AZUL }]);
  expect(segmentAt(img, 50, 50, { tolerance: 5 })).toEqual({ ok: false, reason: 'pequena' });
});

it('clique fora da imagem é recusado', () => {
  const img = imagem(50, 50, []);
  expect(segmentAt(img, 80, 10, { tolerance: 40 })).toEqual({ ok: false, reason: 'fora' });
});

it('limite pelo tamanho do núcleo: região muito maior que o esperado é recusada (vazou para a lâmina)', () => {
  const img = imagem(200, 200, [{ cx: 100, cy: 100, r: 40, cor: AZUL }]); // ~5.000 px
  expect(segmentAt(img, 100, 100, { tolerance: 40, maxAreaPx: 1500 })).toEqual({ ok: false, reason: 'grande' });
  expect(segmentAt(img, 100, 100, { tolerance: 40, maxAreaPx: 8000 }).ok).toBe(true);
});

it('duas células ligadas por uma faixa estreita: fica só a do clique (corta o pescoço)', () => {
  const img = imagem(240, 120, [{ cx: 60, cy: 60, r: 28, cor: AZUL }, { cx: 180, cy: 60, r: 28, cor: AZUL }]);
  for (let x = 85; x <= 155; x++) for (let y = 59; y <= 61; y++) img.data.set([...AZUL, 255], (y * 240 + x) * 4); // ponte de 3 px
  const r = segmentAt(img, 60, 60, { tolerance: 40 });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(Math.max(...r.polygon.map((p) => p.x))).toBeLessThan(40); // não passou da ponte (célula vai até 88 px = 36,7%)
});
