/**
 * Canvas interativo de anotação (RF-12 a RF-15, RNF-10).
 *
 * Gestos (iguais na web e no celular, via PanResponder):
 *  - Ponto: toque/clique marca; segurar e arrastar mostra a lupa 2,5x e solta no lugar certo.
 *  - Caixa: arrastar desenha; um toque simples cria uma caixa padrão.
 *  - Polígono: toques sucessivos criam vértices; tocar no 1º vértice (ou "Concluir") fecha, com 3 ou mais.
 *  - Selecionar: arrastar uma marcação a move (o grupo, se estiver na seleção múltipla); arrastar o
 *    fundo desenha a área de seleção; Shift+clique soma ou tira; toque abre o menu.
 *  - Segmentar (web): um clique segmenta a região sob o cursor (polígono editável); arrastar move a imagem.
 *  - Polígono selecionado: arrastar um vértice o move; arrastar o meio de uma borda cria um vértice;
 *    dois toques num vértice o removem (mínimo de 3).
 *  - Toque longo (ou clique direito na web) sobre uma marcação abre o menu: trocar label, aceitar, excluir.
 *  - Dois dedos: pinça dá zoom e o arrasto move. Web: roda do mouse dá zoom; clicar na
 *    rodinha e arrastar (em qualquer ferramenta) ou espaço/Alt + arrastar move a imagem.
 */
