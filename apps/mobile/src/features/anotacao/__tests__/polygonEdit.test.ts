// Edição manual dos vértices de um polígono (segmentação, fase 1): achar o vértice ou o
// ponto do meio de uma borda tocado, mover, inserir e remover vértices.
import { dropVertex, insertVertex, moveVertex, pickHandle, polygonCenter, removeVertex, simplifyPolygon } from '../polygonEdit';

const QUADRADO = [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }];
// Tela 1000x1000 mostrando a imagem inteira: 1% = 10 px.
const toScreen = (p: { x: number; y: number }) => ({ x: p.x * 10, y: p.y * 10 });

it('acha o vértice tocado, depois o ponto do meio de uma borda, e nada longe deles', () => {
  expect(pickHandle(QUADRADO, toScreen, 302, 98, 12)).toEqual({ kind: 'vertex', index: 1 });
  expect(pickHandle(QUADRADO, toScreen, 200, 103, 12)).toEqual({ kind: 'mid', index: 0 }); // meio da borda 0→1
  expect(pickHandle(QUADRADO, toScreen, 200, 200, 12)).toBeNull();
});

it('mover um vértice muda só ele', () => {
  expect(moveVertex(QUADRADO, 2, { x: 40, y: 35 })[2]).toEqual({ x: 40, y: 35 });
  expect(moveVertex(QUADRADO, 2, { x: 40, y: 35 })[0]).toEqual(QUADRADO[0]);
});

it('inserir no meio de uma borda cria o vértice entre os dois', () => {
  const novo = insertVertex(QUADRADO, 0, { x: 20, y: 5 });
  expect(novo.map((p) => [p.x, p.y])).toEqual([[10, 10], [20, 5], [30, 10], [30, 30], [10, 30]]);
});

it('remover um vértice respeita o mínimo de 3', () => {
  expect(removeVertex(QUADRADO, 1)).toHaveLength(3);
  expect(removeVertex(QUADRADO.slice(0, 3), 0)).toHaveLength(3);
});

it('o centro do polígono é a média dos vértices', () => {
  expect(polygonCenter(QUADRADO)).toEqual({ x: 20, y: 20 });
});

it('soltar um vértice em cima do vizinho junta os dois', () => {
  const junto = dropVertex(QUADRADO, 1, { x: 30.5, y: 29.6 }, toScreen, 10); // perto do vértice 2 (30,30)
  expect(junto).toHaveLength(3);
  expect(junto[1]).toEqual({ x: 30, y: 30 });
  expect(dropVertex(QUADRADO, 1, { x: 35, y: 12 }, toScreen, 10)[1]).toEqual({ x: 35, y: 12 }); // longe: só move
});

it('simplificar tira vértices quase alinhados e mantém a forma', () => {
  const amontoado = [{ x: 10, y: 10 }, { x: 15, y: 10.1 }, { x: 20, y: 9.9 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }];
  expect(simplifyPolygon(amontoado).map((p) => [p.x, p.y])).toEqual([[10, 10], [30, 10], [30, 30], [10, 30]]);
  expect(simplifyPolygon(QUADRADO.slice(0, 3))).toHaveLength(3); // nunca menos de 3
});
