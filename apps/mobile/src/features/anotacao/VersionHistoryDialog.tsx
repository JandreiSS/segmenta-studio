import { AlertTriangle } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Badge, Callout, KeyValue } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { SlideView } from '@/features/anotacao/SlideView';
import { diffVersions } from '@/features/anotacao/versionDiff';
import type { AnalysisVersion } from '@/types';
import { classRows, DEFAULT_LABELS, labelOf, type ProjectLabel, totalOf } from '@/utils/classes';

const DIFF_COLORS = { added: '#16a34a', removed: '#dc2626', relabeled: '#d97706' };
const KIND_LABEL: Record<NonNullable<AnalysisVersion['kind']>, string> = {
  autosave: 'Salva', manual: 'Salva', finalizacao: 'Finalização', restauracao: 'Restauração', reabertura: 'Reabertura',
};

/**
 * Histórico de versões (RF-34) no padrão do Dialog 14:4685 do Figma.
 * Restaurar a versão k cria uma versão NOVA igual a k e mantém as posteriores no histórico.
 */
export function VersionHistoryDialog({
  visible,
  onClose,
  history,
  canRestore,
  onRestore,
  labels = DEFAULT_LABELS,
  image,
  compareFinalizations,
}: {
  visible: boolean;
  onClose: () => void;
  history: AnalysisVersion[];
  canRestore: boolean;
  onRestore: (versionNumber: number) => Promise<boolean>;
  /** Classes do projeto (R-24). */
  labels?: ProjectLabel[];
  /** Lâmina para desenhar a versão (R-29). */
  image?: { uri: string; width: number; height: number };
  /** R-30: abre já comparando a finalização de antes com a de depois da reavaliação. */
  compareFinalizations?: boolean;
}) {
  const [preview, setPreview] = useState<AnalysisVersion | null>(null);
  // R-29: comparar a versão `newer` com uma anterior (por padrão, a imediatamente anterior).
  // R-30: com compareFinalizations, já abre na finalização de antes x a de depois.
  const [compare, setCompare] = useState<{ newer: AnalysisVersion; olderNumber: number } | null>(() => {
    if (!compareFinalizations) return null;
    const finals = history.filter((h) => h.kind === 'finalizacao').sort((a, b) => b.versionNumber - a.versionNumber);
    return finals.length >= 2 ? { newer: finals[0], olderNumber: finals[1].versionNumber } : null;
  });
  const [toRestore, setToRestore] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (toRestore === null) return;
    setBusy(true);
    const ok = await onRestore(toRestore);
    setBusy(false);
    setToRestore(null);
    if (ok) onClose();
  };

  return (
    <>
      <Dialog
        visible={visible && !preview && !compare}
        onClose={onClose}
        title="Histórico de versões"
        subtitle="Cada versão salva fica registrada e não pode ser alterada."
        maxWidth={680}
        footer={<Button label="Fechar" variant="neutral" onPress={onClose} />}
      >
        {history.length === 0 ? (
          <Text className="py-8 text-center font-sans text-[14px] text-ink-muted">Nenhuma versão salva ainda.</Text>
        ) : (
          history.map((v, idx) => {
            const current = idx === 0;
            return (
              <View
                key={v.versionNumber}
                className={`gap-3.5 rounded-[14px] border p-5 ${
                  current ? 'border-primary bg-primary-subtle' : 'border-line-card bg-white'
                }`}
              >
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <View className="flex-row items-center gap-2.5">
                    <Text className="font-sans-black text-[16px] text-ink">Versão {v.versionNumber}</Text>
                    {current ? <Badge label="Atual" tone="primary" /> : null}
                    {v.kind ? <Badge label={KIND_LABEL[v.kind]} tone={v.kind === 'reabertura' ? 'dab' : 'neutral'} /> : null}
                  </View>
                  <Text className="font-sans text-[13px] text-ink-muted">{new Date(v.createdAt).toLocaleString('pt-BR')}</Text>
                </View>

                <View className="flex-row flex-wrap gap-x-8 gap-y-2">
                  {classRows(labels, v.classCounts).map(({ label, count }) => (
                    <View key={label.key} className="gap-0.5">
                      <Text numberOfLines={1} className="font-sans text-[12px] text-ink-muted">{label.name}</Text>
                      <Text className="font-sans-bold text-[15px] text-ink">{count}</Text>
                    </View>
                  ))}
                  <View className="gap-0.5">
                    <Text className="font-sans text-[12px] text-ink-muted">Total</Text>
                    <Text className="font-sans-black text-[15px] text-ink">{totalOf(v.classCounts)}</Text>
                  </View>
                </View>

                {v.observation ? (
                  <Text numberOfLines={1} className="font-sans text-[13px] italic text-ink-muted">
                    “{v.observation}”
                  </Text>
                ) : null}

                <View className="flex-row flex-wrap justify-end gap-2 border-t border-line-soft pt-3">
                  <Button label={image ? 'Ver sobre a imagem' : 'Ver detalhes'} variant="neutral" size="sm" onPress={() => setPreview(v)} />
                  {idx < history.length - 1 ? (
                    <Button
                      label="Comparar"
                      variant="neutral"
                      size="sm"
                      onPress={() => setCompare({ newer: v, olderNumber: history[idx + 1].versionNumber })}
                    />
                  ) : null}
                  {!current && canRestore ? (
                    <Button label="Restaurar" variant="outline" size="sm" onPress={() => setToRestore(v.versionNumber)} />
                  ) : null}
                </View>

                {toRestore === v.versionNumber ? (
                  <Callout tone="warning" icon={AlertTriangle} title={`Restaurar a versão ${v.versionNumber}?`}>
                    <View className="gap-3">
                      <Text className="font-sans text-[13px] leading-5 text-amber-900">
                        A restauração cria uma nova versão com os dados da versão {v.versionNumber}, mantendo todas as anteriores no histórico.
                      </Text>
                      <View className="flex-row justify-end gap-2">
                        <Button label="Cancelar" variant="neutral" size="sm" onPress={() => setToRestore(null)} />
                        <Button label={`Confirmar restauração`} size="sm" loading={busy} onPress={confirm} />
                      </View>
                    </View>
                  </Callout>
                ) : null}
              </View>
            );
          })
        )}
      </Dialog>

      <Dialog
        visible={!!preview}
        onClose={() => setPreview(null)}
        title={`Versão ${preview?.versionNumber ?? ''}`}
        subtitle={preview ? new Date(preview.createdAt).toLocaleString('pt-BR') : undefined}
        footer={<Button label="Fechar" variant="neutral" onPress={() => setPreview(null)} />}
      >
        {preview ? (
          <View className="gap-1">
            {image ? (
              <View className="mb-3 h-[300px] overflow-hidden rounded-[12px]">
                <SlideView uri={image.uri} imageWidth={image.width} imageHeight={image.height} layers={[{ marks: preview.marks }]} labels={labels} className="flex-1 bg-surface-canvas" />
              </View>
            ) : null}
            {classRows(labels, preview.classCounts).map(({ label, count }) => (
              <KeyValue key={label.key} label={label.name} value={count} bordered />
            ))}
            <KeyValue label="Total de marcações" value={preview.marks.length} bordered />
            <KeyValue label="Dispositivo" value={preview.savedBy} />
            <Text className="mt-3 font-sans text-[13px] text-ink-muted">
              Observação: “{preview.observation || 'Sem observações'}”
            </Text>
          </View>
        ) : null}
      </Dialog>

      <CompareDialog
        compare={compare}
        history={history}
        labels={labels}
        image={image}
        onChangeOlder={(olderNumber) => compare && setCompare({ ...compare, olderNumber })}
        onClose={() => setCompare(null)}
      />
    </>
  );
}

