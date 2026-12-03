import { BrainCircuit, Sparkles } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { TextField } from '@/components/ui/Field';
import type { SaveStatus } from '@/state/editorStore';
import { colors } from '@/theme/colors';
import type { MarkLabel } from '@/types';
import { type ClassCounts, classRows, type LabelSymbol, type ProjectLabel, totalOf } from '@/utils/classes';

export function SaveIndicator({ status, version, offline }: { status: SaveStatus; version: number; offline: boolean }) {
  // R-28: com mudança não salva, o trabalho já está no rascunho; falta o "Salvar versão".
  const text = status === 'saved' ? (version > 0 ? `Salvo · v${version}` : 'Salvo') : status === 'saving' ? 'Salvando...'
    : offline ? 'Offline · rascunho no aparelho' : 'Rascunho guardado · falta salvar';
  const tone = status === 'saved' ? 'text-ink-muted' : 'text-amber-700';
  return (
    <View accessibilityLiveRegion="polite" className="flex-row items-center gap-1.5">
      <View className={`h-1.5 w-1.5 rounded-full ${status === 'saved' ? 'bg-emerald-600' : 'bg-amber-600'}`} />
      <Text className={`font-sans-semibold text-[12px] ${tone}`}>{text}</Text>
    </View>
  );
}

