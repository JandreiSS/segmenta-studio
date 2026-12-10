import { Redirect, router, useLocalSearchParams } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import {
  ChevronUp,
  CircleDot,
  Contrast,
  Grid3x3,
  Hexagon,
  Highlighter,
  Maximize2,
  MousePointer2,
  Redo2,
  Spline,
  Square,
  Trash2,
  Undo2,
  Wand,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { AnnotationCanvas, type CanvasHandle } from '@/features/anotacao/AnnotationCanvas';
import { canSegment, loadPixels } from '@/features/anotacao/imagePixels';
import { polygonCenter, simplifyPolygon } from '@/features/anotacao/polygonEdit';
import { findSimilar } from '@/features/anotacao/byExample';
import { segmentAt, TOLERANCE_LEVELS } from '@/features/anotacao/segmentation';
import { useHighlight } from '@/features/anotacao/useHighlight';
import { LabelSwatch, QuantPanel, SaveIndicator } from '@/features/anotacao/QuantPanel';
import { VersionHistoryDialog } from '@/features/anotacao/VersionHistoryDialog';
import { ClassesManager } from '@/features/classes/ClassesManager';
import { canUseVlm } from '@/features/anotacao/vlm';
import { VlmDialog } from '@/features/anotacao/VlmDialog';
import { useAppStore } from '@/state/appStore';
import { type Tool, useEditorStore } from '@/state/editorStore';
import { colors } from '@/theme/colors';
import { classRows, countByClass, labelOf, sortLabels, totalOf } from '@/utils/classes';

// R-28: o rascunho vai ao aparelho na hora (editorStore) e ao servidor no máximo a cada 30 s.
// Versão (histórico e log) só no "Salvar versão" ou no "Finalizar".
const DRAFT_SYNC_MS = 30_000;

const TOOLS: { tool: Tool; icon: LucideIcon; key: string; label: string }[] = [
  { tool: 'select', icon: MousePointer2, key: 'V', label: 'Selecionar' },
  { tool: 'point', icon: CircleDot, key: 'P', label: 'Ponto' },
  { tool: 'box', icon: Square, key: 'C', label: 'Retângulo' },
  { tool: 'polygon', icon: Hexagon, key: 'G', label: 'Polígono' },
];
// Segmentar: clique na região e o sistema desenha o polígono (só na web: lê os pixels da imagem).
const SEGMENT_TOOL = { tool: 'segment' as Tool, icon: Wand, key: 'S', label: 'Segmentar' };
type Tolerance = keyof typeof TOLERANCE_LEVELS;
const TOLERANCE_LABEL: Record<Tolerance, string> = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
const SEGMENT_MESSAGE = {
  grande: 'A região se espalhou demais: clique mais no centro do objeto ou diminua a tolerância.',
  pequena: 'A região ficou pequena demais: aumente a tolerância.',
  fora: 'Clique dentro da imagem.',
};

function ToolButton({
  icon: Icon,
  label,
  active,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      className={`h-[54px] w-[56px] items-center justify-center rounded-[10px] ${
        active ? 'bg-primary' : 'web:hover:bg-surface-alt'
      } ${disabled ? 'opacity-35' : ''}`}
    >
      <Icon size={18} color={active ? colors.white : colors.ink} />
      <Text numberOfLines={1} className={`mt-1 font-sans-semibold text-[10px] ${active ? 'text-white' : 'text-ink-muted'}`}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Área do polígono em %² da imagem (fórmula do laço). */
function polygonAreaPct(points: { x: number; y: number }[]): number {
  let a = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    a += p.x * q.y - q.x * p.y;
  });
  return Math.abs(a) / 2;
}


export default function AnnotationScreen() {
  const { imageId, historico } = useLocalSearchParams<{ imageId: string; historico?: string }>();
  const { width } = useWindowDimensions();
  const image = useAppStore((s) => s.images.find((i) => i.id === imageId));
  const user = useAppStore((s) => s.currentUser);
  // Uso local não depende de rede: nunca mostra "sem conexão".
  const isOnline = useAppStore((s) => s.isOnline || s.localMode);
  const showToast = useAppStore((s) => s.showToast);
  const analysis = useAppStore((s) => s.analyses.find((a) => a.imageId === imageId && a.evaluatorId === s.currentUser?.id));

  const editor = useEditorStore();
  const canvas = useRef<CanvasHandle>(null);
  const [zoom, setZoom] = useState(1);
  const [tolerance, setTolerance] = useState<Tolerance>('media');
  const [segmenting, setSegmenting] = useState(false);
  const [preAnnotating, setPreAnnotating] = useState(false);
  const [vlmOpen, setVlmOpen] = useState(false);
  const tools = canSegment() ? [...TOOLS, SEGMENT_TOOL] : TOOLS;
  const [dark, setDark] = useState(true);
  const [grid, setGrid] = useState(true);
  // "Destacar": contorno reforçado na cor da classe; fica ligado entre as sessões.
  const [highlight, toggleHighlight] = useHighlight();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const localMode = useAppStore((s) => s.localMode);
  const [classesOpen, setClassesOpen] = useState(false);
  const closeClasses = () => {
    setClassesOpen(false);
    const list = image ? useAppStore.getState().labelsByProject[image.batchId] : undefined;
    if (list?.length) editor.setLabels(list);
  };
  const [historyOpenLocal, setHistoryOpen] = useState(false);
  const historyOpen = historyOpenLocal || historico === '1';

  const allowed = !!image && !!user && image.assignedEvaluatorIds.includes(user.id);

  useEffect(() => {
    if (!allowed || !imageId) return;
    useAppStore.getState().setLastAnnotationImage(imageId);
    void useEditorStore.getState().load(imageId);
  }, [allowed, imageId]);

  useEffect(() => {
    if (editor.restoredDraft) showToast('Rascunho recuperado: suas alterações ainda não salvas foram restauradas.');
  }, [editor.restoredDraft, showToast]);

  // Rascunho no servidor (R-28): no máximo um envio a cada 30 s enquanto houver mudança
  // pendente (o timer não reinicia a cada marcação), e de novo quando a rede volta.
  useEffect(() => {
    if (!editor.draftPending || editor.readOnly || !isOnline) return;
    const timer = setTimeout(() => void useEditorStore.getState().syncDraft(), DRAFT_SYNC_MS);
    return () => clearTimeout(timer);
  }, [editor.draftPending, editor.readOnly, isOnline]);

  // Ao sair da tela, o rascunho pendente vai para o servidor.
  useEffect(() => () => void useEditorStore.getState().syncDraft(), [imageId]);

  // Atalhos de teclado na web (RNF-10): 1/2 label, V/P/C/G ferramenta, Z desfaz, Shift+Z refaz, +/-/0 zoom.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      const s = useEditorStore.getState();
      const k = e.key.toLowerCase();
      const shortcut = /^[1-9]$/.test(e.key) ? sortLabels(s.labels).filter((l) => l.isActive)[Number(e.key) - 1] : undefined;
      if (shortcut) s.setActiveLabel(shortcut.key);
      else if (/^[1-9]$/.test(e.key)) return;
      else if (k === 's' && canSegment()) s.setTool('segment');
      else if (k === 'v') s.setTool('select');
      else if (k === 'p') s.setTool('point');
      else if (k === 'c') s.setTool('box');
      else if (k === 'g') s.setTool('polygon');
      else if (k === 'z') (e.shiftKey ? s.redo : s.undo)();
      else if (e.key === '+' || e.key === '=') canvas.current?.zoomBy(1.25);
      else if (e.key === '-') canvas.current?.zoomBy(0.8);
      else if (e.key === '0') canvas.current?.reset();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedMarkIds.length) s.removeMarks(s.selectedMarkIds);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedMarkId) s.removeMark(s.selectedMarkId);
      else if (e.key === 'Escape' && (s.selectedMarkId || s.selectedMarkIds.length)) s.selectMark(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Segmentar: lê os pixels (cache por imagem), cresce a região do clique e cria o polígono
  // da classe ativa, já selecionado para ajustar os vértices. As outras marcações separam
  // núcleos encostados.
  const segment = async (pct: { x: number; y: number }) => {
    const uri = useEditorStore.getState().imageUrl ?? image?.imageUrl ?? '';
    setSegmenting(true);
    const px = await loadPixels(uri);
    setSegmenting(false);
    if (!px) {
      showToast('Não foi possível ler esta imagem para segmentar.');
      return;
    }
    const s = useEditorStore.getState();
    const blockers = s.marks.map((m) => ({ x: (m.x / 100) * px.width, y: (m.y / 100) * px.height }));
    // Limite pelo tamanho dos núcleos: até 3x a área típica dos polígonos já feitos nesta
    // imagem; sem nenhum, 3% da imagem (o padrão de 15% deixava vazar para a lâmina).
    const areas = s.marks
      .filter((m) => m.type === 'polygon' && m.points && m.points.length >= 3)
      .map((m) => polygonAreaPct(m.points ?? []))
      .sort((a, b) => a - b);
    const typical = areas.length ? areas[Math.floor(areas.length / 2)] : 0;
    const maxAreaFraction = typical ? Math.min(0.15, Math.max(0.005, (typical * 3) / 10000)) : 0.03;
    const result = segmentAt(px, (pct.x / 100) * px.width, (pct.y / 100) * px.height, {
      tolerance: TOLERANCE_LEVELS[tolerance],
      blockers,
      maxAreaFraction,
    });
    if (!result.ok) {
      showToast(SEGMENT_MESSAGE[result.reason]);
      return;
    }
    s.addMark({ type: 'polygon', label: s.activeLabel, ...polygonCenter(result.polygon), points: result.polygon });
    const created = useEditorStore.getState().marks.at(-1);
    if (created) useEditorStore.getState().selectMark(created.id);
  };

  const counts = useMemo(() => countByClass(editor.marks), [editor.marks]);
  const total = totalOf(counts);
  const activeLabels = sortLabels(editor.labels).filter((l) => l.isActive);
  const current = labelOf(editor.labels, editor.activeLabel);
  // Pré-marcar por exemplo: as marcações da classe ativa (já aceitas) são os exemplos.
  const examples = editor.marks.filter((m) => m.label === editor.activeLabel && !m.isAutoSuggested);
  const suggestionCount = editor.marks.filter((m) => m.isAutoSuggested).length;

  if (!allowed || !image) return <Redirect href="/avaliador" />;
  if (analysis?.status === 'finalizada' && !finalizeOpen) return <Redirect href={`/avaliador/finalizada/${image.id}`} />;

  if (editor.loading || editor.imageId !== image.id || editor.loadError) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-surface-canvas p-6">
        {editor.loadError ? (
          <>
            <Text className="text-center font-sans-semibold text-sm text-white">{editor.loadError}</Text>
            <Button label="Voltar para minha fila" variant="outline" onPress={() => router.replace('/avaliador')} />
          </>
        ) : (
          <>
            <ActivityIndicator color="#fff" />
            <Text className="font-sans text-[13px] text-primary-muted">Abrindo {image.code}...</Text>
          </>
        )}
      </View>
    );
  }

  const sidePanel = width >= 1024;
  const sideToolbar = width >= 768;
  const compact = width < 480;
  const menuMark = menu ? editor.marks.find((m) => m.id === menu.id) : null;

  // Acha na imagem as regiões de cor e tamanho parecidos com os exemplos e as acrescenta
  // como sugestões (tracejadas) da classe ativa, no formato dos exemplos.
  const preAnnotate = async () => {
    const uri = useEditorStore.getState().imageUrl ?? image?.imageUrl ?? '';
    setPreAnnotating(true);
    const px = await loadPixels(uri);
    if (!px) {
      setPreAnnotating(false);
      showToast('Não foi possível ler esta imagem para pré-marcar.', 'warning');
      return;
    }
    const s = useEditorStore.getState();
    const own = s.marks.filter((m) => m.label === s.activeLabel && !m.isAutoSuggested);
    const toPx = (p: { x: number; y: number }) => ({ x: (p.x / 100) * px.width, y: (p.y / 100) * px.height });
    const polygons = own.filter((m) => m.type === 'polygon' && (m.points?.length ?? 0) >= 3).length;
    const shape = polygons * 2 >= own.length ? 'polygon' : 'point';
    // Deixa a tela mostrar "Procurando..." antes do cálculo, que trava a thread por um instante.
    await new Promise((r) => setTimeout(r, 30));
    const found = findSimilar(
      px,
      own.map((m) => ({ ...toPx(m), points: m.type === 'polygon' ? m.points?.map(toPx) : undefined })),
      { tolerance: TOLERANCE_LEVELS[tolerance], existing: s.marks.map(toPx), shape },
    );
    const added = s.addSuggestions(
      found.map((f) =>
        f.polygon
          ? { type: 'polygon' as const, label: s.activeLabel, x: f.x, y: f.y, points: f.polygon }
          : { type: 'point' as const, label: s.activeLabel, x: f.x, y: f.y },
      ),
    );
    setPreAnnotating(false);
    showToast(
      added
        ? `Pré-marcação concluída: ${added} sugestão(ões). Aceite ou exclua cada uma, ou aceite todas no painel.`
        : 'Nenhuma região parecida encontrada: marque mais exemplos ou aumente a tolerância.',
      added ? 'success' : 'warning',
    );
  };

  const finalize = async () => {
    const ok = await editor.finalize();
    setFinalizeOpen(false);
    if (ok) {
      showToast(localMode ? 'Análise finalizada.' : 'Análise finalizada: Enviada para a comparação cega.');
      router.replace(`/avaliador/finalizada/${image.id}`);
    }
  };

  const panel = (
    <QuantPanel
      labels={editor.labels}
      counts={counts}
      activeLabel={editor.activeLabel}
      onLabel={editor.setActiveLabel}
      onPreAnnotate={canSegment() ? preAnnotate : undefined}
      exampleCount={examples.length}
      preAnnotating={preAnnotating}
      onAiAnnotate={canUseVlm() ? () => setVlmOpen(true) : undefined}
      suggestionCount={suggestionCount}
      onAcceptAll={() => {
        const n = editor.acceptAllSuggestions();
        if (n) showToast(`Sugestões aceitas: ${n}.`);
      }}
      observation={editor.observation}
      onObservation={editor.setObservation}
      activeVersion={editor.activeVersion}
      onHistory={() => setHistoryOpen(true)}
      onEditClasses={localMode && !editor.readOnly ? () => setClassesOpen(true) : undefined}
    />
  );

  return (
    <View className="flex-1 flex-row bg-surface-canvas">
      <View className="relative flex-1" onLayout={(e) => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        <AnnotationCanvas
          labels={editor.labels}
          ref={canvas}
          uri={editor.imageUrl ?? image.imageUrl}
          imageWidth={image.width}
          imageHeight={image.height}
          marks={editor.marks}
          tool={editor.tool}
          activeLabel={editor.activeLabel}
          selectedId={editor.selectedMarkId}
          selectedIds={editor.selectedMarkIds}
          darkBackground={dark}
          showGrid={grid}
          highlight={highlight}
          onAddMark={editor.addMark}
          onReplaceMark={editor.replaceMark}
          onSelect={editor.selectMark}
          onSelectMany={editor.selectMarks}
          onReplaceMarks={editor.replaceMarks}
          onMarkMenu={(id, x, y) => setMenu({ id, x, y })}
          onZoomChange={setZoom}
          onSegment={segment}
        />

        {/* Segmentar: tolerância e aviso enquanto lê a imagem */}
        {editor.tool === 'segment' && !editor.readOnly ? (
          <View className="absolute left-0 right-0 top-14 z-30 items-center" pointerEvents="box-none">
            <View className="flex-row items-center gap-2 rounded-full border border-line bg-white/95 px-3 py-1.5 shadow-md">
              <Text className="font-sans-semibold text-[12px] text-ink">{segmenting ? 'Segmentando…' : 'Clique num objeto · tolerância'}</Text>
              {(Object.keys(TOLERANCE_LEVELS) as Tolerance[]).map((t) => (
                <Pressable
                  key={t}
                  onPress={() => setTolerance(t)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: tolerance === t }}
                  className={`min-h-7 justify-center rounded-full px-2.5 ${tolerance === t ? 'bg-primary' : 'web:hover:bg-surface-alt'}`}
                >
                  <Text className={`text-[12px] ${tolerance === t ? 'font-sans-bold text-white' : 'font-sans-semibold text-ink-muted'}`}>
                    {TOLERANCE_LABEL[t]}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {/* Várias marcações selecionadas: trocar a classe, aceitar ou excluir todas de uma vez */}
        {editor.selectedMarkIds.length > 1 && !editor.readOnly ? (
          <View className="absolute left-0 right-0 top-14 z-30 items-center" pointerEvents="box-none">
            <View className="max-w-[94%] flex-row flex-wrap items-center justify-center gap-1.5 rounded-[14px] border border-line bg-white/95 px-3 py-1.5 shadow-md">
              <Text className="font-sans-bold text-[12px] text-ink">{editor.selectedMarkIds.length} selecionadas</Text>
              <View className="mx-1 h-5 w-px bg-line" />
              {activeLabels.slice(0, 8).map((l) => (
                <Pressable
                  key={l.key}
                  onPress={() => editor.setMarksLabel(editor.selectedMarkIds, l.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Trocar as selecionadas para ${l.name}`}
                  // @ts-expect-error title só existe na web (dica ao passar o mouse)
                  title={`Trocar para ${l.name}`}
                  className="min-h-7 flex-row items-center gap-1.5 rounded-full px-2.5 web:hover:bg-surface-alt"
                >
                  <View style={{ backgroundColor: l.color }} className="h-2.5 w-2.5 rounded-full" />
                  <Text numberOfLines={1} className="max-w-[110px] font-sans-semibold text-[12px] text-ink">{l.name}</Text>
                </Pressable>
              ))}
              {editor.marks.some((m) => m.isAutoSuggested && editor.selectedMarkIds.includes(m.id)) ? (
                <Pressable
                  onPress={() => {
                    const ids = new Set(editor.selectedMarkIds);
                    editor.replaceMarks(editor.marks.filter((m) => ids.has(m.id) && m.isAutoSuggested).map((m) => ({ ...m, isAutoSuggested: false })));
                  }}
                  accessibilityRole="button"
                  className="min-h-7 flex-row items-center gap-1 rounded-full px-2.5 web:hover:bg-surface-alt"
                >
                  <CircleDot size={13} color="#047857" />
                  <Text className="font-sans-semibold text-[12px] text-[#047857]">Aceitar</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => editor.removeMarks(editor.selectedMarkIds)}
                accessibilityRole="button"
                className="min-h-7 flex-row items-center gap-1 rounded-full px-2.5 web:hover:bg-danger-soft"
              >
                <Trash2 size={13} color={colors.danger} />
                <Text className="font-sans-semibold text-[12px] text-danger">Excluir</Text>
              </Pressable>
              <Pressable onPress={() => editor.selectMark(null)} accessibilityLabel="Limpar seleção" className="min-h-7 justify-center rounded-full px-1.5 web:hover:bg-surface-alt">
                <X size={15} color={colors.inkMuted} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Pílula flutuante da amostra e modo cego (Overlay 14:740 no Figma) */}
        <View className="absolute left-6 top-5 z-30 flex-row items-center gap-2 rounded-full bg-black/55 px-3.5 py-1.5">
          <Text className="font-sans-semibold text-[12px] text-white">
            Amostra {image.code} · Modo cego
          </Text>
          {!sidePanel ? (
            <Text className="font-sans text-[12px] text-primary-muted">· {(zoom * 100).toFixed(0)}%</Text>
          ) : null}
        </View>

        {/* Barra de ferramentas flutuante à esquerda (Toolbar 14:698 no Figma) */}
        {sideToolbar ? (
          <View className="absolute left-6 top-16 z-30 gap-1 rounded-[14px] border border-line bg-white p-2 shadow-lg">
            {tools.map((t) => (
              <ToolButton key={t.tool} icon={t.icon} label={t.label} active={editor.tool === t.tool} onPress={() => editor.setTool(t.tool)} />
            ))}
            <View className="mx-2 my-1 h-px bg-line" />
            <ToolButton icon={Undo2} label="Desfazer" disabled={!editor.undoStack.length} onPress={editor.undo} />
            <ToolButton icon={Redo2} label="Refazer" disabled={!editor.redoStack.length} onPress={editor.redo} />
            <View className="mx-2 my-1 h-px bg-line" />
            <ToolButton icon={ZoomIn} label="Zoom +" onPress={() => canvas.current?.zoomBy(1.25)} />
            <ToolButton icon={ZoomOut} label="Zoom -" onPress={() => canvas.current?.zoomBy(0.8)} />
            <ToolButton icon={Maximize2} label="Ajustar" onPress={() => canvas.current?.reset()} />
            <View className="mx-2 my-1 h-px bg-line" />
            <ToolButton icon={Contrast} label="Fundo" active={!dark} onPress={() => setDark((d) => !d)} />
            <ToolButton icon={Grid3x3} label="Grade" active={grid} onPress={() => setGrid((g) => !g)} />
            <ToolButton icon={Highlighter} label="Destacar" active={highlight} onPress={toggleHighlight} />
          </View>
        ) : null}

        {/* Barra rápida no celular e tablet */}
        {!sidePanel ? (
          <View className="absolute bottom-3 left-3 right-3 z-30 flex-row items-center justify-between gap-2 rounded-[14px] border border-line bg-white/95 p-2 shadow-lg">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-shrink" contentContainerClassName="items-center gap-1">
              {(sideToolbar ? [] : tools).map((t) => (
                <ToolButton key={t.tool} icon={t.icon} label={t.label} active={editor.tool === t.tool} onPress={() => editor.setTool(t.tool)} />
              ))}
              {!sideToolbar ? <ToolButton icon={Undo2} label="Desfazer" disabled={!editor.undoStack.length} onPress={editor.undo} /> : null}
              {!sideToolbar ? <ToolButton icon={Highlighter} label="Destacar" active={highlight} onPress={toggleHighlight} /> : null}
            </ScrollView>
            <Pressable
              onPress={() => {
                const i = activeLabels.findIndex((l) => l.key === editor.activeLabel);
                const next = activeLabels[(i + 1) % Math.max(activeLabels.length, 1)];
                if (next) editor.setActiveLabel(next.key);
              }}
              accessibilityLabel={`Classe ativa: ${current.name}. Toque para trocar`}
              className="h-11 max-w-[160px] flex-row items-center gap-1.5 rounded-[10px] border border-line-input bg-white px-3"
            >
              <LabelSwatch color={current.color} symbol={current.symbol} />
              <Text numberOfLines={1} className="flex-shrink font-sans-bold text-[13px] text-ink">
                {compact ? (counts[current.key] ?? 0) : `${current.name} · ${counts[current.key] ?? 0}`}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setSheetOpen(true)}
              accessibilityLabel="Abrir painel de anotação"
              className={`h-11 flex-row items-center gap-1.5 rounded-[10px] bg-primary ${compact ? 'px-3' : 'px-4'}`}
            >
              <Text className="font-sans-bold text-[13px] text-white">
                {compact ? `${total}` : `${total} marcações · Painel`}
              </Text>
              <ChevronUp size={14} color={colors.white} />
            </Pressable>
          </View>
        ) : null}

        {/* Menu contextual da marcação */}
        {menu && menuMark ? (
          <>
            <Pressable className="absolute inset-0 z-40" onPress={() => setMenu(null)} accessibilityLabel="Fechar menu" />
            <View
              style={{
                left: Math.min(Math.max(8, menu.x - 104), Math.max(8, area.w - 224)),
                top: menu.y + 230 > area.h ? Math.max(8, menu.y - 220) : menu.y + 12,
              }}
              className="absolute z-50 w-56 rounded-[12px] border border-line bg-white py-1.5 shadow-xl"
            >
              <Text className="border-b border-line-soft px-3.5 py-1.5 font-sans-semibold text-[11px] text-ink-muted">
                Marcação {menuMark.isAutoSuggested ? '· sugestão automática' : ''}
              </Text>
              {menuMark.isAutoSuggested ? (
                <MenuItem
                  label="Aceitar sugestão"
                  color="#047857"
                  icon={CircleDot}
                  onPress={() => {
                    editor.acceptSuggestion(menuMark.id);
                    setMenu(null);
                  }}
                />
              ) : null}
              {activeLabels
                .filter((l) => l.key !== menuMark.label)
                .slice(0, 8)
                .map((l) => (
                  <MenuItem
                    key={l.key}
                    label={`Trocar para ${l.name}`}
                    color={l.color}
                    icon={CircleDot}
                    onPress={() => {
                      editor.setMarkLabel(menuMark.id, l.key);
                      setMenu(null);
                    }}
                  />
                ))}
              {menuMark.type === 'polygon' && (menuMark.points?.length ?? 0) > 4 ? (
                <MenuItem
                  label="Simplificar polígono"
                  color={colors.primary}
                  icon={Spline}
                  onPress={() => {
                    const points = simplifyPolygon(menuMark.points ?? []);
                    editor.replaceMark({ ...menuMark, points, ...polygonCenter(points) });
                    showToast(`Polígono simplificado: ${menuMark.points?.length} → ${points.length} pontos.`);
                    setMenu(null);
                  }}
                />
              ) : null}
              <View className="my-1 h-px bg-line-soft" />
              <MenuItem
                label="Excluir marcação"
                color={colors.danger}
                icon={Trash2}
                onPress={() => {
                  editor.removeMark(menuMark.id);
                  setMenu(null);
                }}
              />
            </View>
          </>
        ) : null}
      </View>

      {/* Aside de anotação no desktop (node 14:742 no Figma) */}
      {sidePanel ? (
        <View className="w-[310px] border-l border-line bg-white">
          <View className="flex-row items-baseline justify-between border-b border-line-soft px-5 py-4">
            <Text className="font-sans-black text-[20px] text-ink">Anotação</Text>
            <SaveIndicator status={editor.saveStatus} version={editor.activeVersion} offline={!isOnline} />
          </View>
          <ScrollView contentContainerClassName="p-5">{panel}</ScrollView>
          <View className="flex-row gap-2.5 border-t border-line-soft px-5 py-4">
            <Button label="Salvar versão" variant="outline" size="sm" className="min-h-[44px] flex-1" onPress={() => editor.save()} />
            <Button label="Finalizar" size="sm" className="min-h-[44px] flex-1" onPress={() => setFinalizeOpen(true)} />
          </View>
        </View>
      ) : null}

      <Dialog
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        variant="sheet"
        title="Anotação"
        footer={
          <>
            <Button label="Salvar versão" variant="outline" onPress={() => editor.save()} />
            <Button
              label="Finalizar"
              onPress={() => {
                setSheetOpen(false);
                setFinalizeOpen(true);
              }}
            />
          </>
        }
      >
        {panel}
      </Dialog>

      {localMode ? (
        <Dialog visible={classesOpen} onClose={closeClasses} title="Classes do projeto" maxWidth={760}>
          <ClassesManager projectId={image.batchId} />
        </Dialog>
      ) : null}

      {/* Dialog Finalizar análise? (node 14:4646 no Figma) */}
      <Dialog
        visible={finalizeOpen}
        onClose={() => setFinalizeOpen(false)}
        title="Finalizar análise?"
        subtitle={`${image.code} · versão final ${editor.activeVersion + 1}`}
        maxWidth={560}
        footer={
          <>
            <Button label="Voltar e editar" variant="neutral" onPress={() => setFinalizeOpen(false)} />
            <Button label={localMode ? 'Finalizar' : 'Finalizar e enviar'} loading={editor.saveStatus === 'saving'} onPress={finalize} />
          </>
        }
      >
        <Text className="font-sans text-[14px] leading-[21px] text-ink-muted">
          {localMode
            ? 'Suas marcações ficam congeladas como versão final. Se precisar, dá para reabrir depois (tudo fica no histórico).'
            : 'Suas marcações serão congeladas e entram na comparação cega. Depois disso, não é possível editar.'}
        </Text>
        <View className="flex-row flex-wrap gap-6 rounded-[12px] border border-line bg-surface-subtle p-4">
          {classRows(editor.labels, counts).map(({ label, count }) => (
            <View key={label.key} className="min-w-[80px] gap-1">
              <Text numberOfLines={1} className="font-sans text-[12px] text-ink-muted">{label.name}</Text>
              <Text className="font-sans-bold text-[18px] text-ink">{count}</Text>
            </View>
          ))}
          <View className="min-w-[80px] gap-1">
            <Text className="font-sans text-[12px] text-ink-muted">Total</Text>
            <Text className="font-sans-bold text-[18px] text-ink">{total}</Text>
          </View>
        </View>
      </Dialog>

      {/* Conflito entre aparelhos (02-arquitetura.md §6.4) */}
      <Dialog
        visible={!!editor.conflict}
        onClose={() => undefined}
        title="Esta análise foi salva em outro aparelho"
        subtitle={`Versão no servidor: ${editor.conflict?.serverVersion ?? ''} · sua base: ${editor.activeVersion}`}
        footer={
          <>
            <Button label="Usar versão do servidor" variant="neutral" onPress={() => editor.resolveConflict('server')} />
            <Button label="Manter minhas marcações" onPress={() => editor.resolveConflict('mine')} />
          </>
        }
      >
        <Text className="font-sans text-[14px] leading-5 text-ink-muted">
          Nada se perde: se você mantiver suas marcações, elas viram uma nova versão e a versão do outro aparelho continua no histórico.
        </Text>
      </Dialog>

      <VlmDialog
        visible={vlmOpen}
        onClose={() => setVlmOpen(false)}
        imageUri={editor.imageUrl ?? image.imageUrl}
        labels={activeLabels}
        marks={editor.marks}
        onSuggestions={(marks) => useEditorStore.getState().addSuggestions(marks)}
        onDone={showToast}
      />
      <VersionHistoryDialog
        labels={editor.labels}
        image={{ uri: editor.imageUrl ?? image.imageUrl, width: image.width, height: image.height }}
        visible={historyOpen}
        onClose={() => {
          setHistoryOpen(false);
          if (historico) router.setParams({ historico: undefined });
        }}
        history={analysis?.history ?? []}
        canRestore={!editor.readOnly}
        onRestore={async (n) => {
          const ok = await editor.restore(n);
          if (ok) showToast(`Versão restaurada: Nova versão criada a partir da versão ${n}.`);
          return ok;
        }}
      />
    </View>
  );
}

function MenuItem({ label, color, icon: Icon, onPress }: { label: string; color: string; icon: LucideIcon; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} className="min-h-10 flex-row items-center gap-2 px-3.5 py-2 web:hover:bg-surface-subtle">
      <Icon size={14} color={color} />
      <Text style={{ color }} className="font-sans-semibold text-[13px]">
        {label}
      </Text>
    </Pressable>
  );
}
