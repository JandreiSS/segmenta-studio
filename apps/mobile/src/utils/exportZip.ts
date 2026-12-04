// Exportação "uma pasta por avaliador": em cada pasta, um JSON (LabelMe) por imagem que
// a pessoa anotou, com o código da imagem no nome. As imagens não vão no ZIP: elas ficam
// no Drive (ou no R2) e se ligam às anotações pelo código.
import type { EvaluatorAnalysis, ImageItem } from '@/types';
import { generateLabelmeJson, type ProjectLabel } from '@/utils/classes';
import { buildZip, type ZipEntry } from '@/utils/zip';

export interface ZipRow {
  analysis: EvaluatorAnalysis;
  image: ImageItem;
}

/** Pseudônimo estável por avaliador (avaliador-01, -02...), na ordem do id: o nome não sai no arquivo. */
export function evaluatorFolders(rows: ZipRow[]): Map<string, string> {
  const ids = Array.from(new Set(rows.map((r) => r.analysis.evaluatorId))).sort();
  return new Map(ids.map((id, i) => [id, `avaliador-${String(i + 1).padStart(2, '0')}`]));
}

export function buildEvaluatorZip(projectName: string, rows: ZipRow[], labels: ProjectLabel[], csv: string): Uint8Array {
  const folders = evaluatorFolders(rows);
  const entries: ZipEntry[] = [
    {
      path: 'LEIA-ME.txt',
      content:
        `Segmenta Studio · ${projectName}\r\n\r\n` +
        'Uma pasta por avaliador (pseudônimo, sem o nome). Em cada pasta, um arquivo JSON no formato LabelMe por imagem,\r\n' +
        'com o código da imagem no nome (ex.: LT01-0001.json). As imagens não vêm no ZIP: ligue cada JSON à imagem pelo código.\r\n' +
        'contagens.csv traz as contagens por classe de todas as análises.\r\n',
    },
    { path: 'contagens.csv', content: `﻿${csv}` },
  ];
  for (const r of rows) {
    const folder = folders.get(r.analysis.evaluatorId) ?? 'avaliador';
    entries.push({
      path: `${folder}/${r.image.code}.json`,
      content: generateLabelmeJson(r.image.code, r.image.width, r.image.height, r.analysis.marks, labels),
    });
  }
  return buildZip(entries);
}
