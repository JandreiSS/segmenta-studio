import { Image } from 'expo-image';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Archive, Expand, PencilLine, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { BackLink } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/Button';
import { Badge, Callout, Card, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented, TextField } from '@/components/ui/Field';
import { Grid } from '@/components/ui/Grid';
import { Screen } from '@/components/ui/Screen';
import { useManagerScope } from '@/features/gestor/useManagerScope';
import { useAppStore } from '@/state/appStore';
import type { ImageItem } from '@/types';
import { useSubmitOnce } from '@/utils/submitGuard';

const STATUS_LABEL: Record<ImageItem['status'], string> = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  pronta_para_validacao: 'Pronta para validação',
  validada: 'Validada',
};

// Imagens do lote: o gestor vê cada imagem, edita órgão e aumento e retira (com motivo)
// as que não devem entrar no estudo. Retirar não apaga nada e só vale antes de alguém
// começar a analisar; as análises pendentes são canceladas.
export default function BatchImagesScreen() {
  const { batchId } = useLocalSearchParams<{ batchId: string }>();
  const { batches, images } = useManagerScope();
  const updateImageMetadata = useAppStore((s) => s.updateImageMetadata);
  const withdrawImage = useAppStore((s) => s.withdrawImage);
  const adminDeleteImage = useAppStore((s) => s.adminDeleteImage);
  const isAdmin = useAppStore((s) => !!s.currentUser?.roles.includes('Admin'));
  const showToast = useAppStore((s) => s.showToast);

  const [filter, setFilter] = useState<'ativas' | 'retiradas'>('ativas');
  const [zoomed, setZoomed] = useState<ImageItem | null>(null);
  const [editing, setEditing] = useState<ImageItem | null>(null);
  const [organ, setOrgan] = useState('');
  const [magnification, setMagnification] = useState('');
  const [withdrawing, setWithdrawing] = useState<ImageItem | null>(null);
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState<ImageItem | null>(null);

  const batch = batches.find((b) => b.id === batchId);
  const all = images.filter((i) => i.batchId === batchId);
  const active = all.filter((i) => !i.withdrawnAt);
  const withdrawn = all.filter((i) => i.withdrawnAt);
  const shown = filter === 'ativas' ? active : withdrawn;

  const { submit: saveEdit, pending: savingEdit } = useSubmitOnce(async () => {
    if (!editing) return;
    const result = await updateImageMetadata(editing.id, organ, magnification);
    if (!result.ok) return showToast(result.error);
    showToast(`Dados salvos: ${editing.code}.`);
    setEditing(null);
  });

  // Só o admin: a imagem sai por inteiro, com as análises e o arquivo no R2.
  const { submit: confirmDelete, pending: deletingBusy } = useSubmitOnce(async () => {
    if (!deleting) return;
    const result = await adminDeleteImage(deleting.id);
    if (!result.ok) return showToast(result.error);
    showToast(
      result.filesFailed
        ? `Imagem excluída: ${result.code}. O arquivo não saiu do armazenamento; ele só ocupa espaço.`
        : `Imagem excluída: ${result.code}.`,
    );
    setDeleting(null);
  });

  const { submit: confirmWithdraw, pending: withdrawingBusy } = useSubmitOnce(async () => {
    if (!withdrawing) return;
    const result = await withdrawImage(withdrawing.id, reason);
    if (!result.ok) return showToast(result.error, 'warning');
    showToast(
      result.cancelled
        ? `Imagem retirada: ${withdrawing.code}. ${result.cancelled} análise(s) pendente(s) cancelada(s).`
        : `Imagem retirada: ${withdrawing.code}.`,
    );
    setWithdrawing(null);
    setReason('');
  });

  if (!batch) return <Redirect href="/gestor/lotes" />;

  return (
    <Screen maxWidth={1160}>
      <View className="gap-4">
        <BackLink label="Voltar para os lotes" onPress={() => router.replace('/gestor/lotes')} />
        <PageHeader
          title={batch.name}
          description={`${active.length} imagem(ns) no lote · N = ${batch.evaluatorsPerImage} avaliadores por imagem`}
        />
      </View>

      <View className="mb-6 flex-row">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'ativas', label: 'No lote', count: active.length },
            { value: 'retiradas', label: 'Retiradas', count: withdrawn.length },
          ]}
        />
      </View>

      {shown.length ? (
        <Grid cols={{ base: 1, sm: 2, lg: 3 }} gap={20}>
          {shown.map((img) => {
            const canWithdraw = !img.withdrawnAt && (img.status === 'pendente');
            return (
              <Card key={img.id} className={`overflow-hidden p-0 ${img.withdrawnAt ? 'opacity-70' : ''}`}>
                <Pressable onPress={() => setZoomed(img)} accessibilityRole="button" accessibilityLabel={`Ampliar ${img.code}`}>
                  <View className="h-[170px] w-full bg-surface-canvas">
                    {img.imageUrl ? (
                      <Image source={{ uri: img.imageUrl }} contentFit="cover" cachePolicy="none" style={{ width: '100%', height: '100%' }} />
                    ) : null}
                  </View>
                </Pressable>
                <View className="gap-3 p-5">
                  <View className="flex-row flex-wrap items-center justify-between gap-2">
                    <Text className="font-sans-black text-[18px] text-ink">{img.code}</Text>
                    {img.withdrawnAt ? <Badge label="Retirada" tone="dab" /> : <Badge label={STATUS_LABEL[img.status]} tone="neutral" />}
                  </View>
                  <Text className="font-sans text-[13px] text-ink-muted">
                    {img.organ} · {img.opticalMagnification}
                  </Text>
                  <Text className="font-sans text-[13px] text-ink-muted">
                    {img.assignedEvaluatorIds.length} de {img.requiredEvaluatorsCount} avaliador(es) atribuído(s)
                  </Text>
                  {img.withdrawnAt ? (
                    <Text className="font-sans text-[13px] italic text-ink-muted">“{img.withdrawReason}”</Text>
                  ) : (
                    <View className="flex-row flex-wrap gap-2 pt-1">
                      <Button label="Ampliar" variant="neutral" size="sm" icon={Expand} onPress={() => setZoomed(img)} />
                      <Button
                        label="Editar dados"
                        variant="outline"
                        size="sm"
                        icon={PencilLine}
                        onPress={() => {
                          setEditing(img);
                          setOrgan(img.organ === 'Não informado' ? '' : img.organ);
                          setMagnification(img.opticalMagnification === '—' ? '' : img.opticalMagnification);
                        }}
                      />
                      {canWithdraw ? (
                        <Button label="Retirar" variant="neutral" size="sm" icon={Archive} onPress={() => setWithdrawing(img)} />
                      ) : null}
                    </View>
                  )}
                  {isAdmin ? (
                    <View className="flex-row pt-1">
                      <Button label="Excluir" variant="danger" size="sm" icon={Trash2} onPress={() => setDeleting(img)} />
                    </View>
                  ) : null}
                </View>
              </Card>
            );
          })}
        </Grid>
      ) : (
        <Text className="py-10 text-center font-sans text-[14px] text-ink-muted">
          {filter === 'ativas' ? 'Nenhuma imagem neste lote.' : 'Nenhuma imagem retirada.'}
        </Text>
      )}

      <Dialog visible={!!zoomed} onClose={() => setZoomed(null)} title={zoomed?.code ?? ""} subtitle={zoomed ? `${zoomed.organ} · ${zoomed.opticalMagnification}` : undefined} maxWidth={960}
        footer={<Button label="Fechar" variant="neutral" onPress={() => setZoomed(null)} />}>
        {zoomed?.imageUrl ? (
          <View className="h-[520px] w-full overflow-hidden rounded-[12px] bg-surface-canvas">
            <Image source={{ uri: zoomed.imageUrl }} contentFit="contain" cachePolicy="none" style={{ width: '100%', height: '100%' }} />
          </View>
        ) : null}
      </Dialog>

      <Dialog
        visible={!!editing}
        onClose={() => setEditing(null)}
        title="Editar dados da imagem"
        subtitle={editing?.code}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setEditing(null)} />
            <Button label="Salvar" onPress={saveEdit} loading={savingEdit} />
          </>
        }
      >
        <TextField label="Órgão / material" optional="opcional" value={organ} onChangeText={setOrgan} maxLength={160} placeholder="Ex.: Mama" />
        <TextField label="Aumento óptico" optional="opcional" value={magnification} onChangeText={setMagnification} maxLength={40} placeholder="Ex.: 40x" />
        <Text className="font-sans text-[13px] text-ink-muted">A mudança fica no registro de atividades, com o antes e o depois.</Text>
      </Dialog>

      <Dialog
        visible={!!withdrawing}
        onClose={() => setWithdrawing(null)}
        title="Retirar imagem do lote"
        subtitle={withdrawing?.code}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setWithdrawing(null)} />
            <Button label="Retirar" onPress={confirmWithdraw} loading={withdrawingBusy} disabled={reason.trim().length < 10} />
          </>
        }
      >
        <TextField label="Motivo" value={reason} onChangeText={setReason} multiline placeholder="Ex.: imagem fora de foco, arquivo errado" />
        <Callout tone="warning" icon={Archive} title="Nada é apagado">
          A imagem sai do estudo e não recebe mais atribuições. Se ela já foi atribuída, as análises pendentes são canceladas e
          somem da fila dos avaliadores. Só dá para retirar enquanto ninguém começou a analisar.
        </Callout>
      </Dialog>

      <Dialog
        visible={!!deleting}
        onClose={() => setDeleting(null)}
        title="Excluir imagem"
        subtitle={deleting?.code}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setDeleting(null)} />
            <Button label="Excluir de vez" variant="danger" icon={Trash2} onPress={confirmDelete} loading={deletingBusy} />
          </>
        }
      >
        <Callout tone="danger" icon={Trash2} title="Não dá para desfazer">
          {`A imagem sai do Segmenta e do armazenamento, junto com ${
            deleting?.assignedEvaluatorIds.length ?? 0
          } análise(s), as versões salvas e a validação. A exclusão fica registrada no log. Imagens do Google Drive continuam no Drive de quem criou o projeto.`}
        </Callout>
      </Dialog>
    </Screen>
  );
}
