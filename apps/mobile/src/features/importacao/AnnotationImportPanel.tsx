// Painel "Anotações prontas" da tela de envio: escolhe os arquivos YOLO/LabelMe, mostra quantas
// imagens têm anotação e liga as classes do arquivo às classes do projeto.
import { FileText, X } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button, IconButton } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Field';
import { Select } from '@/components/ui/Select';
import { pickAnnotationFiles } from '@/services/files';
import { colors } from '@/theme/colors';
import { baseName, type ImportMode, sourceClasses } from '@/utils/annotationImport';
import type { ProjectLabel } from '@/utils/classes';

import { type AnnotationImport, readAnnotationFiles } from './annotationImportState';

const SKIP = '__nao_importar__';

export function AnnotationImportPanel({
  labels,
  imageNames,
  value,
  onChange,
}: {
  /** Classes ativas do projeto. */
  labels: ProjectLabel[];
  /** Nomes dos arquivos de imagem escolhidos. */
  imageNames: string[];
  value: AnnotationImport | null;
  onChange: (value: AnnotationImport | null) => void;
}) {
  const [reading, setReading] = useState(false);

  const choose = async () => {
    const assets = await pickAnnotationFiles();
    if (!assets.length) return;
    setReading(true);
    try {
      onChange(await readAnnotationFiles(assets, labels, value));
    } finally {
      setReading(false);
    }
  };

  const bases = new Set((value?.files ?? []).map((f) => f.base));
  const matched = imageNames.filter((n) => bases.has(baseName(n))).length;
  const classes = value ? sourceClasses(value.files) : [];
  const hasShapes = value?.files.some((f) => f.marks.some((m) => m.type !== 'point')) ?? false;
  const skipped = value?.files.reduce((s, f) => s + f.skipped, 0) ?? 0;

  return (
    <View className="gap-3 rounded-[12px] border border-line bg-surface-subtle p-4">
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-bold text-[14px] text-ink">Anotações prontas (opcional)</Text>
          <Text className="font-sans text-[12px] leading-[17px] text-ink-muted">
            YOLO (.txt) ou LabelMe (.json), um arquivo por imagem e com o mesmo nome dela (roi_16.jpg e roi_16.txt). Elas entram
            como pré-anotação: a imagem abre com as marcações tracejadas para conferir, corrigir ou apagar (no estudo cego, cada
            avaliador parte delas).
          </Text>
        </View>
        {value ? <IconButton icon={X} label="Tirar as anotações" tooltip="Tirar as anotações" onPress={() => onChange(null)} /> : null}
      </View>

      <Button
        label={value ? 'Adicionar mais arquivos de anotação' : 'Selecionar arquivos de anotação'}
        icon={FileText}
        variant="outline"
        size="sm"
        loading={reading}
        onPress={choose}
      />

      {value ? (
        <View className="gap-3">
          <Text className="font-sans text-[13px] text-ink">
            {value.files.length} arquivo(s) lido(s) · {imageNames.length ? `${matched} de ${imageNames.length} imagem(ns) com anotação` : 'escolha as imagens para ligar pelo nome'}
            {skipped ? ` · ${skipped} linha(s) ignorada(s)` : ''}
          </Text>
          {value.errors.length ? (
            <Text className="font-sans text-[12px] text-danger">
              {value.errors.map((e) => `${e.fileName}: ${e.reason}`).join('\n')}
            </Text>
          ) : null}

          <ClassMappingFields
            classes={classes}
            hasShapes={hasShapes}
            labels={labels}
            mapping={value.mapping}
            mode={value.mode}
            onChange={(mapping, mode) => onChange({ ...value, mapping, mode })}
          />
        </View>
      ) : null}
      {reading ? <Text className="font-sans text-[12px]" style={{ color: colors.inkMuted }}>Lendo os arquivos...</Text> : null}
    </View>
  );
}

/** Liga cada classe do arquivo a uma classe do projeto e escolhe caixas ou pontos. */
export function ClassMappingFields({
  classes,
  hasShapes,
  labels,
  mapping,
  mode,
  onChange,
}: {
  classes: { name: string; count: number }[];
  hasShapes: boolean;
  labels: ProjectLabel[];
  mapping: Record<string, string | null>;
  mode: ImportMode;
  onChange: (mapping: Record<string, string | null>, mode: ImportMode) => void;
}) {
  return (
    <>
      {classes.length ? (
        <View className="gap-2">
          <Text className="font-sans-semibold text-[13px] text-ink">Classes do arquivo → classes do projeto</Text>
          {classes.map((c) => (
            <View key={c.name} className="flex-row flex-wrap items-center gap-3">
              <View className="w-[160px]">
                <Text numberOfLines={1} className="font-sans-semibold text-[13px] text-ink">{c.name}</Text>
                <Text className="font-sans text-[12px] text-ink-muted">{c.count.toLocaleString('pt-BR')} marcação(ões)</Text>
              </View>
              <View className="min-w-[200px] flex-1">
                <Select
                  compact
                  value={mapping[c.name] ?? SKIP}
                  onChange={(v) => onChange({ ...mapping, [c.name]: v === SKIP ? null : v }, mode)}
                  options={[...labels.map((l) => ({ value: l.key, label: l.name })), { value: SKIP, label: 'Não importar' }]}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {hasShapes ? (
        <View className="gap-1.5">
          <Text className="font-sans-semibold text-[13px] text-ink">Importar como</Text>
          <Segmented
            value={mode}
            onChange={(m) => onChange(mapping, m)}
            options={[
              { value: 'caixas', label: 'Caixas e polígonos' },
              { value: 'pontos', label: 'Pontos no centro' },
            ]}
          />
        </View>
      ) : null}
    </>
  );
}
