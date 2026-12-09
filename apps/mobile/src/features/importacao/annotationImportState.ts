// Estado da importação de anotações prontas (YOLO/LabelMe) na tela de envio de imagens.
import type { DocumentPickerAsset } from 'expo-document-picker';

import { readAssetBytes } from '@/services/files';
import type { AnnotationMark } from '@/types';
import {
  baseName,
  defaultMapping,
  type ImportMode,
  parseAnnotationFile,
  type ParsedAnnotationFile,
  sourceClasses,
  toPreAnnotation,
} from '@/utils/annotationImport';
import type { ProjectLabel } from '@/utils/classes';

export interface AnnotationImport {
  files: ParsedAnnotationFile[];
  errors: { fileName: string; reason: string }[];
  /** Classe do arquivo -> chave da classe do projeto (null = não importar). */
  mapping: Record<string, string | null>;
  mode: ImportMode;
}

/** Lê os arquivos escolhidos; os novos substituem os de mesmo nome. */
export async function readAnnotationFiles(assets: DocumentPickerAsset[], labels: ProjectLabel[], previous: AnnotationImport | null): Promise<AnnotationImport> {
  const byBase = new Map((previous?.files ?? []).map((f) => [f.base, f]));
  const errors = [...(previous?.errors ?? [])];
  for (const asset of assets) {
    try {
      const text = new TextDecoder('utf-8').decode(await readAssetBytes(asset));
      const parsed = parseAnnotationFile(asset.name, text);
      byBase.set(parsed.base, parsed);
    } catch (e) {
      errors.push({ fileName: asset.name, reason: e instanceof Error ? e.message : 'Arquivo inválido.' });
    }
  }
  const files = [...byBase.values()];
  const mapping = { ...defaultMapping(sourceClasses(files), labels), ...(previous?.mapping ?? {}) };
  return { files, errors, mapping, mode: previous?.mode ?? 'caixas' };
}

/** Pré-anotação de uma imagem pelo nome do arquivo; null se não houver anotação para ela. */
export function preAnnotationFor(state: AnnotationImport | null, imageFileName: string): AnnotationMark[] | null {
  if (!state) return null;
  const file = state.files.find((f) => f.base === baseName(imageFileName));
  if (!file) return null;
  const marks = toPreAnnotation(file, state.mapping, state.mode);
  return marks.length ? marks : null;
}
