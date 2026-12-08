// Classes de marcação por projeto (R-24) e contagens (R-09). O app é genérico: não existe
// índice; cada projeto define as próprias classes, e telas, comparação e exportação usam
// a contagem de cada classe. O banco recalcula as contagens (private.count_marks).
import type { AnnotationMark } from '@/types';

export type LabelSymbol = 'circulo' | 'anel' | 'quadrado' | 'triangulo' | 'losango';

export interface ProjectLabel {
  key: string;
  name: string;
  color: string; // #rrggbb
  symbol: LabelSymbol;
  isActive: boolean;
  sortOrder: number;
}

/**
 * As duas classes com que todo projeto nasce (mesmas do banco: seed_project_labels).
 * Nomes neutros e cores da paleta do app (azul vivo e âmbar, que aparecem sobre imagens
 * claras e escuras). As chaves internas ficaram as antigas, para compatibilidade.
 */
export const DEFAULT_LABELS: ProjectLabel[] = [
  { key: 'reagente', name: 'Classe 1', color: '#3d6df2', symbol: 'circulo', isActive: true, sortOrder: 1 },
  { key: 'nao_reagente', name: 'Classe 2', color: '#f2a33a', symbol: 'anel', isActive: true, sortOrder: 2 },
];

/** Limite do banco (guard_label_limit). */
export const MAX_ACTIVE_LABELS = 20;

export type ClassCounts = Record<string, number>;

export const sortLabels = (labels: ProjectLabel[]) => [...labels].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

/** A classe de uma chave; se ela não existir mais no projeto, um substituto neutro. */
export function labelOf(labels: ProjectLabel[], key: string): ProjectLabel {
  return labels.find((l) => l.key === key) ?? { key, name: key, color: '#64748b', symbol: 'circulo', isActive: false, sortOrder: 999 };
}

export function countByClass(marks: AnnotationMark[]): ClassCounts {
  const counts: ClassCounts = {};
  for (const m of marks) counts[m.label] = (counts[m.label] ?? 0) + 1;
  return counts;
}

export const totalOf = (counts: ClassCounts) => Object.values(counts).reduce((s, n) => s + n, 0);

/**
 * Linhas do painel de contagem: toda classe ativa (na ordem do projeto) e as inativas ou
 * desconhecidas só quando têm marcações (para não sumir com trabalho antigo).
 */
export function classRows(labels: ProjectLabel[], counts: ClassCounts): { label: ProjectLabel; count: number }[] {
  const known = sortLabels(labels).filter((l) => l.isActive || (counts[l.key] ?? 0) > 0);
  const unknown = Object.keys(counts).filter((k) => counts[k] > 0 && !labels.some((l) => l.key === k)).map((k) => labelOf(labels, k));
  return [...known, ...unknown].map((label) => ({ label, count: counts[label.key] ?? 0 }));
}

/** Gera uma chave estável a partir do nome (minúsculas, sem acento, com _). */
export function keyFromName(name: string, taken: string[]): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^([^a-z])/, 'c_$1')
    .slice(0, 36) || 'classe';
  let key = base.length < 2 ? `${base}_c` : base;
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`;
  return key;
}

/**
 * Coincidência espacial entre dois conjuntos de marcações (mesma classe, dentro da
 * tolerância em % das coordenadas). 0 a 100.
 */
export function calculateSpatialCoincidence(marksA: AnnotationMark[], marksB: AnnotationMark[], tolerancePct = 3.5): number {
  if (marksA.length === 0 || marksB.length === 0) return 0;
  let matches = 0;
  for (const a of marksA) {
    if (marksB.some((b) => a.label === b.label && Math.hypot(a.x - b.x, a.y - b.y) <= tolerancePct)) matches += 1;
  }
  return Math.round((matches / Math.max(marksA.length, marksB.length)) * 1000) / 10;
}

/** LabelMe JSON das marcações de uma imagem, com o nome da classe do projeto. */
export function generateLabelmeJson(imageCode: string, imageWidth: number, imageHeight: number, marks: AnnotationMark[], labels: ProjectLabel[]): string {
  const px = (v: number, size: number) => Math.round((v / 100) * size);
  const shapes = marks.map((m) => {
    let shapeType = 'point';
    let points: number[][] = [[px(m.x, imageWidth), px(m.y, imageHeight)]];
    if (m.type === 'box') {
      shapeType = 'rectangle';
      const x1 = px(m.x, imageWidth);
      const y1 = px(m.y, imageHeight);
      points = [[x1, y1], [x1 + px(m.width || 5, imageWidth), y1 + px(m.height || 5, imageHeight)]];
    } else if (m.type === 'polygon' && m.points) {
      shapeType = 'polygon';
      points = m.points.map((p) => [px(p.x, imageWidth), px(p.y, imageHeight)]);
    }
    return {
      label: labelOf(labels, m.label).name,
      points,
      group_id: null,
      description: m.isAutoSuggested ? 'auto_suggested' : 'manual',
      shape_type: shapeType,
      flags: {},
    };
  });
  return JSON.stringify({ version: '5.2.1', flags: {}, shapes, imagePath: `${imageCode}.jpg`, imageData: null, imageHeight, imageWidth }, null, 2);
}

/** CSV das análises de um lote: uma coluna por classe do projeto e o total. */
export function generateCsvExport(
  batchName: string,
  labels: ProjectLabel[],
  records: { imageCode: string; evaluatorCode: string; counts: ClassCounts; status: string; lastSavedAt: string; observation: string }[],
): string {
  const ordered = sortLabels(labels);
  const quote = (s: string) => `"${(s || '').replace(/"/g, '""')}"`;
  const headers = ['Lote', 'Codigo_Imagem', 'Avaliador_Anonimizado', ...ordered.map((l) => l.name), 'Total', 'Status', 'Data_Hora', 'Observacoes'];
  const rows = records.map((r) => [
    quote(batchName),
    quote(r.imageCode),
    quote(r.evaluatorCode),
    ...ordered.map((l) => r.counts[l.key] ?? 0),
    totalOf(r.counts),
    quote(r.status),
    quote(r.lastSavedAt),
    quote(r.observation),
  ]);
  return [headers.join(';'), ...rows.map((row) => row.join(';'))].join('\n');
}
