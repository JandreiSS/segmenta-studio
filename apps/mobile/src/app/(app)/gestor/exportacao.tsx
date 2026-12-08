import { RotateCcw, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout, Card, PageHeader, StatusDot } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Cell, DataTable, PaginationBar } from '@/components/ui/DataTable';
import { TextField } from '@/components/ui/Field';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { VersionHistoryDialog } from '@/features/anotacao/VersionHistoryDialog';
import { ProjectPicker, useManagerScope } from '@/features/gestor/useManagerScope';
import * as repo from '@/data/repo';
import { saveBinaryFile, saveTextFile } from '@/services/download';
import { useAppStore } from '@/state/appStore';
import type { EvaluatorAnalysis, ImageItem } from '@/types';
import { buildEvaluatorZip } from '@/utils/exportZip';
import { type ClassCounts, countByClass, DEFAULT_LABELS, generateCsvExport, generateLabelmeJson, sortLabels, totalOf } from '@/utils/classes';

interface Row {
  analysis: EvaluatorAnalysis;
  image: ImageItem;
  counts: ClassCounts;
}

const PAGE_SIZE = 10;

// Todas as análises do projeto e exportação LabelMe/CSV (RF-40). Toda exportação vai para o log.
export default function AnalysesExportScreen() {
  const { project, batches, images, analyses } = useManagerScope();
  const labels = useAppStore((s) => (project && s.labelsByProject[project.id]) || DEFAULT_LABELS);
  const shownLabels = sortLabels(labels).filter((l) => l.isActive).slice(0, 4); // a tabela mostra até 4; o CSV traz todas
  const addAuditLog = useAppStore((s) => s.addAuditLog);
  const showToast = useAppStore((s) => s.showToast);
  const [batchId, setBatchId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  // R-30: pedidos de reavaliação e comparação das finalizações.
  const decide = useAppStore((s) => s.decideReevaluation);
  const [deciding, setDeciding] = useState<{ row: Row; approve: boolean } | null>(null);
  const [note, setNote] = useState('');
  const [comparing, setComparing] = useState<Row | null>(null);

  const term = search.trim().toLowerCase();
  const rows: Row[] = analyses
    .map((analysis) => {
      const image = images.find((i) => i.id === analysis.imageId)!;
      return { analysis, image, counts: countByClass(analysis.marks) };
    })
    .filter((r) => r.image && (batchId === 'all' || r.image.batchId === batchId))
    .filter((r) => !term || r.image.code.toLowerCase().includes(term) || r.analysis.evaluatorCode.toLowerCase().includes(term));

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const pagedRows = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const batchName = batchId === 'all' ? 'Todos os lotes' : (batches.find((b) => b.id === batchId)?.name ?? batchId);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

  const csvContent = () =>
    generateCsvExport(
      batchName,
      labels,
      rows.map((r) => ({
        imageCode: r.image.code,
        evaluatorCode: r.analysis.evaluatorCode, // anonimizado: nunca o nome
        counts: r.counts,
        status: r.analysis.status,
        lastSavedAt: r.analysis.lastSavedAt,
        observation: r.analysis.observation,
      })),
    );

  // Uma pasta por avaliador, com um JSON por imagem (as imagens ficam no Drive ou no R2).
  const exportZip = async () => {
    const zip = buildEvaluatorZip(project?.name ?? 'Projeto', rows, labels, csvContent());
    await saveBinaryFile(`segmenta_por_avaliador_${stamp}.zip`, zip, 'application/zip');
    addAuditLog('EXPORTACAO', 'export', `ZIP por avaliador · ${batchName} · ${rows.length} análises.`);
    showToast(`Exportação concluída: ${rows.length} análise(s) em pastas por avaliador.`);
  };

  const exportCsv = async () => {
    const csv = generateCsvExport(
      batchName,
      labels,
      rows.map((r) => ({
        imageCode: r.image.code,
        evaluatorCode: r.analysis.evaluatorCode, // anonimizado: nunca o nome
        counts: r.counts,
        status: r.analysis.status,
        lastSavedAt: r.analysis.lastSavedAt,
        observation: r.analysis.observation,
      })),
    );
    await saveTextFile(`segmenta_${stamp}.csv`, `\uFEFF${csv}`, 'text/csv');
    addAuditLog('EXPORTACAO', 'export', `CSV · ${batchName} · ${rows.length} análises.`);
    showToast(`Exportação CSV concluída: ${rows.length} análise(s).`);
  };

  const pending = rows.filter((r) => r.analysis.reevaluation?.status === 'pendente');

  const confirmDecision = async () => {
    if (!deciding) return;
    const result = await decide(deciding.row.analysis.id, deciding.approve, note);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(deciding.approve ? 'Reavaliação aprovada: a análise voltou para o avaliador.' : 'Pedido recusado.');
    setDeciding(null);
    setNote('');
  };

  // No modo real, o histórico da análise é carregado ao abrir a comparação.
  const openCompare = async (r: Row) => {
    if (!r.analysis.history.length) {
      const history = await repo.loadHistory(r.analysis.id).catch(() => []);
      useAppStore.setState((s) => ({ analyses: s.analyses.map((a) => (a.id === r.analysis.id ? { ...a, history } : a)) }));
      setComparing({ ...r, analysis: { ...r.analysis, history } });
      return;
    }
    setComparing(r);
  };

  const exportLabelme = async (list: Row[]) => {
    if (!list.length) {
      showToast('Nenhuma análise para exportar.');
      return;
    }
    for (const r of list) {
      const json = generateLabelmeJson(r.image.code, r.image.width, r.image.height, r.analysis.marks, labels);
      await saveTextFile(`${r.image.code}_${r.analysis.evaluatorCode.replace(/\s+/g, '_')}.json`, json, 'application/json');
    }
    addAuditLog('EXPORTACAO', 'export', `Labelme JSON · ${list.length} arquivo(s).`);
    showToast(`Exportação concluída: ${list.length} arquivo(s) LabelMe.`);
  };

  return (
    <Screen maxWidth={1120}>
      <PageHeader
        title="Análises"
        description="Consulte as análises e exporte os dados do projeto."
        actions={
          <>
            <Button label="Exportar CSV" variant="outline" onPress={exportCsv} disabled={!rows.length} />
            <Button label="ZIP por avaliador" variant="outline" onPress={exportZip} disabled={!rows.length} />
            {Platform.OS === 'web' ? (
              <Button label="Exportar LabelMe JSON" onPress={() => exportLabelme(rows)} disabled={!rows.length} />
            ) : null}
          </>
        }
      />

      <View className="flex-row flex-wrap items-end gap-4">
        <View className="min-w-[260px] flex-1">
          <TextField
            label="Buscar"
            icon={Search}
            value={search}
            onChangeText={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Imagem ou análise"
          />
        </View>
        <ProjectPicker />
        <View className="min-w-[220px]">
          <Select
            label="Lote"
            value={batchId}
            onChange={(v) => {
              setBatchId(v);
              setPage(1);
            }}
            options={[{ value: 'all', label: 'Todos os lotes' }, ...batches.map((b) => ({ value: b.id, label: b.name }))]}
          />
        </View>
      </View>

      {pending.length ? (
        <Card className="mb-6 gap-3 p-7">
          <View className="flex-row items-center gap-2">
            <RotateCcw size={18} color="#b45309" />
            <Text className="font-sans-black text-[18px] text-ink">Pedidos de reavaliação ({pending.length})</Text>
          </View>
          {pending.map((r) => (
            <View key={r.analysis.id} className="flex-row flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
              <View className="min-w-[240px] flex-1 gap-0.5">
                <Text className="font-sans-semibold text-[14px] text-ink">
                  {r.image.code} · {r.analysis.evaluatorCode}
                </Text>
                <Text className="font-sans text-[13px] text-ink-muted">“{r.analysis.reevaluation?.reason}”</Text>
              </View>
              <View className="flex-row gap-2">
                <Button label="Recusar" variant="neutral" size="sm" onPress={() => setDeciding({ row: r, approve: false })} />
                <Button label="Aprovar" size="sm" onPress={() => setDeciding({ row: r, approve: true })} />
              </View>
            </View>
          ))}
        </Card>
      ) : null}

      <DataTable<Row>
        rows={pagedRows}
        keyOf={(r) => r.analysis.id}
        empty="Nenhuma análise encontrada."
        columns={[
          {
            key: 'img',
            title: 'Imagem',
            width: 140,
            render: (r) => (
              <View className="gap-0.5">
                <Cell className="font-sans-bold text-[14px] text-ink">{r.image.code}</Cell>
                <Cell className="font-sans text-[13px] text-ink-muted" lines={1}>
                  {r.image.batchName}
                </Cell>
              </View>
            ),
          },
          {
            key: 'av',
            title: 'Análise',
            width: 130,
            render: (r) => (
              <View className="gap-0.5">
                <Cell className="font-sans-bold text-[14px] text-ink">{r.analysis.evaluatorCode}</Cell>
                <Cell className="font-sans text-[13px] text-ink-muted">Versão {r.analysis.currentVersion}</Cell>
              </View>
            ),
          },
          ...shownLabels.map((l) => ({
            key: `c_${l.key}`,
            title: l.name,
            width: 110,
            render: (r: Row) => <Cell className="font-sans-semibold text-[14px] text-ink">{r.counts[l.key] ?? 0}</Cell>,
          })),
          { key: 't', title: 'Total', width: 80, render: (r) => <Cell className="font-sans-black text-[16px] text-ink">{totalOf(r.counts)}</Cell> },
          {
            key: 'st',
            title: 'Status',
            width: 130,
            render: (r) => (
              <View className="gap-1">
                <StatusDot
                  label={r.analysis.status === 'finalizada' ? 'Finalizada' : 'Em andamento'}
                  active={r.analysis.status === 'finalizada'}
                />
                {r.analysis.reevaluated ? (
                  <Pressable onPress={() => openCompare(r)} accessibilityRole="button" hitSlop={6}>
                    <Text className="font-sans-bold text-[12px] text-primary">Reavaliada · comparar finalizações</Text>
                  </Pressable>
                ) : null}
              </View>
            ),
          },
          {
            key: 'dt',
            title: 'Último salvamento',
            width: 165,
            render: (r) => (
              <View className="gap-0.5">
                <Text className="font-sans-semibold text-[14px] text-ink">
                  {new Date(r.analysis.lastSavedAt).toLocaleDateString('pt-BR')},{' '}
                  {new Date(r.analysis.lastSavedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                </Text>
                {r.analysis.hashSHA256 ? (
                  <Text numberOfLines={1} className="font-sans text-[12px] text-ink-muted">
                    {r.analysis.hashSHA256.length > 16 ? `${r.analysis.hashSHA256.slice(0, 16)}…` : r.analysis.hashSHA256}
                  </Text>
                ) : null}
              </View>
            ),
          },
          {
            key: 'lm',
            title: 'LabelMe',
            width: 110,
            align: 'right',
            render: (r) => (
              <Pressable
                onPress={() => exportLabelme([r])}
                accessibilityRole="button"
                className="h-9 items-center justify-center rounded-[8px] border border-primary bg-white px-3.5 web:hover:bg-surface-alt"
              >
                <Text className="font-sans-bold text-[13px] text-primary">Exportar</Text>
              </Pressable>
            ),
          },
        ]}
      />

      <PaginationBar page={current} pages={pages} onPageChange={setPage} />

      <Dialog
        visible={!!deciding}
        onClose={() => setDeciding(null)}
        title={deciding?.approve ? 'Aprovar a reavaliação' : 'Recusar a reavaliação'}
        subtitle={deciding ? `${deciding.row.image.code} · ${deciding.row.analysis.evaluatorCode}` : undefined}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setDeciding(null)} />
            <Button
              label={deciding?.approve ? 'Aprovar' : 'Recusar'}
              onPress={confirmDecision}
              disabled={!deciding?.approve && note.trim().length < 10}
            />
          </>
        }
      >
        <Text className="font-sans text-[14px] italic text-ink-muted">“{deciding?.row.analysis.reevaluation?.reason}”</Text>
        <TextField
          label={deciding?.approve ? 'Observação' : 'Justificativa'}
          optional={deciding?.approve ? 'opcional' : undefined}
          value={note}
          onChangeText={setNote}
          multiline
        />
        <Callout tone="info" icon={RotateCcw}>
          {deciding?.approve
            ? 'A versão finalizada fica guardada como está. A análise volta para o avaliador a partir de uma versão de reabertura, e a imagem sai da validação até ele finalizar de novo.'
            : 'A análise continua finalizada. O avaliador vê a sua justificativa.'}
        </Callout>
      </Dialog>

      {comparing ? (
        <VersionHistoryDialog
          visible
          onClose={() => setComparing(null)}
          history={comparing.analysis.history}
          canRestore={false}
          onRestore={async () => false}
          labels={labels}
          image={{ uri: comparing.image.imageUrl, width: comparing.image.width, height: comparing.image.height }}
          compareFinalizations
        />
      ) : null}
    </Screen>
  );
}