/** R-29: as diferenças entre duas versões, sobre a imagem e em lista. */
function CompareDialog({
  compare,
  history,
  labels,
  image,
  onChangeOlder,
  onClose,
}: {
  compare: { newer: AnalysisVersion; olderNumber: number } | null;
  history: AnalysisVersion[];
  labels: ProjectLabel[];
  image?: { uri: string; width: number; height: number };
  onChangeOlder: (versionNumber: number) => void;
  onClose: () => void;
}) {
  const newer = compare?.newer;
  const older = history.find((h) => h.versionNumber === compare?.olderNumber);
  const diff = newer && older ? diffVersions(older.marks, newer.marks) : null;
  const choices = newer ? history.filter((h) => h.versionNumber < newer.versionNumber) : [];
  const name = (key: string) => labelOf(labels, key).name;

  return (
    <Dialog
      visible={!!compare}
      onClose={onClose}
      title={newer && older ? `Versão ${older.versionNumber} → versão ${newer.versionNumber}` : 'Comparar versões'}
      subtitle="Marcações casadas pelo identificador de cada uma."
      maxWidth={760}
      footer={<Button label="Fechar" variant="neutral" onPress={onClose} />}
    >
      {newer && older && diff ? (
        <View className="gap-4">
          <Select
            label="Comparar com a versão"
            value={String(older.versionNumber)}
            onChange={(v) => onChangeOlder(Number(v))}
            options={choices.map((h) => ({ value: String(h.versionNumber), label: `Versão ${h.versionNumber}`, description: new Date(h.createdAt).toLocaleString('pt-BR') }))}
          />
          {image ? (
            <View className="h-[320px] overflow-hidden rounded-[12px]">
              <SlideView
                uri={image.uri}
                imageWidth={image.width}
                imageHeight={image.height}
                labels={labels}
                className="flex-1 bg-surface-canvas"
                layers={[
                  { marks: diff.removed, tint: DIFF_COLORS.removed },
                  { marks: diff.added, tint: DIFF_COLORS.added },
                  { marks: diff.relabeled.map((r) => r.mark), tint: DIFF_COLORS.relabeled },
                ]}
              />
            </View>
          ) : null}
          <View className="flex-row flex-wrap gap-x-8 gap-y-2">
            <DiffStat color={DIFF_COLORS.added} label="Adicionadas" value={diff.added.length} />
            <DiffStat color={DIFF_COLORS.removed} label="Removidas" value={diff.removed.length} />
            <DiffStat color={DIFF_COLORS.relabeled} label="Classe trocada" value={diff.relabeled.length} />
            <DiffStat label="Movidas" value={diff.moved.length} />
            <DiffStat label="Iguais" value={diff.unchanged} />
          </View>
          {diff.relabeled.length ? (
            <View className="gap-1">
              {diff.relabeled.slice(0, 12).map((r) => (
                <Text key={r.mark.id} className="font-sans text-[13px] text-ink-muted">
                  {name(r.from)} → {name(r.to)}
                </Text>
              ))}
              {diff.relabeled.length > 12 ? (
                <Text className="font-sans text-[13px] text-ink-subtle">e mais {diff.relabeled.length - 12}…</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </Dialog>
  );
}

function DiffStat({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <View className="gap-0.5">
      <View className="flex-row items-center gap-1.5">
        {color ? <View style={{ backgroundColor: color }} className="h-2.5 w-2.5 rounded-full" /> : null}
        <Text className="font-sans text-[12px] text-ink-muted">{label}</Text>
      </View>
      <Text className="font-sans-black text-[16px] text-ink">{value}</Text>
    </View>
  );
}
