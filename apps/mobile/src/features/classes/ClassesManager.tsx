import { ArrowDown, ArrowUp, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Badge, Callout, Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Label, TextField } from '@/components/ui/Field';
import { LabelSwatch } from '@/features/anotacao/QuantPanel';
import { useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import { DEFAULT_LABELS, type LabelSymbol, MAX_ACTIVE_LABELS, type ProjectLabel, sortLabels } from '@/utils/classes';
import { useSubmitOnce } from '@/utils/submitGuard';

const SYMBOLS: { value: LabelSymbol; label: string }[] = [
  { value: 'circulo', label: 'Círculo' },
  { value: 'anel', label: 'Anel' },
  { value: 'quadrado', label: 'Quadrado' },
  { value: 'triangulo', label: 'Triângulo' },
  { value: 'losango', label: 'Losango' },
];
const PALETTE = ['#8e4d2d', '#0284c7', '#22aa55', '#be123c', '#7c3aed', '#d97706', '#0f766e', '#db2777', '#475569', '#1d4ed8'];

interface Draft {
  key: string | null; // null = classe nova
  name: string;
  color: string;
  symbol: LabelSymbol;
}

/**
 * Classes do projeto (R-24, RN-10, RN-11): admin e gestor criam, renomeiam, mudam cor e
 * símbolo, reordenam e desativam. Nenhuma é apagada e a chave não muda, então a mudança
 * vale também para as marcações antigas. Toda mudança entra destacada no registro.
 */
export function ClassesManager({ projectId }: { projectId: string }) {
  const labels = useAppStore((s) => s.labelsByProject[projectId] ?? DEFAULT_LABELS);
  const createLabel = useAppStore((s) => s.createLabel);
  const updateLabel = useAppStore((s) => s.updateLabel);
  const showToast = useAppStore((s) => s.showToast);
  const [draft, setDraft] = useState<Draft | null>(null);

  const ordered = sortLabels(labels);
  const active = ordered.filter((l) => l.isActive);
  const inactive = ordered.filter((l) => !l.isActive);
  const full = active.length >= MAX_ACTIVE_LABELS;

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    const result = await fn();
    if (!result.ok) showToast(result.error ?? 'Não foi possível salvar.');
    else showToast(success);
    return result.ok;
  };

  const { submit: save, pending: saving } = useSubmitOnce(async () => {
    if (!draft) return;
    const ok = draft.key
      ? await run(() => updateLabel(projectId, draft.key as string, { name: draft.name, color: draft.color, symbol: draft.symbol }),
          'Classe salva. A mudança vale também para as marcações antigas.')
      : await run(() => createLabel(projectId, { name: draft.name, color: draft.color, symbol: draft.symbol }), 'Classe criada.');
    if (ok) setDraft(null);
  });

  // Troca a posição com a vizinha (as duas ganham ordens distintas).
  const move = async (label: ProjectLabel, dir: -1 | 1) => {
    const i = active.findIndex((l) => l.key === label.key);
    const other = active[i + dir];
    if (!other) return;
    const a = label.sortOrder === other.sortOrder ? label.sortOrder + dir : other.sortOrder;
    const b = label.sortOrder;
    await run(() => updateLabel(projectId, label.key, { sortOrder: a }), 'Ordem salva.');
    await updateLabel(projectId, other.key, { sortOrder: b });
  };

  const freeColor = PALETTE.find((c) => !labels.some((l) => l.color.toLowerCase() === c)) ?? PALETTE[0];

  return (
    <View className="gap-6">
      <Card className="gap-4 p-7">
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <View className="gap-1">
            <Text className="font-sans-black text-[18px] text-ink">Classes ativas</Text>
            <Text className="font-sans text-[13px] text-ink-muted">
              {active.length} de {MAX_ACTIVE_LABELS} · as 9 primeiras têm atalho de teclado (1 a 9) no editor
            </Text>
          </View>
          <Button
            label="Nova classe"
            icon={Plus}
            disabled={full}
            onPress={() => setDraft({ key: null, name: '', color: freeColor, symbol: 'circulo' })}
          />
        </View>
        {full ? (
          <Callout tone="info" icon={Plus}>
            O projeto chegou a {MAX_ACTIVE_LABELS} classes ativas. Desative uma para criar outra.
          </Callout>
        ) : null}
        {active.map((l, i) => (
          <ClassRow
            key={l.key}
            label={l}
            shortcut={i < 9 ? i + 1 : undefined}
            onEdit={() => setDraft({ key: l.key, name: l.name, color: l.color, symbol: l.symbol })}
            onToggle={() => run(() => updateLabel(projectId, l.key, { isActive: false }), `Classe ${l.name} desativada.`)}
            onUp={i > 0 ? () => move(l, -1) : undefined}
            onDown={i < active.length - 1 ? () => move(l, 1) : undefined}
          />
        ))}
      </Card>

      {inactive.length ? (
        <Card className="gap-3 p-7">
          <Text className="font-sans-black text-[18px] text-ink">Classes desativadas</Text>
          <Text className="font-sans text-[13px] text-ink-muted">
            Continuam nas marcações antigas, mas não aparecem para marcar. Nenhuma classe é apagada.
          </Text>
          {inactive.map((l) => (
            <ClassRow
              key={l.key}
              label={l}
              onEdit={() => setDraft({ key: l.key, name: l.name, color: l.color, symbol: l.symbol })}
              onToggle={() => run(() => updateLabel(projectId, l.key, { isActive: true }), `Classe ${l.name} reativada.`)}
              toggleDisabled={full}
            />
          ))}
        </Card>
      ) : null}

      <Dialog
        visible={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.key ? 'Editar classe' : 'Nova classe'}
        subtitle={draft?.key ? `Chave fixa: ${draft.key}` : 'A chave é gerada a partir do nome e não muda depois.'}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setDraft(null)} />
            <Button label="Salvar classe" onPress={save} loading={saving} disabled={!draft?.name.trim()} />
          </>
        }
      >
        {draft ? (
          <View className="gap-4">
            <TextField label="Nome" value={draft.name} maxLength={80} onChangeText={(name) => setDraft({ ...draft, name })} placeholder="Ex.: Mitose" />
            <View className="gap-2">
              <Label>Cor</Label>
              <View className="flex-row flex-wrap gap-2">
                {PALETTE.map((c) => (
                  <Pressable
                    key={c}
                    onPress={() => setDraft({ ...draft, color: c })}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: draft.color.toLowerCase() === c }}
                    accessibilityLabel={`Cor ${c}`}
                    style={{ backgroundColor: c }}
                    className={`h-9 w-9 rounded-full ${draft.color.toLowerCase() === c ? 'border-4 border-ink' : 'border border-line'}`}
                  />
                ))}
              </View>
              <TextField label="Ou um código de cor" value={draft.color} maxLength={7} onChangeText={(color) => setDraft({ ...draft, color })} placeholder="#22aa55" />
            </View>
            <View className="gap-2">
              <Label>Símbolo</Label>
              <View className="flex-row flex-wrap gap-2">
                {SYMBOLS.map((s) => (
                  <Pressable
                    key={s.value}
                    onPress={() => setDraft({ ...draft, symbol: s.value })}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: draft.symbol === s.value }}
                    className={`min-h-[44px] flex-row items-center gap-2 rounded-[10px] px-3 ${
                      draft.symbol === s.value ? 'border-2 border-primary bg-primary-subtle' : 'border border-line-input bg-white'
                    }`}
                  >
                    <LabelSwatch color={/^#[0-9a-fA-F]{6}$/.test(draft.color) ? draft.color : colors.inkSubtle} symbol={s.value} size={12} />
                    <Text className="font-sans-semibold text-[13px] text-ink">{s.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            {draft.key ? (
              <Callout tone="info" icon={Plus}>
                Renomear ou mudar a cor vale também para as marcações já feitas, e a mudança fica destacada no registro de atividades.
              </Callout>
            ) : null}
          </View>
        ) : null}
      </Dialog>
    </View>
  );
}

