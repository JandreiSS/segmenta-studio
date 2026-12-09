import { Download, HardDriveDownload, Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { LabelSwatch } from '@/features/anotacao/QuantPanel';
import {
  detectionsToMarks,
  exampleBox,
  installPack,
  type ModelName,
  type PackInfo,
  packInfo,
  type PackProgress,
  typicalSize,
  type VlmEngine,
  type VlmMode,
  type VlmShape,
  type VlmStatus,
  vlmDownload,
  vlmPredict,
  vlmStatus,
} from '@/features/anotacao/vlm';
import type { AnnotationMark } from '@/types';
import type { ProjectLabel } from '@/utils/classes';

type Sensitivity = 'baixa' | 'media' | 'alta';
// YOLOE: limiar de confiança (com exemplos as notas são menores que com texto).
const CONF: Record<VlmMode, Record<Sensitivity, number>> = {
  exemplos: { baixa: 0.2, media: 0.1, alta: 0.05 },
  texto: { baixa: 0.35, media: 0.2, alta: 0.1 },
};
// DINO: fração do caminho entre "típico da imagem" e "igual ao exemplo".
const DINO_SENS: Record<Sensitivity, number> = { baixa: 0.25, media: 0.5, alta: 0.8 };
const PROMPTS_KEY = 'segmenta.vlm.prompts';
const MAX_EXAMPLE_AREA = 400; // em %², ou seja, 20% x 20% da imagem

const ENGINES: { value: VlmEngine; label: string; hint: string; modes: VlmMode[] }[] = [
  { value: 'dinov2', label: 'DINOv2 + SAM', hint: 'Acha os parecidos com seus exemplos e recorta cada um. Bom para muitos objetos parecidos.', modes: ['exemplos'] },
  { value: 'dinov3', label: 'DINOv3 + SAM', hint: 'Igual ao DINOv2, com o modelo mais novo (licença da Meta, precisa de aceite).', modes: ['exemplos'] },
  { value: 'yoloe', label: 'YOLOE', hint: 'Rápido; procura por exemplos ou por descrição em texto.', modes: ['exemplos', 'texto'] },
  { value: 'sam3', label: 'SAM 3', hint: 'Recorta o que a descrição pede. Pesado: melhor com placa de vídeo.', modes: ['texto'] },
];

const PHASE: Record<PackProgress['phase'], string> = {
  baixando: 'Baixando',
  conferindo: 'Conferindo o arquivo',
  descompactando: 'Descompactando',
  iniciando: 'Iniciando a IA',
};

function loadPrompts(): Record<string, string> {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(PROMPTS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <View className="flex-row flex-wrap gap-1 rounded-[10px] bg-surface-alt p-1">
      {options.map((o) => (
        <Pressable
          key={o.value}
          disabled={o.disabled}
          onPress={() => onChange(o.value)}
          accessibilityRole="button"
          accessibilityState={{ selected: value === o.value, disabled: o.disabled }}
          className={`min-w-[80px] flex-1 items-center rounded-[8px] px-2 py-2 ${value === o.value ? 'bg-white' : ''} ${o.disabled ? 'opacity-40' : ''}`}
        >
          <Text className={`font-sans-semibold text-[13px] ${value === o.value ? 'text-primary' : 'text-ink-muted'}`}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

interface Props {
  visible: boolean;
  onClose: () => void;
  imageUri: string;
  labels: ProjectLabel[];
  marks: AnnotationMark[];
  /** Acrescenta as sugestões ao editor e devolve quantas entraram. */
  onSuggestions: (marks: Omit<AnnotationMark, 'id' | 'createdAt' | 'isAutoSuggested'>[]) => number;
  onDone: (message: string, tone: 'success' | 'warning') => void;
}

export function VlmDialog({ visible, onClose, imageUri, labels, marks, onSuggestions, onDone }: Props) {
  const [pack, setPack] = useState<PackInfo | null>(null);
  const [progress, setProgress] = useState<PackProgress | null>(null);
  const [status, setStatus] = useState<VlmStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'pack' | 'model' | 'run' | null>(null);
  const [engine, setEngine] = useState<VlmEngine>('dinov2');
  const [mode, setMode] = useState<VlmMode>('exemplos');
  const [shape, setShape] = useState<VlmShape>('polygon');
  const [sensitivity, setSensitivity] = useState<Sensitivity>('media');
  const [prompts, setPrompts] = useState<Record<string, string>>(loadPrompts);

  // No desktop: pacote instalado? Se sim (ou no modo dev, sem Tauri), lê o estado dos modelos.
  const refresh = useCallback(async () => {
    try {
      const info = await packInfo();
      setPack(info);
      if (info && !info.installed) return;
      setProgress(info && !info.running ? { phase: 'iniciando', done: 0, total: 0 } : null);
      const s = await vlmStatus();
      setStatus(s);
      setProgress(null);
      setError(null);
    } catch (e) {
      setProgress(null);
      setError((e as Error).message);
    }
  }, []);

  // Consulta o serviço (sistema externo) quando o diálogo abre; o estado só muda na resposta.
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [visible, refresh]);

  const accepted = marks.filter((m) => !m.isAutoSuggested);
  // Exemplos: marcações aceitas de tamanho de objeto (uma caixa que cobre a lâmina toda,
  // como uma região de interesse, ensinaria o modelo a procurar a lâmina inteira).
  const size = typicalSize(accepted);
  const usable = accepted.filter((m) => {
    const b = exampleBox(m, size);
    return b.width * b.height <= MAX_EXAMPLE_AREA;
  });
  const examplesByClass = labels.map((l) => ({ label: l, count: usable.filter((m) => m.label === l.key).length }));
  const exampleTotal = examplesByClass.reduce((s, e) => s + e.count, 0);
  const promptList = labels.map((l) => ({ key: l.key, text: (prompts[l.key] ?? '').trim() })).filter((p) => p.text);

  const meta = ENGINES.find((e) => e.value === engine)!;
  const effectiveMode: VlmMode = meta.modes.includes(mode) ? mode : meta.modes[0];
  const downloaded =
    !!status &&
    (engine === 'sam3' ? status.engines.sam3.downloaded : engine === 'yoloe' ? status.engines.yoloe.downloaded : status.engines[engine].downloaded);
  const needsPack = !!pack && !pack.installed;
  const canRun = !!status && downloaded && !busy && (effectiveMode === 'exemplos' ? exampleTotal > 0 : promptList.length > 0);

  const setPrompt = (key: string, text: string) => {
    const next = { ...prompts, [key]: text };
    setPrompts(next);
    try {
      globalThis.localStorage?.setItem(PROMPTS_KEY, JSON.stringify(next));
    } catch {
      /* sem armazenamento local: só não lembra as descrições */
    }
  };

  const install = async () => {
    setBusy('pack');
    setError(null);
    try {
      await installPack(setProgress);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    } finally {
      setBusy(null);
    }
  };

  const downloadModel = async () => {
    if (engine === 'sam3') return;
    setBusy('model');
    setError(null);
    try {
      setStatus(await vlmDownload(engine as ModelName));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const run = async () => {
    setBusy('run');
    setError(null);
    try {
      const result = await vlmPredict({
        imageUri,
        engine,
        mode: effectiveMode,
        shape,
        conf: CONF[effectiveMode][sensitivity],
        sensitivity: DINO_SENS[sensitivity],
        prompts: effectiveMode === 'texto' ? promptList : undefined,
        examples:
          effectiveMode === 'exemplos'
            ? usable.filter((m) => labels.some((l) => l.key === m.label)).map((m) => ({ key: m.label, ...exampleBox(m, size) }))
            : undefined,
      });
      const fresh = detectionsToMarks(result.detections, marks, shape);
      if (__DEV__) console.info(`[vlm] ${result.engine}: ${result.detections.length} detecções, ${fresh.length} novas, ${result.ms} ms`);
      const added = onSuggestions(fresh);
      onClose();
      const secs = (result.ms / 1000).toFixed(1).replace('.', ',');
      onDone(
        added
          ? `IA (${meta.label}, ${secs} s): ${added} sugestão(ões). Aceite ou exclua cada uma, ou aceite todas no painel.`
          : 'A IA não encontrou nada novo. Aumente a sensibilidade, marque mais exemplos ou mude a descrição.',
        added ? 'success' : 'warning',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const pct = progress && progress.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;

  return (
    <Dialog
      visible={visible}
      onClose={onClose}
      title="Pré-anotar com IA"
      subtitle="Roda neste computador: a imagem não sai do aparelho. As sugestões ficam tracejadas até você aceitar."
      maxWidth={600}
      footer={
        <View className="flex-row justify-end gap-2">
          <Button label="Fechar" variant="neutral" onPress={onClose} />
          {status ? (
            <Button label={busy === 'run' ? 'Analisando...' : 'Pré-anotar'} icon={Sparkles} onPress={run} disabled={!canRun} loading={busy === 'run'} />
          ) : null}
        </View>
      }
    >
      <View className="gap-4">
        {needsPack && !progress ? (
          <View className="gap-2 rounded-[10px] border border-line-button p-3">
            <Text className="font-sans-semibold text-[14px] text-ink">Instalar a IA neste computador</Text>
            <Text className="font-sans text-[12px] leading-[17px] text-ink-muted">
              A IA não vem no instalador do app. Este passo baixa o pacote com os motores (cerca de 300 MB, uma vez só). Os modelos são baixados
              depois, só os que você escolher. Nada da imagem sai do computador.
            </Text>
            <Button label="Instalar IA" icon={HardDriveDownload} size="sm" onPress={install} disabled={!!busy} />
          </View>
        ) : null}

        {progress ? (
          <View className="gap-2">
            <Text className="font-sans-semibold text-[13px] text-ink">
              {PHASE[progress.phase]}
              {pct !== null ? ` · ${pct}% (${mb(progress.done)} de ${mb(progress.total)})` : '...'}
            </Text>
            <View className="h-2 overflow-hidden rounded-full bg-surface-alt">
              <View className="h-2 bg-primary" style={{ width: `${pct ?? 100}%`, opacity: pct === null ? 0.4 : 1 }} />
            </View>
          </View>
        ) : null}

        {!status && !error && !needsPack && !progress ? <ActivityIndicator /> : null}

        {status ? (
          <>
            <View className="gap-1.5">
              <Text className="font-sans-semibold text-[13px] text-ink">Modelo</Text>
              <Segmented
                value={engine}
                onChange={setEngine}
                options={ENGINES.map((e) => ({ value: e.value, label: e.label, disabled: e.value === 'sam3' && !status.engines.sam3.downloaded }))}
              />
              <Text className="font-sans text-[11px] leading-[15px] text-ink-muted">{meta.hint}</Text>
              {!status.engines.sam3.downloaded && engine !== 'sam3' ? (
                <Text className="font-sans text-[11px] leading-[15px] text-ink-muted">
                  SAM 3: os pesos exigem pedido em huggingface.co/facebook/sam3; copie o sam3.pt para {status.models_dir}.
                </Text>
              ) : null}
              {engine === 'dinov3' ? (
                <Text className="font-sans text-[11px] leading-[15px] text-amber-700">{status.engines.dinov3.note}</Text>
              ) : null}
              {!downloaded && engine !== 'sam3' ? (
                <Button
                  label={busy === 'model' ? 'Baixando modelo...' : `Baixar ${meta.label}${engine.startsWith('dino') ? ' (cerca de 170 MB)' : ' (cerca de 280 MB)'}`}
                  icon={Download}
                  variant="outline"
                  size="sm"
                  onPress={downloadModel}
                  loading={busy === 'model'}
                  disabled={!!busy}
                />
              ) : null}
            </View>

            <View className="gap-1.5">
              <Text className="font-sans-semibold text-[13px] text-ink">O que procurar</Text>
              <Segmented
                value={effectiveMode}
                onChange={setMode}
                options={[
                  { value: 'exemplos', label: 'Pelos meus exemplos', disabled: !meta.modes.includes('exemplos') },
                  { value: 'texto', label: 'Por descrição', disabled: !meta.modes.includes('texto') },
                ]}
              />
              {effectiveMode === 'exemplos' ? (
                <View className="gap-1">
                  {examplesByClass.map(({ label, count }) => (
                    <View key={label.key} className="flex-row items-center gap-2">
                      <LabelSwatch color={label.color} symbol={label.symbol} />
                      <Text className="flex-1 font-sans text-[13px] text-ink">{label.name}</Text>
                      <Text className={`font-sans text-[12px] ${count ? 'text-ink-muted' : 'text-amber-700'}`}>
                        {count ? `${count} exemplo(s)` : 'sem exemplo: não será procurada'}
                      </Text>
                    </View>
                  ))}
                  <Text className="font-sans text-[11px] leading-[15px] text-ink-muted">
                    Marque alguns objetos de cada classe (caixa ou polígono funcionam melhor que ponto). Marcar exemplos de mais de uma classe ajuda a IA a
                    separar uma da outra.
                  </Text>
                </View>
              ) : (
                <View className="gap-1.5">
                  {labels.map((l) => (
                    <View key={l.key} className="flex-row items-center gap-2">
                      <LabelSwatch color={l.color} symbol={l.symbol} />
                      <Text numberOfLines={1} className="w-[110px] font-sans text-[13px] text-ink">{l.name}</Text>
                      <TextInput
                        value={prompts[l.key] ?? ''}
                        onChangeText={(t) => setPrompt(l.key, t)}
                        placeholder="em inglês, ex.: brown cell nucleus"
                        className="min-h-9 flex-1 rounded-[8px] border border-line-button bg-white px-2.5 font-sans text-[13px] text-ink"
                      />
                    </View>
                  ))}
                  <Text className="font-sans text-[11px] leading-[15px] text-ink-muted">
                    Deixe em branco a classe que não deve ser procurada. Os modelos entendem melhor descrições em inglês.
                  </Text>
                </View>
              )}
            </View>

            <View className="flex-row gap-3">
              <View className="flex-1 gap-1.5">
                <Text className="font-sans-semibold text-[13px] text-ink">Formato</Text>
                <Segmented value={shape} onChange={setShape} options={[{ value: 'polygon', label: 'Polígono' }, { value: 'box', label: 'Caixa' }]} />
              </View>
              <View className="flex-1 gap-1.5">
                <Text className="font-sans-semibold text-[13px] text-ink">Sensibilidade</Text>
                <Segmented
                  value={sensitivity}
                  onChange={setSensitivity}
                  options={[{ value: 'baixa', label: 'Baixa' }, { value: 'media', label: 'Média' }, { value: 'alta', label: 'Alta' }]}
                />
              </View>
            </View>
            <Text className="font-sans text-[11px] text-ink-muted">
              Processando em: {status.device === 'cpu' ? 'processador (CPU)' : `placa de vídeo (${status.device})`}
              {shape === 'polygon' && engine.startsWith('dino') ? ' · o recorte com SAM leva alguns segundos na CPU' : ''}
            </Text>
          </>
        ) : null}

        {error ? <Text className="font-sans-semibold text-[13px] text-danger">{error}</Text> : null}
      </View>
    </Dialog>
  );
}
