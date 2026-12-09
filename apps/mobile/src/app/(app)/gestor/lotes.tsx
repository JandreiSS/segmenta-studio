import { router } from 'expo-router';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { AlertTriangle, CheckCircle2, ExternalLink, FileImage, FolderOpen, Layers, RefreshCw, Upload } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout, Card, EmptyState, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/Field';
import { Grid } from '@/components/ui/Grid';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { env } from '@/config/env';
import type { DriveSyncPreview, DriveSyncResult } from '@/data/repo';
import { ProjectPicker, useManagerScope } from '@/features/gestor/useManagerScope';
import { AnnotationImportPanel, ClassMappingFields } from '@/features/importacao/AnnotationImportPanel';
import { type AnnotationImport, preAnnotationFor } from '@/features/importacao/annotationImportState';
import { type FileMetadataReport, inspectAssets } from '@/services/cloudflare';
import { pickImages } from '@/services/files';
import { type UploadSummary, useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import { defaultMapping, type ImportMode } from '@/utils/annotationImport';
import { DEFAULT_LABELS, sortLabels } from '@/utils/classes';
import { driveFolderUrl } from '@/utils/drive';
import { newRequestId, useSubmitOnce } from '@/utils/submitGuard';

// Lotes e upload (RF-08, RF-09, RF-11, RF-29, RNV-07).
export default function BatchesAndImagesScreen() {
  const { project, batches, images } = useManagerScope();
  const createBatch = useAppStore((s) => s.createBatch);
  const createDriveBatch = useAppStore((s) => s.createDriveBatch);
  const syncDriveBatch = useAppStore((s) => s.syncDriveBatch);
  const previewDriveBatch = useAppStore((s) => s.previewDriveBatch);
  // Pasta com anotações prontas: antes de sincronizar, o gestor liga as classes.
  const [drivePreview, setDrivePreview] = useState<{
    batchId: string; batchName: string; preview: DriveSyncPreview; mapping: Record<string, string | null>; mode: ImportMode;
  } | null>(null);
  // Projeto do Google Drive: o lote é uma pasta pública do Drive do gestor.
  const drive = project?.storage === 'drive';
  // Escolha feita na criação do projeto: manter ou remover os metadados das imagens.
  const keepMetadata = project?.keepMetadata === true;
  const [folderLink, setFolderLink] = useState('');
  const [syncing, setSyncing] = useState<string | null>(null);
  const [syncReport, setSyncReport] = useState<{ batch: string; report: DriveSyncResult } | null>(null);
  const uploadImages = useAppStore((s) => s.uploadImages);
  const showToast = useAppStore((s) => s.showToast);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [n, setN] = useState('3');
  const [description, setDescription] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [targetBatch, setTargetBatch] = useState<string | null>(null);
  const [picked, setPicked] = useState<DocumentPickerAsset[]>([]);
  const [reports, setReports] = useState<FileMetadataReport[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [summary, setSummary] = useState<UploadSummary | null>(null);
  const [annotations, setAnnotations] = useState<AnnotationImport | null>(null);
  const labels = useAppStore((s) => (project && s.labelsByProject[project.id]) || DEFAULT_LABELS);
  const activeLabels = sortLabels(labels).filter((l) => l.isActive);

  const batchId = targetBatch ?? batches[0]?.id ?? null;

  const openCreate = () => {
    setRequestId(newRequestId());
    setCreateOpen(true);
  };

  const { submit: submitBatch, pending: creatingBatch } = useSubmitOnce(async () => {
    if (!project) return;
    const result = drive
      ? await createDriveBatch(project.id, name, folderLink, Number.parseInt(n, 10) || 0, requestId)
      : await createBatch(project.id, name, Number.parseInt(n, 10) || 0, description, requestId);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(drive ? `Lote criado: ${name.trim()}. Clique em "Sincronizar com o Drive" para trazer as imagens.` : `Lote criado: ${name.trim()} já está na lista.`);
    setCreateOpen(false);
    setName('');
    setN('3');
    setDescription('');
    setFolderLink('');
  });

  const sync = async (batchId: string, batchName: string) => {
    setSyncing(batchId);
    const prev = await previewDriveBatch(batchId);
    if (prev.ok && prev.preview.matched > 0) {
      setSyncing(null);
      const p = prev.preview;
      setDrivePreview({ batchId, batchName, preview: p, mapping: defaultMapping(p.classes, activeLabels), mode: 'caixas' });
      return;
    }
    await runSync(batchId, batchName);
  };

  const runSync = async (batchId: string, batchName: string, annotations?: { mapping: Record<string, string | null>; mode: ImportMode }) => {
    setDrivePreview(null);
    setSyncing(batchId);
    const result = await syncDriveBatch(batchId, annotations);
    setSyncing(null);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    setSyncReport({ batch: batchName, report: result.report });
    const r = result.report;
    const problems = r.duplicates.length + r.rejected.length;
    showToast(
      `${r.imported.length} imagem(ns) nova(s)${r.already ? `, ${r.already} já estavam no lote` : ''}${r.pre_annotated ? `, ${r.pre_annotated} com pré-anotação` : ''}${problems ? `, ${problems} com aviso` : ''}.`,
      problems ? 'warning' : 'success',
    );
  };

  const openUpload = (id?: string) => {
    setTargetBatch(id ?? batchId);
    setPicked([]);
    setReports([]);
    setSummary(null);
    setAnnotations(null);
    setUploadOpen(true);
  };

  const choose = async () => {
    const assets = await pickImages();
    if (!assets.length) return;
    setSummary(null);
    setPicked(assets);
    setProgress('Lendo metadados...');
    setReports(await inspectAssets(assets)); // aviso de metadados ANTES de enviar (RNV-07)
    setProgress(null);
  };

  const upload = async () => {
    if (!batchId || !picked.length) return;
    const result = await uploadImages(batchId, picked, setProgress, annotations ? (name) => preAnnotationFor(annotations, name) : undefined);
    setSummary(result);
    setPicked([]);
    setAnnotations(null);
    setReports([]);
    setProgress(null);
    // Duplicadas ou recusadas: alerta amarelo, não "concluído" (nem tudo entrou).
    const problems = result.duplicates.length + result.rejected.length;
    showToast(
      problems
        ? `Upload com avisos: ${result.uploaded.length} enviada(s), ${result.duplicates.length} duplicada(s), ${result.rejected.length} recusada(s).`
        : `Upload concluído: ${result.uploaded.length} enviada(s).`,
      problems ? 'warning' : 'success',
    );
  };

  const withMetadata = reports.filter((r) => r.findings.length);

  return (
    <Screen maxWidth={1240}>
      <PageHeader
        title="Lotes"
        description="Gerencie os lotes e as imagens do projeto."
        actions={
          <>
            <ProjectPicker />
            {!drive ? <Button label="Upload de imagens" variant="outline" disabled={!batches.length} onPress={() => openUpload()} /> : null}
            <Button label="Novo lote" disabled={!project} onPress={openCreate} />
          </>
        }
      />

      {batches.length === 0 ? (
        <EmptyState
          icon={FileImage}
          title="Nenhum lote neste projeto"
          description={
            drive
              ? 'Crie um lote com o link de uma pasta do seu Google Drive e defina quantos avaliadores cada imagem recebe (N).'
              : 'Crie um lote, defina quantos avaliadores cada imagem recebe (N) e envie as imagens.'
          }
        />
      ) : (
        <Grid cols={{ base: 1, md: 2, lg: 3 }} gap={24}>
          {batches.map((b) => {
            const count = images.filter((i) => i.batchId === b.id).length;
            return (
              <Card key={b.id} className="h-full justify-between gap-6 p-7">
                <View className="gap-6">
                  <View className="flex-row items-center gap-3.5">
                    <Layers size={26} color={colors.primary} />
                    <View className="flex-1 gap-1">
                      <Text numberOfLines={1} className="font-sans-black text-[22px] leading-[26.4px] tracking-[-0.44px] text-ink">
                        {b.name}
                      </Text>
                      <Text numberOfLines={2} className="font-sans text-[14px] leading-[21px] text-ink-muted">
                        {b.description || 'Sem descrição.'}
                      </Text>
                    </View>
                  </View>

                  <View className="gap-5 border-t border-line pt-6">
                    <View className="flex-row gap-4">
                      <View className="flex-1 gap-1.5">
                        <Text className="font-sans-semibold text-[13px] text-ink-muted">Avaliadores por imagem</Text>
                        <Text className="font-sans-black text-[22px] text-ink">{b.evaluatorsPerImage}</Text>
                      </View>
                      <View className="flex-1 gap-1.5">
                        <Text className="font-sans-semibold text-[13px] text-ink-muted">Imagens</Text>
                        <Text className="font-sans-black text-[22px] text-ink">{count}</Text>
                      </View>
                    </View>
                    <View className="flex-row gap-4">
                      <View className="flex-1 gap-1.5">
                        <Text className="font-sans-semibold text-[13px] text-ink-muted">Criado em</Text>
                        <Text className="font-sans-bold text-[16px] text-ink">
                          {new Date(b.createdAt).toLocaleDateString('pt-BR')}
                        </Text>
                      </View>
                      <View className="flex-1 gap-1.5">
                        <Text className="font-sans-semibold text-[13px] text-ink-muted">Criado por</Text>
                        <Text numberOfLines={2} className="font-sans-bold text-[14px] text-ink">
                          {b.createdBy}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                <View className="gap-2.5">
                  <Button label="Ver imagens" className="min-h-[44px] w-full" disabled={!count} onPress={() => router.push(`/gestor/lote/${b.id}`)} />
                  {drive ? (
                    <>
                      <Button
                        label="Sincronizar com o Drive"
                        icon={RefreshCw}
                        variant="outline"
                        className="min-h-[44px] w-full"
                        loading={syncing === b.id}
                        disabled={!!syncing}
                        onPress={() => sync(b.id, b.name)}
                      />
                      {b.driveFolderId ? (
                        <Pressable
                          onPress={() => Linking.openURL(driveFolderUrl(b.driveFolderId!))}
                          accessibilityRole="link"
                          className="flex-row items-center justify-center gap-1.5 py-1"
                        >
                          <ExternalLink size={13} color={colors.primary} />
                          <Text className="font-sans-semibold text-[13px] text-primary">Abrir a pasta no Drive</Text>
                        </Pressable>
                      ) : null}
                    </>
                  ) : (
                    <Button label="Adicionar imagens" variant="outline" className="min-h-[44px] w-full" onPress={() => openUpload(b.id)} />
                  )}
                </View>
              </Card>
            );
          })}
        </Grid>
      )}

      <Dialog
        visible={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Novo lote"
        subtitle="Defina o nome e quantos avaliadores independentes cada imagem recebe."
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setCreateOpen(false)} />
            <Button label="Criar lote" onPress={submitBatch} loading={creatingBatch} disabled={!name.trim() || (drive && !folderLink.trim())} />
          </>
        }
      >
        <TextField label="Nome do lote" value={name} onChangeText={setName} placeholder="Ex.: Lote 1 - Coleta de março" />
        <View className="gap-1.5">
          <TextField
            label="Avaliadores por imagem (N)"
            value={n}
            onChangeText={(v) => setN(v.replace(/\D/g, '').slice(0, 2))}
            keyboardType="number-pad"
          />
          <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
            Quantas análises independentes e cegas cada imagem precisa antes da validação (padrão 3).
          </Text>
        </View>
        {drive ? (
          <>
            <TextField
              label="Link da pasta do Google Drive"
              value={folderLink}
              onChangeText={setFolderLink}
              autoCapitalize="none"
              placeholder="https://drive.google.com/drive/folders/..."
            />
            <Callout tone="info" icon={FolderOpen} title="Antes de colar o link">
              {'No Google Drive, clique com o botão direito na pasta > Compartilhar > Acesso geral: "Qualquer pessoa com o link" como Leitor. Copie o link e cole aqui.\n\nQuem tiver o link vê as imagens: use imagens anonimizadas e nomes de arquivo sem dados pessoais. Os avaliadores veem só o código de cada imagem, não o nome do arquivo.\n\nAnotações prontas (opcional): coloque os .txt do YOLO ou os .json do LabelMe com o mesmo nome das imagens, na pasta ou numa subpasta labels/ (as imagens podem ficar numa subpasta images/). Ao sincronizar, o app pergunta como ligar as classes.'}
            </Callout>
          </>
        ) : (
          <TextField
            label="Descrição"
            optional="opcional"
            value={description}
            onChangeText={setDescription}
            multiline
            placeholder="Contexto, origem e condições de captura das imagens"
          />
        )}
      </Dialog>

      <Dialog
        visible={!!drivePreview}
        onClose={() => setDrivePreview(null)}
        title="Anotações prontas na pasta"
        subtitle={drivePreview?.batchName}
        maxWidth={620}
        footer={
          drivePreview ? (
            <>
              <Button label="Sem anotações" variant="neutral" onPress={() => runSync(drivePreview.batchId, drivePreview.batchName)} />
              <Button
                label="Sincronizar com anotações"
                onPress={() => runSync(drivePreview.batchId, drivePreview.batchName, { mapping: drivePreview.mapping, mode: drivePreview.mode })}
              />
            </>
          ) : null
        }
      >
        {drivePreview ? (
          <View className="gap-3">
            <Text className="font-sans text-[13px] leading-[19px] text-ink">
              {drivePreview.preview.matched} de {drivePreview.preview.images} imagem(ns) têm arquivo de anotação (YOLO .txt ou LabelMe .json) com
              o mesmo nome. Elas entram como pré-anotação: cada avaliador abre a imagem com as marcações tracejadas e confere. Imagens já
              sincronizadas recebem a pré-anotação se ainda não tiverem uma.
            </Text>
            {drivePreview.preview.skipped_lines ? (
              <Text className="font-sans text-[12px] text-ink-muted">{drivePreview.preview.skipped_lines} linha(s) que não deu para ler serão ignoradas.</Text>
            ) : null}
            {drivePreview.preview.annotation_errors.map((e) => (
              <Text key={e.name} className="font-sans text-[12px] text-danger">• {e.name}: {e.reason}</Text>
            ))}
            <ClassMappingFields
              classes={drivePreview.preview.classes}
              hasShapes={drivePreview.preview.has_shapes}
              labels={activeLabels}
              mapping={drivePreview.mapping}
              mode={drivePreview.mode}
              onChange={(mapping, mode) => setDrivePreview({ ...drivePreview, mapping, mode })}
            />
          </View>
        ) : null}
      </Dialog>

      <Dialog
        visible={!!syncReport}
        onClose={() => setSyncReport(null)}
        title="Sincronização com o Drive"
        subtitle={syncReport?.batch}
        maxWidth={580}
        footer={<Button label="Fechar" variant="neutral" onPress={() => setSyncReport(null)} />}
      >
        {syncReport ? (
          <View className="gap-3">
            <View className="flex-row gap-2.5">
              <SummaryBox value={syncReport.report.imported.length} label="Novas" />
              <SummaryBox value={syncReport.report.already} label="Já no lote" />
              <SummaryBox value={syncReport.report.duplicates.length} label="Repetidas" />
              <SummaryBox value={syncReport.report.rejected.length} label="Recusadas" />
            </View>
            {syncReport.report.imported.length ? (
              <Text className="font-sans text-[12px] text-ink">Códigos gerados: {syncReport.report.imported.join(', ')}</Text>
            ) : null}
            {syncReport.report.duplicates.length ? (
              <Text className="font-sans text-[12px] text-amber-800">
                Mesmo conteúdo de outra imagem do projeto: {syncReport.report.duplicates.join(', ')}
              </Text>
            ) : null}
            {syncReport.report.rejected.length ? (
              <View className="gap-1 border-t border-line pt-2">
                <Text className="font-sans-semibold text-[12px] text-danger">Não entraram:</Text>
                {syncReport.report.rejected.map((r, i) => (
                  <Text key={i} className="font-sans text-[12px] text-danger">
                    • {r.name}: {r.reason}
                  </Text>
                ))}
              </View>
            ) : null}
            {syncReport.report.pre_annotated ? (
              <Text className="font-sans text-[12px] text-ink">{syncReport.report.pre_annotated} imagem(ns) com pré-anotação importada.</Text>
            ) : null}
            {syncReport.report.ignored ? (
              <Text className="font-sans text-[12px] text-ink-muted">
                {syncReport.report.ignored} subpasta(s) ignorada(s): entram os arquivos da pasta e das subpastas images/ e labels/.
              </Text>
            ) : null}
          </View>
        ) : null}
      </Dialog>

      <Dialog
        visible={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload de imagens"
        subtitle={`JPG, PNG ou TIFF de até ${env.uploadMaxMb} MB cada.`}
        maxWidth={580}
        footer={
          <>
            <Button label="Fechar" variant="neutral" onPress={() => setUploadOpen(false)} />
            <Button
              label={progress ? 'Enviando...' : 'Enviar imagens'}
              loading={!!progress}
              disabled={!picked.length || !batchId}
              onPress={upload}
            />
          </>
        }
      >
        <Select
          label="Lote de destino"
          value={batchId}
          onChange={setTargetBatch}
          options={batches.map((b) => ({ value: b.id, label: b.name, description: `N = ${b.evaluatorsPerImage}` }))}
        />

        <Pressable
          onPress={choose}
          accessibilityRole="button"
          accessibilityLabel="Selecionar arquivos de imagem"
          className="items-center gap-3.5 rounded-[12px] border border-dashed border-line-input bg-surface-subtle px-6 py-9 web:hover:bg-surface-alt/60"
        >
          <Upload size={28} color={colors.primary} />
          <Text className="text-center font-sans-semibold text-[15px] text-ink">
            {picked.length ? `${picked.length} arquivo(s) selecionado(s)` : 'Arraste as imagens aqui'}
          </Text>
          <View className="min-h-[44px] items-center justify-center rounded-[10px] border border-primary bg-white px-5">
            <Text className="font-sans-bold text-[14px] text-primary">Selecionar arquivos</Text>
          </View>
          <Text className="text-center font-sans text-[12px] text-ink-muted">
            {keepMetadata
              ? 'Este projeto mantém os metadados das imagens (EXIF, XMP, IPTC e TIFF): os arquivos vão como estão.'
              : 'Metadados de texto (EXIF, XMP, IPTC e TIFF) são removidos automaticamente antes do envio.'}
          </Text>
        </Pressable>

        {progress ? <Text className="font-sans text-[13px] text-ink-muted">{progress}</Text> : null}

        {withMetadata.length && !keepMetadata ? (
          <Callout tone="warning" icon={AlertTriangle} title={`${withMetadata.length} arquivo(s) com metadados de texto (serão higienizados)`}>
            <View className="gap-1">
              {withMetadata.map((r) => (
                <Text key={r.name} className="font-sans text-[12px] text-amber-900">
                  • {r.name}: {r.findings.map((f) => (f.preview ? `${f.kind} (“${f.preview}”)` : f.kind)).join(', ')}
                </Text>
              ))}
            </View>
          </Callout>
        ) : null}

        {reports
          .filter((r) => r.error)
          .map((r) => (
            <Text key={r.name} className="font-sans text-[12px] text-danger">
              • {r.name}: {r.error}
            </Text>
          ))}

        {!summary ? (
          <AnnotationImportPanel labels={activeLabels} imageNames={picked.map((a) => a.name)} value={annotations} onChange={setAnnotations} />
        ) : null}

        {summary ? (
          <View className="gap-3 rounded-[12px] border border-line bg-surface-subtle p-4">
            <View className="flex-row items-center gap-2">
              <CheckCircle2 size={16} color={colors.primary} />
              <Text className="font-sans-bold text-[14px] text-ink">Resumo do upload</Text>
            </View>
            <View className="flex-row gap-2.5">
              <SummaryBox value={summary.uploaded.length} label="Enviadas" />
              <SummaryBox value={summary.duplicates.length} label="Duplicadas" />
              <SummaryBox value={summary.rejected.length} label="Recusadas" />
            </View>
            {summary.preAnnotated ? (
              <Text className="font-sans text-[12px] text-ink">{summary.preAnnotated} imagem(ns) com pré-anotação importada.</Text>
            ) : null}
            {summary.preAnnotationFailed.map((f) => (
              <Text key={f.filename} className="font-sans text-[12px] text-danger">• {f.filename}: pré-anotação não gravada ({f.reason})</Text>
            ))}
            {summary.sanitized ? (
              <Text className="font-sans text-[12px] text-ink-muted">{summary.sanitized} arquivo(s) tiveram metadados removidos.</Text>
            ) : null}
            {summary.uploaded.length ? (
              <Text className="font-sans text-[12px] text-ink">Códigos gerados: {summary.uploaded.join(', ')}</Text>
            ) : null}
            {summary.duplicates.length ? (
              <Text className="font-sans text-[12px] text-amber-800">SHA-256 já cadastrado: {summary.duplicates.join(', ')}</Text>
            ) : null}
            {summary.rejected.length ? (
              <View className="gap-1 border-t border-line pt-2">
                <Text className="font-sans-semibold text-[12px] text-danger">Motivos de recusa:</Text>
                {summary.rejected.map((r, i) => (
                  <Text key={i} className="font-sans text-[12px] text-danger">
                    • {r.filename}: {r.reason}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </Dialog>
    </Screen>
  );
}

function SummaryBox({ value, label }: { value: number; label: string }) {
  return (
    <View className="flex-1 items-center rounded-[10px] border border-line bg-white py-2.5">
      <Text className="font-sans-black text-[18px] text-ink">{value}</Text>
      <Text className="font-sans text-[12px] text-ink-muted">{label}</Text>
    </View>
  );
}