import { Image } from 'expo-image';
import { Check, X } from 'lucide-react-native';
import { type ComponentRef, forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { type GestureResponderEvent, PanResponder, Platform, Pressable, Text, View } from 'react-native';

import {
  type Frame,
  hitTest,
  imageRect,
  marksInRect,
  moveMark,
  roundPct,
  toImagePct,
  toScreen,
  type Viewport,
  zoomAt,
} from '@/features/anotacao/geometry';
import { MarksLayer } from '@/features/anotacao/MarksLayer';
import { dropVertex, type Handle, insertVertex, moveVertex, pickHandle, polygonCenter, removeVertex } from '@/features/anotacao/polygonEdit';
import type { ProjectLabel } from '@/utils/classes';
import type { Tool } from '@/state/editorStore';
import type { AnnotationMark, MarkLabel } from '@/types';

export interface CanvasHandle {
  zoomBy: (factor: number) => void;
  reset: () => void;
}

interface Props {
  uri: string;
  imageWidth: number;
  imageHeight: number;
  marks: AnnotationMark[];
  tool: Tool;
  activeLabel: MarkLabel;
  selectedId: string | null;
  /** Várias marcações selecionadas (área no modo Selecionar ou Shift+clique). */
  selectedIds?: string[];
  readOnly?: boolean;
  darkBackground?: boolean;
  showGrid?: boolean;
  /** Modo "Destacar": contorno reforçado (cor da classe sobre halo branco e escuro). */
  highlight?: boolean;
  onAddMark: (mark: Omit<AnnotationMark, 'id' | 'createdAt' | 'isAutoSuggested'>) => void;
  onReplaceMark: (mark: AnnotationMark) => void;
  onSelect: (id: string | null) => void;
  /** Seleção por área (ou Shift+clique, com add): marca várias de uma vez. */
  onSelectMany?: (ids: string[], add: boolean) => void;
  /** Arrastar um grupo selecionado: todas mudam juntas, num passo do desfazer. */
  onReplaceMarks?: (marks: AnnotationMark[]) => void;
  /** Abre o menu da marcação na posição (x, y) da tela, relativa ao canvas. */
  onMarkMenu: (id: string, x: number, y: number) => void;
  onZoomChange?: (zoom: number) => void;
  /** Ferramenta Segmentar: clique (sem arrastar) dentro da imagem, em %. */
  onSegment?: (pct: { x: number; y: number }) => void;
  /** Classes do projeto (R-24): cor e símbolo de cada marcação. */
  labels?: ProjectLabel[];
}

type Mode = 'none' | 'pan' | 'pinch' | 'point' | 'box' | 'polygon' | 'move' | 'segment' | 'vertex' | 'marquee';

const TAP_SLOP = 6;
const LONG_PRESS_MS = 500;
const LOUPE = 96;
const LOUPE_ZOOM = 2.5;

/** Alça (vértice ou meio de borda) do polígono selecionado sob o toque, se houver. */
function selectedPolygonHandle(p: Props, f: Frame, vp: Viewport, pt: { x: number; y: number }): Handle | null {
  const sel = p.marks.find((m) => m.id === p.selectedId);
  if (!sel || sel.type !== 'polygon' || !sel.points?.length || p.readOnly) return null;
  return pickHandle(sel.points, (q) => toScreen(f, vp, q.x, q.y), pt.x, pt.y, 12);
}

export const AnnotationCanvas = forwardRef<CanvasHandle, Props>(function AnnotationCanvas(props, ref) {
  const { uri, imageWidth, imageHeight, marks, selectedId, selectedIds, darkBackground, showGrid, tool, labels, highlight } = props;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [viewport, setViewport] = useState<Viewport>({ zoom: 1, panX: 0, panY: 0 });
  const [loupe, setLoupe] = useState<{ x: number; y: number } | null>(null);
  const [draftBox, setDraftBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [draftPolygon, setDraftPolygon] = useState<{ x: number; y: number }[]>([]);
  const [dragging, setDragging] = useState<{ ids: string[]; dx: number; dy: number } | null>(null);
  // Área de seleção em andamento (coordenadas da tela, relativas ao canvas).
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  // Edição de vértice em andamento: os pontos do polígono enquanto o dedo/mouse arrasta.
  const [vertexDrag, setVertexDrag] = useState<{ id: string; points: { x: number; y: number }[] } | null>(null);

  const viewRef = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const modifier = useRef({ pan: false, shift: false });
  const frame: Frame = { viewW: size.w, viewH: size.h, imageW: imageWidth, imageH: imageHeight };

  // Os callbacks do PanResponder são criados uma vez: leem sempre o estado mais recente daqui.
  const latest = useRef({ props, frame, viewport, draftPolygon });
  latest.current = { props, frame, viewport, draftPolygon };

  useEffect(() => setDraftPolygon([]), [tool]);
  useEffect(() => props.onZoomChange?.(viewport.zoom), [viewport.zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    zoomBy: (factor) => setViewport((vp) => zoomAt(latest.current.frame, vp, vp.zoom * factor, latest.current.frame.viewW / 2, latest.current.frame.viewH / 2)),
    reset: () => setViewport({ zoom: 1, panX: 0, panY: 0 }),
  }));

  const measure = () => viewRef.current?.measureInWindow((x, y) => (origin.current = { x, y }));
  const local = (e: GestureResponderEvent) => ({ x: e.nativeEvent.pageX - origin.current.x, y: e.nativeEvent.pageY - origin.current.y });

  const finishPolygon = () => {
    const pts = latest.current.draftPolygon;
    if (pts.length >= 3) {
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      latest.current.props.onAddMark({ type: 'polygon', label: latest.current.props.activeLabel, x: roundPct(cx), y: roundPct(cy), points: pts });
    }
    setDraftPolygon([]);
  };

  // Estado do gesto em andamento (não precisa redesenhar a tela).
  const g = useRef({
    mode: 'none' as Mode,
    start: { x: 0, y: 0 },
    startVp: { zoom: 1, panX: 0, panY: 0 } as Viewport,
    startDist: 0,
    startMid: { x: 0, y: 0 },
    markId: null as string | null,
    /** Marcações arrastadas juntas (a seleção múltipla). */
    group: [] as string[],
    handle: null as Handle | null,
    basePoints: [] as { x: number; y: number }[],
    lastTap: { at: 0, index: -1 },
    moved: false,
    longPressed: false,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  });

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          measure();
          const { props: p, frame: f, viewport: vp } = latest.current;
          const s = g.current;
          const pt = local(e);
          const touches = e.nativeEvent.touches ?? [];
          s.start = pt;
          s.startVp = vp;
          s.moved = false;
          s.longPressed = false;
          s.markId = null;
          s.group = [];
          clearTimeout(s.timer);

          const middleButton = (e.nativeEvent as unknown as { button?: number }).button === 1;
          if (touches.length >= 2) {
            s.mode = 'pinch';
          } else if (modifier.current.pan || middleButton || p.readOnly) {
            s.mode = 'pan';
          } else if ((p.tool === 'select' || p.tool === 'segment') && selectedPolygonHandle(p, f, vp, pt)) {
            // Alça de vértice do polígono selecionado: mover, inserir ou (dois toques) remover.
            const sel = p.marks.find((m) => m.id === p.selectedId)!;
            const handle = selectedPolygonHandle(p, f, vp, pt)!;
            s.mode = 'vertex';
            s.markId = sel.id;
            s.handle = handle;
            s.basePoints = handle.kind === 'mid'
              ? insertVertex(sel.points ?? [], handle.index, toImagePct(f, vp, pt.x, pt.y))
              : (sel.points ?? []);
            if (handle.kind === 'mid') s.handle = { kind: 'vertex', index: handle.index + 1 };
          } else if (p.tool === 'segment') {
            s.mode = 'segment';
          } else if (p.tool === 'select') {
            // Selecionar: arrastar no vazio desenha a área de seleção; numa marcação, move
            // (o grupo todo, se ela fizer parte da seleção múltipla). Shift+clique soma/tira.
            const hit = hitTest(f, vp, p.marks, pt.x, pt.y);
            const group = p.selectedIds ?? [];
            if (hit && modifier.current.shift && p.onSelectMany) {
              s.mode = 'none';
              p.onSelectMany([hit], true);
            } else if (hit) {
              s.mode = 'move';
              s.markId = hit;
              if (group.length > 1 && group.includes(hit)) s.group = group;
              else p.onSelect(hit);
            } else {
              s.mode = p.onSelectMany ? 'marquee' : 'pan';
            }
          } else {
            s.mode = p.tool === 'point' ? 'point' : p.tool === 'box' ? 'box' : 'polygon';
            if (s.mode === 'point') setLoupe(pt);
          }

          // Toque longo sobre uma marcação abre o menu (celular).
          if (!p.readOnly) {
            s.timer = setTimeout(() => {
              const now = latest.current;
              const hit = hitTest(now.frame, now.viewport, now.props.marks, s.start.x, s.start.y);
              if (!s.moved && hit) {
                s.longPressed = true;
                s.mode = 'none';
                setLoupe(null);
                now.props.onSelect(hit);
                now.props.onMarkMenu(hit, s.start.x, s.start.y);
              }
            }, LONG_PRESS_MS);
          }
        },
        onPanResponderMove: (e, gs) => {
          const s = g.current;
          const { frame: f, viewport: vp } = latest.current;
          const touches = e.nativeEvent.touches ?? [];
          if (touches.length >= 2) {
            const [a, b] = touches;
            const mid = { x: (a.pageX + b.pageX) / 2 - origin.current.x, y: (a.pageY + b.pageY) / 2 - origin.current.y };
            const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
            if (s.mode !== 'pinch' || !s.startDist) {
              s.mode = 'pinch';
              s.startDist = dist;
              s.startMid = mid;
              s.startVp = vp;
              setLoupe(null);
              setDraftBox(null);
              clearTimeout(s.timer);
              return;
            }
            const zoomed = zoomAt(f, s.startVp, s.startVp.zoom * (dist / s.startDist), s.startMid.x, s.startMid.y);
            setViewport({ ...zoomed, panX: zoomed.panX + mid.x - s.startMid.x, panY: zoomed.panY + mid.y - s.startMid.y });
            return;
          }
          if (Math.hypot(gs.dx, gs.dy) > TAP_SLOP) {
            s.moved = true;
            clearTimeout(s.timer);
          }
          const pt = local(e);
          switch (s.mode) {
            case 'pan':
              setViewport({ ...s.startVp, panX: s.startVp.panX + gs.dx, panY: s.startVp.panY + gs.dy });
              break;
            case 'point':
              setLoupe(pt);
              break;
            case 'marquee':
              if (s.moved) setMarquee({ x1: s.start.x, y1: s.start.y, x2: pt.x, y2: pt.y });
              break;
            case 'box': {
              const a = toImagePct(f, vp, s.start.x, s.start.y);
              const b = toImagePct(f, vp, pt.x, pt.y);
              setDraftBox({ x: roundPct(Math.min(a.x, b.x)), y: roundPct(Math.min(a.y, b.y)), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });
              break;
            }
            case 'move': {
              const r = imageRect(f, vp);
              if (s.markId && s.moved) setDragging({ ids: s.group.length ? s.group : [s.markId], dx: (gs.dx / r.width) * 100, dy: (gs.dy / r.height) * 100 });
              break;
            }
            case 'segment':
              // Arrastar com a ferramenta Segmentar move a imagem.
              if (s.moved) setViewport({ ...s.startVp, panX: s.startVp.panX + gs.dx, panY: s.startVp.panY + gs.dy });
              break;
            case 'vertex': {
              if (!s.markId || !s.handle) break;
              const at = toImagePct(f, vp, pt.x, pt.y);
              setVertexDrag({ id: s.markId, points: moveVertex(s.basePoints, s.handle.index, { x: roundPct(at.x), y: roundPct(at.y) }) });
              break;
            }
          }
        },
        onPanResponderRelease: (e, gs) => {
          const s = g.current;
          clearTimeout(s.timer);
          const { props: p, frame: f, viewport: vp } = latest.current;
          const pt = local(e);
          setLoupe(null);
          if (s.longPressed || s.mode === 'pinch' || s.mode === 'none') {
            s.mode = 'none';
            s.startDist = 0;
            return;
          }
          const pct = toImagePct(f, vp, pt.x, pt.y);
          switch (s.mode) {
            case 'pan':
              if (!s.moved && p.tool === 'select') p.onSelect(null);
              break;
            case 'marquee': {
              setMarquee(null);
              if (!s.moved) {
                if (!modifier.current.shift) p.onSelect(null);
                break;
              }
              const a = toImagePct(f, vp, s.start.x, s.start.y);
              const ids = marksInRect(p.marks, { x1: a.x, y1: a.y, x2: pct.x, y2: pct.y });
              if (modifier.current.shift) {
                // Shift + área: soma à seleção (as que já estavam continuam).
                const current = p.selectedIds?.length ? p.selectedIds : p.selectedId ? [p.selectedId] : [];
                p.onSelectMany?.(ids.filter((id) => !current.includes(id)), true);
              } else {
                p.onSelectMany?.(ids, false);
              }
              break;
            }
            case 'point': {
              const hit = !s.moved ? hitTest(f, vp, p.marks, pt.x, pt.y, 10) : null;
              if (hit) p.onSelect(hit); // tocar numa marcação existente seleciona, não duplica
              else if (pct.inside) p.onAddMark({ type: 'point', label: p.activeLabel, x: roundPct(pct.x), y: roundPct(pct.y) });
              break;
            }
            case 'box': {
              const a = toImagePct(f, vp, s.start.x, s.start.y);
              if (s.moved && Math.abs(pct.x - a.x) > 0.8 && Math.abs(pct.y - a.y) > 0.8) {
                p.onAddMark({ type: 'box', label: p.activeLabel, x: roundPct(Math.min(a.x, pct.x)), y: roundPct(Math.min(a.y, pct.y)), width: roundPct(Math.abs(pct.x - a.x)), height: roundPct(Math.abs(pct.y - a.y)) });
              } else if (!s.moved && pct.inside) {
                p.onAddMark({ type: 'box', label: p.activeLabel, x: roundPct(pct.x - 4), y: roundPct(pct.y - 4), width: 8, height: 8 });
              }
              setDraftBox(null);
              break;
            }
            case 'polygon': {
              if (s.moved || !pct.inside) break;
              const draft = latest.current.draftPolygon;
              const first = draft[0] && toScreen(f, vp, draft[0].x, draft[0].y);
              if (draft.length >= 3 && first && Math.hypot(first.x - pt.x, first.y - pt.y) < 16) finishPolygon();
              else setDraftPolygon([...draft, { x: roundPct(pct.x), y: roundPct(pct.y) }]);
              break;
            }
            case 'segment':
              if (!s.moved && pct.inside) p.onSegment?.({ x: roundPct(pct.x), y: roundPct(pct.y) });
              break;
            case 'vertex': {
              const mark = p.marks.find((m) => m.id === s.markId);
              if (!mark || !s.handle) break;
              let points = s.basePoints;
              if (s.moved) {
                const at = toImagePct(f, vp, pt.x, pt.y);
                // Soltar em cima do vizinho junta os dois (limpa vértices amontoados).
                points = dropVertex(s.basePoints, s.handle.index, { x: roundPct(at.x), y: roundPct(at.y) }, (q) => toScreen(f, vp, q.x, q.y), 10);
              } else if (points === mark.points) {
                // Toque sem arrastar num vértice: o segundo toque seguido remove (mínimo de 3).
                const now = Date.now();
                const double = now - s.lastTap.at < 400 && s.lastTap.index === s.handle.index;
                s.lastTap = { at: now, index: s.handle.index };
                if (!double) break;
                points = removeVertex(points, s.handle.index);
              }
              if (points !== mark.points) p.onReplaceMark({ ...mark, points, ...polygonCenter(points) });
              setVertexDrag(null);
              break;
            }
            case 'move': {
              const mark = p.marks.find((m) => m.id === s.markId);
              const r = imageRect(f, vp);
              const dx = (gs.dx / r.width) * 100;
              const dy = (gs.dy / r.height) * 100;
              if (mark && s.moved && s.group.length > 1 && p.onReplaceMarks) {
                const ids = new Set(s.group);
                p.onReplaceMarks(p.marks.filter((m) => ids.has(m.id)).map((m) => moveMark(m, dx, dy)));
              } else if (mark && s.moved) {
                p.onReplaceMark(moveMark(mark, dx, dy));
              } else if (mark) {
                if (s.group.length) p.onSelect(mark.id); // clique sem arrastar num item do grupo: só ele
                p.onMarkMenu(mark.id, pt.x, pt.y);
              }
              setDragging(null);
              break;
            }
          }
          s.mode = 'none';
        },
        onPanResponderTerminate: () => {
          clearTimeout(g.current.timer);
          g.current.mode = 'none';
          setLoupe(null);
          setDraftBox(null);
          setDragging(null);
          setVertexDrag(null);
          setMarquee(null);
        },
      }),
    [],
  );

  // Web: roda do mouse = zoom no cursor; clique na rodinha e arrastar = mover a imagem (em qualquer
  // ferramenta); clique direito = menu; espaço/Alt seguram o modo "mover imagem"; Shift soma à seleção.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = viewRef.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = node.getBoundingClientRect();
      const factor = Math.exp(-ev.deltaY * 0.0015);
      setViewport((vp) => zoomAt(latest.current.frame, vp, vp.zoom * factor, ev.clientX - rect.left, ev.clientY - rect.top));
    };
    const onContext = (ev: MouseEvent) => {
      ev.preventDefault();
      const rect = node.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      const { props: p, frame: f, viewport: vp } = latest.current;
      const hit = hitTest(f, vp, p.marks, x, y);
      if (hit && !p.readOnly) {
        p.onSelect(hit);
        p.onMarkMenu(hit, x, y);
      }
    };
    // Botão do meio: o React Native Web só repassa o botão principal, então o arrasto é tratado aqui.
    let middle: { x: number; y: number; vp: Viewport } | null = null;
    const onMiddleMove = (ev: MouseEvent) => {
      if (!middle) return;
      const start = middle;
      setViewport({ ...start.vp, panX: start.vp.panX + ev.clientX - start.x, panY: start.vp.panY + ev.clientY - start.y });
    };
    const onMiddleUp = (ev: MouseEvent) => {
      if (ev.button !== 1) return;
      middle = null;
      node.style.cursor = '';
      window.removeEventListener('mousemove', onMiddleMove);
      window.removeEventListener('mouseup', onMiddleUp);
    };
    const onMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 1) return;
      ev.preventDefault(); // sem a rolagem automática do navegador
      middle = { x: ev.clientX, y: ev.clientY, vp: latest.current.viewport };
      node.style.cursor = 'grabbing';
      window.addEventListener('mousemove', onMiddleMove);
      window.addEventListener('mouseup', onMiddleUp);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Shift') modifier.current.shift = ev.type === 'keydown';
      if (ev.key === ' ' || ev.key === 'Alt') {
        const target = ev.target as HTMLElement | null;
        if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
        modifier.current.pan = ev.type === 'keydown';
        if (ev.key === ' ') ev.preventDefault();
      }
    };
    const onBlur = () => (modifier.current = { pan: false, shift: false });
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('mousedown', onMouseDown);
    node.addEventListener('contextmenu', onContext);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMiddleMove);
      window.removeEventListener('mouseup', onMiddleUp);
      window.removeEventListener('blur', onBlur);
      node.removeEventListener('contextmenu', onContext);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, []);

  const rect = imageRect(frame, viewport);
  const draggingIds = dragging ? new Set(dragging.ids) : null;
  const shownMarks = dragging
    ? marks.map((m) => (draggingIds?.has(m.id) ? moveMark(m, dragging.dx, dragging.dy) : m))
    : vertexDrag
      ? marks.map((m) => (m.id === vertexDrag.id ? { ...m, points: vertexDrag.points } : m))
      : marks;
  // Alças de vértice: polígono selecionado, com Selecionar ou Segmentar.
  const editable = !props.readOnly && (tool === 'select' || tool === 'segment');

  // Lupa: recorte 2,5x da imagem sob o dedo, desenhado acima dele (RNF-10).
  let loupeView = null;
  if (loupe && rect.width > 0) {
    const ix = loupe.x - rect.left;
    const iy = loupe.y - rect.top;
    const top = loupe.y - LOUPE - 30 < 0 ? loupe.y + 30 : loupe.y - LOUPE - 30;
    loupeView = (
      <View pointerEvents="none" style={{ left: loupe.x - LOUPE / 2, top, width: LOUPE, height: LOUPE }} className="absolute z-40 overflow-hidden rounded-full border-2 border-white bg-slate-900 shadow-xl">
        <Image
          source={{ uri }}
          contentFit="fill"
          cachePolicy="none"
          style={{ position: 'absolute', width: rect.width * LOUPE_ZOOM, height: rect.height * LOUPE_ZOOM, left: LOUPE / 2 - ix * LOUPE_ZOOM, top: LOUPE / 2 - iy * LOUPE_ZOOM }}
        />
        <View className="absolute inset-0 items-center justify-center">
          <View className="h-5 w-5 items-center justify-center rounded-full border border-amber-300">
            <View className="h-1 w-1 rounded-full bg-amber-400" />
          </View>
        </View>
        <View className="absolute bottom-1 w-full bg-black/60">
          <Text className="text-center font-mono text-[8px] text-white">2.5x LUPA</Text>
        </View>
      </View>
    );
  }

  return (
    <View
      ref={viewRef}
      onLayout={(e) => {
        setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
        measure();
      }}
      className={`flex-1 overflow-hidden ${darkBackground ? 'bg-slate-900' : 'bg-slate-100'} web:cursor-crosshair`}
      accessibilityLabel={`Imagem em anotação. ${marks.length} marcações.`}
      {...responder.panHandlers}
    >
      {size.w > 0 ? (
        <View pointerEvents="none" className="absolute inset-0">
          <Image
            source={{ uri }}
            contentFit="fill"
            cachePolicy="none"
            style={{ position: 'absolute', left: rect.left, top: rect.top, width: rect.width, height: rect.height, opacity: 0.95 }}
          />
          <MarksLayer frame={frame} viewport={viewport} marks={shownMarks} selectedId={selectedId} selectedIds={selectedIds} showGrid={showGrid} darkBackground={darkBackground} draftBox={draftBox} draftPolygon={draftPolygon} labels={labels} showHandles={editable} highlight={highlight} />
        </View>
      ) : null}
      {marquee ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: Math.min(marquee.x1, marquee.x2),
            top: Math.min(marquee.y1, marquee.y2),
            width: Math.abs(marquee.x2 - marquee.x1),
            height: Math.abs(marquee.y2 - marquee.y1),
          }}
          className="border border-dashed border-cyan-300 bg-cyan-300/15"
        />
      ) : null}
      {loupeView}
      {tool === 'polygon' && draftPolygon.length > 0 ? (
        <View className="absolute left-0 right-0 top-3 z-30 items-center">
          <View className="flex-row items-center gap-2 rounded-xs border border-line bg-white/95 px-3 py-1.5 shadow-md">
            <Text className="font-mono text-[11px] text-ink">{draftPolygon.length} vértice(s)</Text>
            <Pressable onPress={finishPolygon} disabled={draftPolygon.length < 3} className={`min-h-8 flex-row items-center gap-1 rounded-xs bg-primary px-2 ${draftPolygon.length < 3 ? 'opacity-40' : ''}`}>
              <Check size={14} color="#fff" />
              <Text className="font-sans-semibold text-[11px] text-white">Concluir polígono</Text>
            </Pressable>
            <Pressable onPress={() => setDraftPolygon([])} accessibilityLabel="Cancelar polígono" className="min-h-8 justify-center rounded-xs px-1">
              <X size={16} color="#757682" />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
});
