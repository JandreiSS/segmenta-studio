import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Highlighter, RotateCcw } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Badge, Callout, KeyValue } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/Field';
import * as repo from '@/data/repo';
import { SlideView } from '@/features/anotacao/SlideView';
import { useHighlight } from '@/features/anotacao/useHighlight';
import { useImageUrl } from '@/features/anotacao/useImageUrl';
import { VersionHistoryDialog } from '@/features/anotacao/VersionHistoryDialog';
import { labelsOfImage, useAppStore } from '@/state/appStore';
import { useEditorStore } from '@/state/editorStore';
import { classRows, countByClass, totalOf } from '@/utils/classes';

// Análise finalizada em modo somente leitura (RF-24).
export default function FinalizedReadOnlyView() {
  const { imageId } = useLocalSearchParams<{ imageId: string }>();
  const { width } = useWindowDimensions();
  const image = useAppStore((s) => s.images.find((i) => i.id === imageId));
  const analysis = useAppStore((s) => s.analyses.find((a) => a.imageId === imageId && a.evaluatorId === s.currentUser?.id));
  const [historyOpen, setHistoryOpen] = useState(false);
  // "Destacar", a mesma preferência do editor.
  const [highlight, toggleHighlight] = useHighlight();
  const [askOpen, setAskOpen] = useState(false);
  const [reason, setReason] = useState('');
  const requestReevaluation = useAppStore((s) => s.requestReevaluation);
  const showToast = useAppStore((s) => s.showToast);
  const localMode = useAppStore((s) => s.localMode);
  // Classes do projeto: as do editor, se esta imagem acabou de ser aberta nele (R-24).
  const projectLabels = useAppStore((s) => labelsOfImage(s, imageId));
  const labels = useEditorStore((s) => (s.imageId === imageId ? s.labels : projectLabels));

  const imageUri = useImageUrl(imageId, image?.imageUrl);

  useEffect(() => {
    if (imageId) useAppStore.getState().setLastAnnotationImage(imageId);
  }, [imageId]);

  const analysisId = analysis?.id;
  const needsHistory = !!analysisId && !analysis?.history.length;
  useEffect(() => {
    if (!needsHistory || !analysisId || localMode) return;
    repo
      .loadHistory(analysisId)
      .then((history) =>
        useAppStore.setState((s) => ({ analyses: s.analyses.map((a) => (a.id === analysisId ? { ...a, history } : a)) })),
      )
      .catch(() => undefined);
  }, [needsHistory, analysisId, localMode]);

  if (!image || !analysis) return <Redirect href="/avaliador" />;
  if (analysis.status !== 'finalizada') return <Redirect href={`/avaliador/anotacao/${image.id}`} />;

  const counts = analysis.history[0]?.classCounts ?? countByClass(analysis.marks);
  const wide = width >= 1024;

  const info = (
    <View className="gap-5">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans-black text-[20px] text-ink">{image.code}</Text>
        <Badge label={analysis.reevaluated ? 'Finalizada · reavaliada' : 'Finalizada'} tone="primary" dot="solid" />
      </View>

      <Text className="font-sans text-[13px] text-ink-muted">
        {image.batchName} · {image.organ}
      </Text>

      <View className="gap-1 rounded-[12px] border border-line bg-surface-subtle p-4">
        <Text className="font-sans-semibold text-[12px] text-ink-muted">Marcações finais</Text>
        <Text className="font-sans-black text-[30px] leading-[34px] text-ink">{totalOf(counts)}</Text>
      </View>

      <View>
        {classRows(labels, counts).map(({ label, count }) => (
          <KeyValue key={label.key} label={label.name} value={count} bordered />
        ))}
      </View>

      {/* R-30: o avaliador não reabre sozinho; pede ao gestor do projeto */}
      {analysis.reevaluation?.status === 'pendente' ? (
        <Callout tone="info" icon={RotateCcw} title="Reavaliação pedida">
          Aguardando a decisão do gestor: “{analysis.reevaluation.reason}”
        </Callout>
      ) : analysis.reevaluation?.status === 'recusado' ? (
        <Callout tone="warning" icon={RotateCcw} title="Pedido de reavaliação recusado">
          {analysis.reevaluation.decisionNote ?? 'O gestor manteve a análise finalizada.'}
        </Callout>
      ) : null}
      {/* Uso local: a pessoa reabre a própria análise (vira uma versão "reabertura"). */}
      {localMode ? (
        <Button
          label="Reabrir para editar"
          variant="outline"
          icon={RotateCcw}
          onPress={async () => {
            const res = await useAppStore.getState().reopenLocalAnalysis(analysis.id);
            if (!res.ok) showToast(res.error, 'warning');
            else router.replace(`/avaliador/anotacao/${image.id}`);
          }}
        />
      ) : null}
      {!localMode && image.status !== 'validada' && analysis.reevaluation?.status !== 'pendente' ? (
        <Button label="Pedir reavaliação" variant="outline" icon={RotateCcw} onPress={() => setAskOpen(true)} />
      ) : null}

      <View className="gap-1.5">
        <Text className="font-sans-semibold text-[13px] text-ink">Observação</Text>
        <View className="rounded-[10px] border border-line bg-surface-subtle p-3">
          <Text className="font-sans text-[13px] italic text-ink-muted">
            “{analysis.observation || 'Sem observações registradas.'}”
          </Text>
        </View>
      </View>

      <View className="gap-1">
        <Text className="font-sans text-[12px] text-ink-muted">
          Enviada em {analysis.finalizedAt ? new Date(analysis.finalizedAt).toLocaleString('pt-BR') : '—'}
        </Text>
        <Text numberOfLines={1} className="font-mono text-[11px] text-ink-subtle">
          SHA-256: {analysis.hashSHA256}
        </Text>
      </View>

      <View className="gap-2.5 border-t border-line-soft pt-4">
        <Button label="Histórico de versões" variant="outline" className="w-full" onPress={() => setHistoryOpen(true)} />
        <Button label={localMode ? 'Voltar para o projeto' : 'Voltar para minha fila'} className="w-full" onPress={() => router.replace(localMode ? `/local/${image.batchId}` : '/avaliador')} />
      </View>
    </View>
  );

  return (
    <View className={`flex-1 bg-surface-canvas ${wide ? 'flex-row' : ''}`}>
      <View className={`relative items-center justify-center p-4 ${wide ? 'flex-1' : 'h-80'}`}>
        <View className="relative h-full w-full overflow-hidden rounded-[12px]">
          <SlideView
            uri={imageUri ?? image.imageUrl}
            imageWidth={image.width}
            imageHeight={image.height}
            layers={[{ marks: analysis.marks }]}
            labels={labels}
            highlight={highlight}
            className="flex-1 bg-surface-canvas"
          />
        </View>
        <View className="absolute left-6 top-5 rounded-full bg-black/55 px-3.5 py-1.5">
          <Text className="font-sans-semibold text-[12px] text-white">
            Amostra {image.code} · Somente leitura ({analysis.marks.length} marcações)
          </Text>
        </View>
        <Pressable
          onPress={toggleHighlight}
          accessibilityRole="switch"
          accessibilityState={{ checked: highlight }}
          accessibilityLabel="Destacar as marcações"
          className={`absolute right-6 top-5 flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 ${
            highlight ? 'bg-yellow-400' : 'bg-black/55 web:hover:bg-black/70'
          }`}
        >
          <Highlighter size={14} color={highlight ? '#0a0a0a' : '#ffffff'} />
          <Text className={`font-sans-semibold text-[12px] ${highlight ? 'text-ink' : 'text-white'}`}>Destacar</Text>
        </Pressable>
      </View>

      {wide ? (
        <ScrollView className="w-[320px] flex-none border-l border-line bg-white" contentContainerClassName="p-6">
          {info}
        </ScrollView>
      ) : (
        <ScrollView className="flex-1 bg-white" contentContainerClassName="p-6">
          {info}
        </ScrollView>
      )}

      <Dialog
        visible={askOpen}
        onClose={() => setAskOpen(false)}
        title="Pedir reavaliação"
        subtitle="O gestor do projeto decide. A versão finalizada fica guardada."
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setAskOpen(false)} />
            <Button
              label="Enviar pedido"
              disabled={reason.trim().length < 10}
              onPress={async () => {
                const result = await requestReevaluation(analysis.id, reason);
                if (!result.ok) {
                  showToast(result.error);
                  return;
                }
                showToast('Pedido enviado ao gestor do projeto.');
                setAskOpen(false);
                setReason('');
              }}
            />
          </>
        }
      >
        <TextField label="Motivo" value={reason} onChangeText={setReason} multiline placeholder="O que precisa ser revisto nesta análise" />
      </Dialog>

      <VersionHistoryDialog
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        history={analysis.history}
        canRestore={false}
        onRestore={async () => false}
        labels={labels}
        image={{ uri: imageUri ?? image.imageUrl, width: image.width, height: image.height }}
      />
    </View>
  );
}
