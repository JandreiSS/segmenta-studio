import { Redirect, router, useLocalSearchParams } from 'expo-router';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Braces, Download, FileImage, Palette, Pencil, Sheet, Trash2, Upload } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Badge, type BadgeTone, Callout, Card, EmptyState, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented, TextField } from '@/components/ui/Field';
import { Grid } from '@/components/ui/Grid';
import { Screen } from '@/components/ui/Screen';
import {
  deleteLocalImage,
  deleteLocalProject,
  exportProjectCsv,
  exportProjectJson,
  importLocalImages,
  type LocalImportReport,
  updateLocalProject,
} from '@/data/local/localData';
import { ClassesManager } from '@/features/classes/ClassesManager';
import { AnnotationImportPanel } from '@/features/importacao/AnnotationImportPanel';
import { type AnnotationImport, preAnnotationFor } from '@/features/importacao/annotationImportState';
import { saveTextFile } from '@/services/download';
import { pickImages } from '@/services/files';
import { useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import { countByClass, DEFAULT_LABELS, sortLabels, totalOf } from '@/utils/classes';

type Filter = 'todas' | 'pendentes' | 'finalizadas';

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  pendente: { label: 'Pendente', tone: 'neutral' },
  em_andamento: { label: 'Em andamento', tone: 'warning' },
  finalizada: { label: 'Finalizada', tone: 'success' },
};