function ClassRow({
  label,
  shortcut,
  onEdit,
  onToggle,
  onUp,
  onDown,
  toggleDisabled,
}: {
  label: ProjectLabel;
  shortcut?: number;
  onEdit: () => void;
  onToggle: () => void;
  onUp?: () => void;
  onDown?: () => void;
  toggleDisabled?: boolean;
}) {
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
      <View className="min-w-[200px] flex-1 flex-row items-center gap-3">
        <LabelSwatch color={label.color} symbol={label.symbol} size={14} />
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-semibold text-[14px] text-ink">{label.name}</Text>
          <Text className="font-mono text-[12px] text-ink-subtle">{label.key}</Text>
        </View>
        {shortcut ? <Badge label={`Atalho ${shortcut}`} tone="neutral" /> : null}
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {onUp || onDown ? (
          <>
            <Button label="" icon={ArrowUp} variant="neutral" size="sm" disabled={!onUp} onPress={() => onUp?.()} accessibilityLabel={`Subir ${label.name}`} />
            <Button label="" icon={ArrowDown} variant="neutral" size="sm" disabled={!onDown} onPress={() => onDown?.()} accessibilityLabel={`Descer ${label.name}`} />
          </>
        ) : null}
        <Button label="Editar" variant="outline" size="sm" onPress={onEdit} />
        <Button label={label.isActive ? 'Desativar' : 'Reativar'} variant="neutral" size="sm" disabled={toggleDisabled} onPress={onToggle} />
      </View>
    </View>
  );
}