/** Amostra da classe: a mesma cor e forma usadas na lâmina (RNF-12). */
export function LabelSwatch({ color, symbol, size = 10 }: { color: string; symbol: LabelSymbol; size?: number }) {
  if (symbol === 'anel') return <View style={{ width: size, height: size, borderRadius: size, borderWidth: 2, borderColor: color }} />;
  if (symbol === 'quadrado') return <View style={{ width: size, height: size, backgroundColor: color }} />;
  if (symbol === 'losango') return <View style={{ width: size * 0.8, height: size * 0.8, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />;
  if (symbol === 'triangulo') {
    return (
      <View style={{ width: 0, height: 0, borderLeftWidth: size / 2, borderRightWidth: size / 2, borderBottomWidth: size, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: color }} />
    );
  }
  return <View style={{ width: size, height: size, borderRadius: size, backgroundColor: color }} />;
}

interface QuantPanelProps {
  labels: ProjectLabel[];
  counts: ClassCounts;
  activeLabel: MarkLabel;
  onLabel: (label: MarkLabel) => void;
  /** Pré-marcar por exemplo a classe ativa (só na web: precisa ler os pixels). */
  onPreAnnotate?: () => void;
  /** Quantos exemplos da classe ativa já existem (sem nenhum, o botão fica desabilitado). */
  exampleCount?: number;
  preAnnotating?: boolean;
  /** Pré-anotar com IA (DINO + SAM, YOLOE, SAM 3): só no app de desktop, que roda o modelo no PC. */
  onAiAnnotate?: () => void;
  /** Sugestões pendentes e o atalho de aceitar todas. */
  suggestionCount?: number;
  onAcceptAll?: () => void;
  observation: string;
  onObservation: (text: string) => void;
  activeVersion: number;
  onHistory: () => void;
  readOnly?: boolean;
  /** Uso local: a própria pessoa cria e edita as classes do projeto. */
  onEditClasses?: () => void;
}

/** Painel lateral de anotação (Aside do Figma, node 14:742): uma linha por classe do projeto (R-24). */
export function QuantPanel({
  labels,
  counts,
  activeLabel,
  onLabel,
  onPreAnnotate,
  exampleCount = 0,
  preAnnotating,
  onAiAnnotate,
  suggestionCount = 0,
  onAcceptAll,
  observation,
  onObservation,
  activeVersion,
  onHistory,
  readOnly,
  onEditClasses,
}: QuantPanelProps) {
  const total = totalOf(counts);
  const activeName = labels.find((l) => l.key === activeLabel)?.name ?? 'classe';
  const pct = (n: number) => (total > 0 ? `${((n / total) * 100).toFixed(1).replace('.', ',')}%` : '0%');
  const rows = classRows(labels, counts);

  return (
    <View className="gap-5">
      <View className="gap-2" accessibilityLiveRegion="polite">
        <View className="flex-row items-baseline justify-between">
          <Text className="font-sans-semibold text-[13px] text-ink">Classes</Text>
          {onEditClasses ? (
            <Pressable onPress={onEditClasses} accessibilityRole="button" hitSlop={8}>
              <Text className="font-sans-semibold text-[13px] text-primary">+ Nova / editar</Text>
            </Pressable>
          ) : null}
          <Text className="font-sans text-[13px] text-ink-muted">{total} marcações</Text>
        </View>
        <View className="gap-2">
          {rows.map(({ label, count }, i) => {
            const active = activeLabel === label.key;
            const selectable = label.isActive && !readOnly;
            return (
              <Pressable
                key={label.key}
                onPress={() => selectable && onLabel(label.key)}
                disabled={!selectable}
                accessibilityRole="radio"
                accessibilityState={{ selected: active, disabled: !selectable }}
                accessibilityLabel={`Classe ${label.name}: ${count} marcações${i < 9 && label.isActive ? `, atalho ${i + 1}` : ''}`}
                className={`min-h-[56px] justify-between rounded-[10px] px-3.5 py-2.5 ${
                  active ? 'border-2 border-primary bg-primary-subtle' : 'border border-line-input bg-white web:hover:bg-surface-subtle'
                } ${label.isActive ? '' : 'opacity-60'}`}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-1 flex-row items-center gap-2">
                    <LabelSwatch color={label.color} symbol={label.symbol} />
                    <Text numberOfLines={1} className="flex-1 font-sans-semibold text-[13px] text-ink">
                      {label.name}
                      {label.isActive ? '' : ' (inativa)'}
                    </Text>
                    {i < 9 && label.isActive && !readOnly ? (
                      <Text className="font-mono text-[11px] text-ink-subtle">{i + 1}</Text>
                    ) : null}
                  </View>
                  <Text className="font-sans text-[12px] text-ink-muted">{pct(count)}</Text>
                </View>
                <Text className="font-sans-black text-[18px] text-ink">{count}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {!readOnly && onPreAnnotate ? (
        <View className="gap-1.5">
          <Pressable
            onPress={onPreAnnotate}
            disabled={!exampleCount || preAnnotating}
            accessibilityRole="button"
            accessibilityState={{ disabled: !exampleCount || preAnnotating }}
            className={`min-h-[42px] flex-row items-center justify-center gap-2 rounded-[10px] bg-surface-alt px-3.5 ${
              exampleCount ? 'web:hover:bg-primary-muted/50' : 'opacity-50'
            }`}
          >
            <Sparkles size={16} color={colors.primary} />
            <Text numberOfLines={1} className="shrink font-sans-semibold text-[13px] text-primary">
              {preAnnotating ? 'Procurando...' : `Pré-marcar ${activeName}`}
            </Text>
          </Pressable>
          <Text className="font-sans text-[12px] leading-[17px] text-ink-muted">
            {exampleCount
              ? `Procura regiões parecidas com ${exampleCount === 1 ? 'o exemplo marcado' : `os ${exampleCount} exemplos marcados`}.`
              : 'Marque um ou mais exemplos desta classe primeiro.'}
          </Text>
        </View>
      ) : null}
      {!readOnly && onAiAnnotate ? (
        <View className="gap-1.5">
          <Pressable
            onPress={onAiAnnotate}
            accessibilityRole="button"
            className="min-h-[42px] flex-row items-center justify-center gap-2 rounded-[10px] bg-surface-alt px-3.5 web:hover:bg-primary-muted/50"
          >
            <BrainCircuit size={16} color={colors.primary} />
            <Text numberOfLines={1} className="shrink font-sans-semibold text-[13px] text-primary">
              Pré-anotar com IA
            </Text>
          </Pressable>
          <Text className="font-sans text-[12px] leading-[17px] text-ink-muted">DINO, YOLOE ou SAM, rodando neste computador.</Text>
        </View>
      ) : null}
      {!readOnly && suggestionCount && onAcceptAll ? (
        <Pressable
          onPress={onAcceptAll}
          accessibilityRole="button"
          className="min-h-[38px] flex-row items-center justify-center gap-2 rounded-[10px] border border-line px-3.5 web:hover:bg-surface-alt"
        >
          <Text className="font-sans-semibold text-[13px] text-ink">Aceitar todas as sugestões ({suggestionCount})</Text>
        </Pressable>
      ) : null}

      <View>
        <TextField
          label="Observação"
          multiline
          maxLength={2000}
          editable={!readOnly}
          value={observation}
          onChangeText={onObservation}
          placeholder="Região analisada, qualidade da lâmina ou exclusões"
          accessibilityLabel="Observação"
        />
      </View>

      <View className="flex-row items-baseline justify-between pt-1">
        <Text className="font-sans-semibold text-[13px] text-ink-muted">
          Histórico de versões {activeVersion > 0 ? `(v${activeVersion})` : ''}
        </Text>
        <Pressable onPress={onHistory} accessibilityRole="button" hitSlop={8}>
          <Text className="font-sans-bold text-[13px] text-primary">Ver tudo</Text>
        </Pressable>
      </View>
    </View>
  );
}