/** Uso local: as imagens de um projeto deste computador. */
export default function LocalProjectScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const project = useAppStore((s) => s.projects.find((p) => p.id === projectId));
  const allImages = useAppStore((s) => s.images);
  const analyses = useAppStore((s) => s.analyses);
  const showToast = useAppStore((s) => s.showToast);
  const refresh = useAppStore((s) => s.refresh);

  const [filter, setFilter] = useState<Filter>('todas');
  const [progress, setProgress] = useState<string | null>(null);
  const [report, setReport] = useState<LocalImportReport | null>(null);
  const [classesOpen, setClassesOpen] = useState(false);
  // Importar: imagens e, opcionalmente, anotações prontas (YOLO/LabelMe) como pré-anotação.
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [annImages, setAnnImages] = useState<DocumentPickerAsset[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationImport | null>(null);
  const labels = useAppStore((s) => s.labelsByProject[projectId ?? ''] ?? DEFAULT_LABELS);
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'image'; id: string; code: string } | { kind: 'project' } | null>(null);

  const images = useMemo(() => allImages.filter((i) => i.batchId === projectId), [allImages, projectId]);
  const analysisOf = (imageId: string) => analyses.find((a) => a.imageId === imageId);
  const finalized = images.filter((i) => analysisOf(i.id)?.status === 'finalizada');
  const pending = images.filter((i) => analysisOf(i.id)?.status !== 'finalizada');
  const shown = filter === 'pendentes' ? pending : filter === 'finalizadas' ? finalized : images;

  if (!project) return <Redirect href="/local" />;

  const closeImport = () => {
    setImportOpen(false);
    setAnnImages([]);
    setAnnotations(null);
  };

  const importSelected = async () => {
    const ann = annotations;
    setImportOpen(false);
    await runImport(annImages, ann ? (name) => preAnnotationFor(ann, name) : undefined);
    setAnnImages([]);
    setAnnotations(null);
  };

  const runImport = async (assets: DocumentPickerAsset[], preFor?: (name: string) => import('@/types').AnnotationMark[] | null) => {
    setReport(null);
    setProgress('Lendo as imagens...');
    try {
      const result = await importLocalImages(project.id, assets, (done, total, file) => setProgress(`Importada ${done} de ${total}: ${file}`), undefined, preFor);
      setReport(result);
      await refresh();
      const problems = result.duplicates.length + result.rejected.length;
      showToast(
        problems
          ? `${result.imported.length} importada(s), ${result.duplicates.length} repetida(s), ${result.rejected.length} recusada(s).`
          : `${result.imported.length} imagem(ns) importada(s)${result.preAnnotated ? `, ${result.preAnnotated} com anotações` : ''}.`,
        problems ? 'warning' : 'success',
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Não foi possível importar.', 'warning');
    } finally {
      setProgress(null);
    }
  };

  const exportFile = async (kind: 'csv' | 'json') => {
    setExportOpen(false);
    try {
      const file = kind === 'csv' ? await exportProjectCsv(project.id) : await exportProjectJson(project.id);
      await saveTextFile(file.name, file.content, kind === 'csv' ? 'text/csv' : 'application/json');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Não foi possível exportar.', 'warning');
    }
  };

  const open = (imageId: string) => {
    useAppStore.getState().setLastAnnotationImage(imageId);
    const done = analysisOf(imageId)?.status === 'finalizada';
    router.push(done ? `/avaliador/finalizada/${imageId}` : `/avaliador/anotacao/${imageId}`);
  };

  const remove = async () => {
    if (!confirm) return;
    try {
      if (confirm.kind === 'image') await deleteLocalImage(confirm.id);
      else await deleteLocalProject(project.id);
      setConfirm(null);
      await refresh();
      if (confirm.kind === 'project') router.replace('/local');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Não foi possível apagar.', 'warning');
    }
  };

  const saveEdit = async () => {
    if (!name.trim()) return;
    await updateLocalProject(project.id, { name, description });
    setEditOpen(false);
    await refresh();
  };

  return (
    <Screen maxWidth={1240}>
      <PageHeader
        title={project.name}
        description={project.description || 'Projeto guardado neste computador.'}
        actions={
          <>
            <Button label="Importar" icon={Upload} onPress={() => setImportOpen(true)} loading={!!progress} />
            <Button label="Exportar" icon={Download} variant="outline" disabled={!images.length} onPress={() => setExportOpen(true)} />
            <Button label="Classes" icon={Palette} variant="outline" onPress={() => setClassesOpen(true)} />
            <Button
              label="Editar"
              icon={Pencil}
              variant="neutral"
              onPress={() => {
                setName(project.name);
                setDescription(project.description);
                setEditOpen(true);
              }}
            />
            <Button label="Apagar" icon={Trash2} variant="danger" onPress={() => setConfirm({ kind: 'project' })} />
          </>
        }
      />

      {progress ? <Text className="font-sans text-[13px] text-ink-muted">{progress}</Text> : null}
      {report && (report.duplicates.length || report.rejected.length) ? (
        <Callout tone="warning" icon={FileImage} title="Algumas imagens não entraram">
          {[
            ...report.duplicates.map((d) => `Repetida: ${d}`),
            ...report.rejected.map((r) => `${r.filename}: ${r.reason}`),
          ].join('\n')}
        </Callout>
      ) : null}

      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'todas', label: 'Todas', count: images.length },
          { value: 'pendentes', label: 'A fazer', count: pending.length },
          { value: 'finalizadas', label: 'Finalizadas', count: finalized.length },
        ]}
      />

      {images.length === 0 ? (
        <EmptyState
          icon={FileImage}
          title="Nenhuma imagem neste projeto"
          description="Importe imagens JPG ou PNG. Elas ficam só neste computador."
        />
      ) : (
        <Grid cols={{ base: 1, md: 3, lg: 4 }} gap={20}>
          {shown.map((img) => {
            const a = analysisOf(img.id);
            const status = STATUS[a?.status ?? 'pendente'];
            const total = totalOf(countByClass(a?.marks ?? []));
            return (
              <Card key={img.id} className="gap-3 p-4">
                <View className="h-40 overflow-hidden rounded-[10px] bg-surface-alt">
                  {img.imageUrl ? <Image source={{ uri: img.imageUrl }} resizeMode="cover" style={{ width: '100%', height: '100%' }} /> : null}
                </View>
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="font-sans-black text-[16px] text-ink">{img.code}</Text>
                  <Badge label={status.label} tone={status.tone} />
                </View>
                <Text numberOfLines={1} className="font-sans text-[12px] text-ink-muted">
                  {img.organ} · {img.width}×{img.height} · {total} marcação(ões)
                </Text>
                <View className="flex-row gap-2">
                  <Button label={a?.status === 'finalizada' ? 'Ver' : 'Anotar'} className="flex-1" size="sm" onPress={() => open(img.id)} />
                  <Button
                    label="Apagar"
                    icon={Trash2}
                    variant="danger"
                    size="sm"
                    onPress={() => setConfirm({ kind: 'image', id: img.id, code: img.code })}
                  />
                </View>
              </Card>
            );
          })}
        </Grid>
      )}

      <Dialog
        visible={importOpen}
        onClose={closeImport}
        title="Importar imagens"
        subtitle="JPG ou PNG. As imagens ficam só neste computador."
        maxWidth={640}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={closeImport} />
            <Button label="Importar" disabled={!annImages.length} onPress={importSelected} />
          </>
        }
      >
        <Button
          label={annImages.length ? `${annImages.length} imagem(ns) selecionada(s) · trocar` : 'Selecionar imagens'}
          icon={Upload}
          variant="outline"
          onPress={async () => {
            const assets = await pickImages();
            if (assets.length) setAnnImages(assets);
          }}
        />
        <AnnotationImportPanel
          labels={sortLabels(labels).filter((l) => l.isActive)}
          imageNames={annImages.map((a) => a.name)}
          value={annotations}
          onChange={setAnnotations}
        />
      </Dialog>

      <Dialog visible={exportOpen} onClose={() => setExportOpen(false)} title="Exportar" subtitle={project.name} maxWidth={520}>
        <ExportOption
          icon={Sheet}
          title="Planilha (CSV)"
          description="Uma linha por imagem, com a contagem de cada classe. Abre no Excel."
          onPress={() => exportFile('csv')}
        />
        <ExportOption
          icon={Braces}
          title="Marcações completas (JSON)"
          description="Todas as marcações com as coordenadas, para guardar uma cópia ou usar em outro programa."
          onPress={() => exportFile('json')}
        />
      </Dialog>

      <Dialog visible={classesOpen} onClose={() => setClassesOpen(false)} title="Classes do projeto" maxWidth={760}>
        <ClassesManager projectId={project.id} />
      </Dialog>

      <Dialog
        visible={editOpen}
        onClose={() => setEditOpen(false)}
        title="Editar projeto"
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setEditOpen(false)} />
            <Button label="Salvar" onPress={saveEdit} disabled={!name.trim()} />
          </>
        }
      >
        <TextField label="Nome" value={name} onChangeText={setName} />
        <TextField label="Descrição" value={description} onChangeText={setDescription} multiline />
      </Dialog>

      <Dialog
        visible={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'project' ? 'Apagar o projeto?' : `Apagar ${confirm?.kind === 'image' ? confirm.code : ''}?`}
        subtitle={
          confirm?.kind === 'project'
            ? `As ${images.length} imagem(ns) e todas as anotações deste projeto serão apagadas deste computador. Não dá para desfazer.`
            : 'A imagem e a anotação dela serão apagadas deste computador. Não dá para desfazer.'
        }
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setConfirm(null)} />
            <Button label="Apagar" variant="danger" icon={Trash2} onPress={remove} />
          </>
        }
      >
        <Text className="font-sans text-[13px] text-ink-muted">Se quiser guardar uma cópia, exporte o JSON antes.</Text>
      </Dialog>
    </Screen>
  );
}

function ExportOption({ icon: Icon, title, description, onPress }: {
  icon: typeof Sheet;
  title: string;
  description: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="flex-row items-center gap-3 rounded-[12px] border border-line bg-white p-4 web:hover:border-primary web:hover:bg-surface-alt"
    >
      <View className="h-10 w-10 items-center justify-center rounded-full bg-surface-alt">
        <Icon size={18} color={colors.primary} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-sans-bold text-[14px] text-ink">{title}</Text>
        <Text className="font-sans text-[12px] leading-[17px] text-ink-muted">{description}</Text>
      </View>
      <Download size={16} color={colors.inkMuted} />
    </Pressable>
  );
}
