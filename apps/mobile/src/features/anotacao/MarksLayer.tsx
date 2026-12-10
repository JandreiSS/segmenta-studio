/**
 * Desenha as marcações sobre a lâmina, em coordenadas de tela.
 * Pontos têm tamanho fixo na tela (não crescem com o zoom), como no Labelme.
 * Cada classe do projeto (R-24) tem cor E símbolo (RNF-12): círculo ●, anel ○, quadrado ■,
 * triângulo ▲ ou losango ◆. Renomear ou recolorir a classe vale para as marcações antigas.
 * Sugestões automáticas ganham contorno tracejado (RF-18).
 *
 * Implementação em react-native-svg (web, Android e iOS, inclusive no Expo Go).
 * Se a prova de conceito de desempenho (D2/RNF-03) pedir, só este arquivo troca para Skia.
 */
import { memo } from 'react';
import Svg, { Circle, G, Line, Polygon, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import { type Frame, imageRect, toScreen, type Viewport } from '@/features/anotacao/geometry';
import type { AnnotationMark } from '@/types';
import { midpoints } from '@/features/anotacao/polygonEdit';
import { DEFAULT_LABELS, type LabelSymbol, labelOf, type ProjectLabel } from '@/utils/classes';


interface MarksLayerProps {
  frame: Frame;
  viewport: Viewport;
  marks: AnnotationMark[];
  selectedId?: string | null;
  /** Seleção múltipla. */
  selectedIds?: string[];
  /** Cor de contorno por camada (comparação A/B/C). */
  tint?: string;
  showGrid?: boolean;
  darkBackground?: boolean;
  /** Polígono em construção (pontos em %). */
  draftPolygon?: { x: number; y: number }[];
  /** Caixa em construção (em %). */
  draftBox?: { x: number; y: number; width: number; height: number } | null;
  /** Áreas de divergência (mapa de calor da comparação), em %. */
  heat?: { x: number; y: number }[];
  pointRadius?: number;
  /** Classes do projeto (nome, cor e símbolo). */
  labels?: ProjectLabel[];
  /** Mostra as alças de vértice do polígono selecionado (edição manual). */
  showHandles?: boolean;
  /**
   * Modo "Destacar": contorno grosso na cor da classe sobre um halo branco e escuro, para ver o
   * que já foi marcado mesmo quando a classe tem a cor do tecido (sem perder qual é a classe).
   */
  highlight?: boolean;
}

const HL_SELECTED = '#22d3ee'; // seleção no modo destaque (anel ciano por fora)
// Halo do destaque: borda escura e branca por baixo do contorno colorido, visível em qualquer fundo.
const HALO_DARK = { stroke: '#000', strokeOpacity: 0.5, strokeWidth: 6.5 } as const;
const HALO_LIGHT = { stroke: '#fff', strokeOpacity: 0.95, strokeWidth: 4.5 } as const;

function MarksLayerBase({ frame, viewport, marks, selectedId, selectedIds, tint, showGrid, darkBackground, draftPolygon, draftBox, heat, pointRadius = 7, labels = DEFAULT_LABELS, showHandles, highlight }: MarksLayerProps) {
  const rect = imageRect(frame, viewport);
  const r = pointRadius;
  const many = selectedIds?.length ? new Set(selectedIds) : null;
  const gridLines: React.ReactNode[] = [];
  if (showGrid && rect.width > 0) {
    // grade de contagem a cada 10% da imagem
    for (let i = 1; i < 10; i++) {
      const x = rect.left + (rect.width * i) / 10;
      const y = rect.top + (rect.height * i) / 10;
      const stroke = darkBackground ? 'rgba(255,255,255,0.12)' : 'rgba(0,35,111,0.12)';
      gridLines.push(<Line key={`v${i}`} x1={x} y1={rect.top} x2={x} y2={rect.top + rect.height} stroke={stroke} strokeWidth={1} />);
      gridLines.push(<Line key={`h${i}`} x1={rect.left} y1={y} x2={rect.left + rect.width} y2={y} stroke={stroke} strokeWidth={1} />);
    }
  }

  return (
    <Svg width={frame.viewW} height={frame.viewH} style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
      {gridLines}
      {heat?.map((h, i) => {
        const p = toScreen(frame, viewport, h.x, h.y);
        return <Circle key={`heat${i}`} cx={p.x} cy={p.y} r={18} fill="rgba(245,158,11,0.28)" stroke="rgba(251,191,36,0.9)" strokeWidth={1} />;
      })}
      {marks.map((m) => {
        const label = labelOf(labels, m.label);
        const color = label.color;
        const stroke = tint ?? color;
        const selected = m.id === selectedId || !!many?.has(m.id);
        const dashed = m.isAutoSuggested;
        if (highlight && m.type === 'box') {
          const a = toScreen(frame, viewport, m.x, m.y);
          const b = toScreen(frame, viewport, m.x + (m.width ?? 8), m.y + (m.height ?? 8));
          const box = { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
          return (
            <G key={m.id}>
              <Rect {...box} fill="none" {...HALO_DARK} />
              <Rect {...box} fill="none" {...HALO_LIGHT} />
              <Rect {...box} fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2.5} strokeDasharray={dashed ? '5 3' : undefined} />
              {selected ? <Rect x={box.x - 5} y={box.y - 5} width={box.width + 10} height={box.height + 10} fill="none" stroke={HL_SELECTED} strokeWidth={2.5} /> : null}
            </G>
          );
        }
        if (highlight && m.type === 'polygon' && m.points?.length) {
          const pts = m.points.map((p) => toScreen(frame, viewport, p.x, p.y)).map((p) => `${p.x},${p.y}`).join(' ');
          return (
            <G key={m.id}>
              <Polygon points={pts} fill="none" {...HALO_DARK} strokeWidth={selected ? 9 : HALO_DARK.strokeWidth} stroke={selected ? HL_SELECTED : '#000'} strokeOpacity={selected ? 1 : HALO_DARK.strokeOpacity} />
              <Polygon points={pts} fill="none" {...HALO_LIGHT} />
              <Polygon points={pts} fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2.5} strokeDasharray={dashed ? '4 3' : undefined} />
              {m.id === selectedId && showHandles
                ? m.points.map((q, i) => {
                    const s = toScreen(frame, viewport, q.x, q.y);
                    return <Rect key={`v${i}`} x={s.x - 4.5} y={s.y - 4.5} width={9} height={9} fill="#fff" stroke="#0e7490" strokeWidth={1.5} />;
                  })
                : null}
            </G>
          );
        }
        if (m.type === 'box') {
          const a = toScreen(frame, viewport, m.x, m.y);
          const b = toScreen(frame, viewport, m.x + (m.width ?? 8), m.y + (m.height ?? 8));
          return (
            <G key={m.id}>
              <Rect x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill={color} fillOpacity={0.15} stroke={stroke} strokeWidth={2} strokeDasharray={dashed ? '5 3' : undefined} />
              {selected ? <Rect x={a.x - 3} y={a.y - 3} width={b.x - a.x + 6} height={b.y - a.y + 6} fill="none" stroke="#fbbf24" strokeWidth={2} /> : null}
              <Rect x={a.x} y={a.y - 14} width={Math.min(label.name.length, 18) * 5.6 + 8} height={12} fill={color} />
              <SvgText x={a.x + 3} y={a.y - 5} fontSize={9} fill="#fff" fontFamily="JetBrainsMono_500Medium">
                {label.name.length > 18 ? `${label.name.slice(0, 17)}…` : label.name}
              </SvgText>
            </G>
          );
        }
        if (m.type === 'polygon' && m.points?.length) {
          const pts = m.points.map((p) => toScreen(frame, viewport, p.x, p.y)).map((p) => `${p.x},${p.y}`).join(' ');
          return (
            <G key={m.id}>
              <Polygon points={pts} fill={color} fillOpacity={selected ? 0.4 : 0.3} stroke={selected ? '#fbbf24' : stroke} strokeWidth={selected ? 2.5 : 1.5} strokeDasharray={dashed ? '4 3' : undefined} />
              {m.id === selectedId && showHandles ? (
                <>
                  {midpoints(m.points).map((q, i) => {
                    const s = toScreen(frame, viewport, q.x, q.y);
                    return <Circle key={`m${i}`} cx={s.x} cy={s.y} r={3.5} fill="#fbbf24" fillOpacity={0.55} stroke="#fff" strokeWidth={1} />;
                  })}
                  {m.points.map((q, i) => {
                    const s = toScreen(frame, viewport, q.x, q.y);
                    return <Rect key={`v${i}`} x={s.x - 4.5} y={s.y - 4.5} width={9} height={9} fill="#fff" stroke="#b45309" strokeWidth={1.5} />;
                  })}
                </>
              ) : null}
            </G>
          );
        }
        const p = toScreen(frame, viewport, m.x, m.y);
        return (
          <G key={m.id}>
            {highlight ? (
              <>
                <Circle cx={p.x} cy={p.y} r={r + 4} fill="none" {...HALO_DARK} />
                <Circle cx={p.x} cy={p.y} r={r + 4} fill="none" {...HALO_LIGHT} />
                <Circle cx={p.x} cy={p.y} r={r + 4} fill="none" stroke={color} strokeWidth={2.5} strokeDasharray={dashed ? '3 2' : undefined} />
                {selected ? <Circle cx={p.x} cy={p.y} r={r + 8} fill="none" stroke={HL_SELECTED} strokeWidth={2.5} /> : null}
              </>
            ) : null}
            {dashed && !highlight ? <Circle cx={p.x} cy={p.y} r={r + 4} fill="none" stroke={color} strokeOpacity={0.6} strokeWidth={2} strokeDasharray="3 2" /> : null}
            {selected && !highlight ? <Circle cx={p.x} cy={p.y} r={r + 6} fill="none" stroke="#fbbf24" strokeWidth={2.5} /> : null}
            <PointSymbol x={p.x} y={p.y} r={r} symbol={label.symbol} color={color} tint={tint} />
          </G>
        );
      })}
      {draftBox ? (() => {
        const a = toScreen(frame, viewport, draftBox.x, draftBox.y);
        const b = toScreen(frame, viewport, draftBox.x + draftBox.width, draftBox.y + draftBox.height);
        return <Rect x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill="rgba(251,191,36,0.12)" stroke="#fbbf24" strokeWidth={1.5} strokeDasharray="4 3" />;
      })() : null}
      {draftPolygon?.length ? (
        <G>
          <Polyline points={draftPolygon.map((p) => toScreen(frame, viewport, p.x, p.y)).map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#fbbf24" strokeWidth={1.5} strokeDasharray="4 3" />
          {draftPolygon.map((pt, i) => {
            const p = toScreen(frame, viewport, pt.x, pt.y);
            return <Circle key={i} cx={p.x} cy={p.y} r={i === 0 ? 6 : 4} fill={i === 0 ? '#fbbf24' : '#fff'} stroke="#b45309" strokeWidth={1.5} />;
          })}
        </G>
      ) : null}
    </Svg>
  );
}

export const MarksLayer = memo(MarksLayerBase);

/** Símbolo do ponto conforme a classe: a forma distingue as classes além da cor (RNF-12). */
function PointSymbol({ x, y, r, symbol, color, tint }: { x: number; y: number; r: number; symbol: LabelSymbol; color: string; tint?: string }) {
  const edge = tint ?? '#fff';
  const width = tint ? 2.5 : 1.5;
  switch (symbol) {
    case 'anel':
      return (
        <>
          <Circle cx={x} cy={y} r={r + 1.5} fill="none" stroke={edge} strokeWidth={width} />
          <Circle cx={x} cy={y} r={r - 1} fill="rgba(255,255,255,0.35)" stroke={color} strokeWidth={2.2} />
        </>
      );
    case 'quadrado':
      return <Rect x={x - r} y={y - r} width={r * 2} height={r * 2} fill={color} stroke={edge} strokeWidth={width} />;
    case 'triangulo':
      return <Polygon points={`${x},${y - r - 1} ${x + r + 1},${y + r} ${x - r - 1},${y + r}`} fill={color} stroke={edge} strokeWidth={width} />;
    case 'losango':
      return <Polygon points={`${x},${y - r - 1} ${x + r + 1},${y} ${x},${y + r + 1} ${x - r - 1},${y}`} fill={color} stroke={edge} strokeWidth={width} />;
    default:
      return (
        <>
          <Circle cx={x} cy={y} r={r} fill={color} stroke={edge} strokeWidth={width} />
          <Circle cx={x} cy={y} r={1.8} fill="#fff" />
        </>
      );
  }
}
