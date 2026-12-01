import { Search } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { PageHeader, StatusDot } from '@/components/ui/Card';
import { Cell, DataTable, PaginationBar } from '@/components/ui/DataTable';
import { TextField } from '@/components/ui/Field';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { ProjectPicker, useManagerScope } from '@/features/gestor/useManagerScope';
import { saveTextFile } from '@/services/download';
import { useAppStore } from '@/state/appStore';
import type { EvaluatorAnalysis, ImageItem } from '@/types';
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
            placeholder="Lâmina ou análise"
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

      <DataTable<Row>
        rows={pagedRows}
        keyOf={(r) => r.analysis.id}
        empty="Nenhuma análise encontrada."
        columns={[
          {
            key: 'img',
            title: 'Lâmina',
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
              <StatusDot
                label={r.analysis.status === 'finalizada' ? 'Finalizada' : 'Em andamento'}
                active={r.analysis.status === 'finalizada'}
              />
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
    </Screen>
  );
}
