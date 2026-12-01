import { AlertTriangle, UserMinus, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout, Card, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Label, Segmented } from '@/components/ui/Field';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { teamOf } from '@/data/repo';
import { ProjectPicker, useManagerScope } from '@/features/gestor/useManagerScope';
import { useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import type { ProjectMember, User } from '@/types';
import { useSubmitOnce } from '@/utils/submitGuard';

type Role = ProjectMember['role'];

// Equipe do projeto (R-27, RN-12, RN-13): só a equipe recebe imagens ou valida.
// Retirar não apaga nada: as análises ficam guardadas e a não finalizada libera a vaga.
export default function TeamScreen() {
  const { project } = useManagerScope();
  const users = useAppStore((s) => s.users);
  const members = useAppStore((s) => s.projectMembers);
  const addMember = useAppStore((s) => s.addProjectMember);
  const removeMember = useAppStore((s) => s.removeProjectMember);
  const showToast = useAppStore((s) => s.showToast);

  const [role, setRole] = useState<Role>('Avaliador');
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ user: User; role: Role } | null>(null);

  const team = (r: Role) => teamOf(members, project?.id, r);
  const inTeam = team(role);
  const candidates = users.filter(
    (u) => u.isActive && u.roles.includes(role) && u.id !== project?.managerId && !inTeam.includes(u.id),
  );
  const chosen = candidates.some((c) => c.id === candidateId) ? candidateId : (candidates[0]?.id ?? null);

  const { submit: include, pending: including } = useSubmitOnce(async () => {
    if (!project || !chosen) return;
    const result = await addMember(project.id, chosen, role);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(`${users.find((u) => u.id === chosen)?.name ?? 'Pessoa'} entrou na equipe como ${role}.`);
    setCandidateId(null);
  });

  const { submit: confirmRemove, pending: removingBusy } = useSubmitOnce(async () => {
    if (!project || !removing) return;
    const result = await removeMember(project.id, removing.user.id, removing.role);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    const suspended = 'suspended' in result ? result.suspended : 0;
    showToast(
      suspended
        ? `${removing.user.name} saiu da equipe. ${suspended} análise(s) não finalizada(s) liberaram vaga: atribua um substituto.`
        : `${removing.user.name} saiu da equipe. As análises continuam guardadas.`,
    );
    setRemoving(null);
  });

  return (
    <Screen maxWidth={1024}>
      <PageHeader
        title="Equipe"
        description="Quem está na equipe do projeto recebe imagens (avaliadores) ou valida (validadores)."
        actions={<ProjectPicker />}
      />

      {project ? (
        <View className="gap-6">
          <Card className="gap-4 p-7">
            <Label>Incluir na equipe</Label>
            <Segmented
              value={role}
              onChange={(v) => {
                setRole(v);
                setCandidateId(null);
              }}
              options={[
                { value: 'Avaliador', label: 'Avaliador' },
                { value: 'Validador', label: 'Validador' },
              ]}
            />
            {candidates.length ? (
              <View className="flex-row flex-wrap items-end gap-3">
                <View className="min-w-[260px] flex-1">
                  <Select
                    label={`${role} ativo`}
                    value={chosen}
                    onChange={setCandidateId}
                    options={candidates.map((c) => ({ value: c.id, label: c.name, description: c.email }))}
                  />
                </View>
                <Button label="Incluir" onPress={include} loading={including} disabled={!chosen} />
              </View>
            ) : (
              <Text className="font-sans text-[14px] text-ink-muted">
                Todas as pessoas ativas com o papel {role} já estão na equipe.
              </Text>
            )}
            <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
              O gestor do projeto não entra na equipe dele (RN-07). Papéis novos são dados pelo administrador.
            </Text>
          </Card>

          {(['Avaliador', 'Validador'] as Role[]).map((r) => (
            <MemberList
              key={r}
              title={r === 'Avaliador' ? 'Avaliadores' : 'Validadores'}
              people={team(r).map((id) => users.find((u) => u.id === id)).filter((u): u is User => !!u)}
              onRemove={(user) => setRemoving({ user, role: r })}
            />
          ))}
        </View>
      ) : null}

      <Dialog
        visible={!!removing}
        onClose={() => setRemoving(null)}
        title="Retirar da equipe"
        subtitle={removing ? `${removing.user.name} · ${removing.role}` : undefined}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setRemoving(null)} />
            <Button label="Retirar" onPress={confirmRemove} loading={removingBusy} />
          </>
        }
      >
        <Callout tone="info" icon={AlertTriangle}>
          {removing?.role === 'Avaliador'
            ? 'A pessoa deixa de ver e de abrir as imagens do projeto. Nada é apagado: as análises dela continuam guardadas e as finalizadas seguem na comparação. Cada análise não finalizada libera a vaga para você atribuir um substituto.'
            : 'A pessoa deixa de validar as imagens do projeto. As validações que ela já fez continuam guardadas.'}
        </Callout>
      </Dialog>
    </Screen>
  );
}

function MemberList({ title, people, onRemove }: { title: string; people: User[]; onRemove: (user: User) => void }) {
  return (
    <Card className="gap-3 p-7">
      <View className="flex-row items-center gap-2">
        <Users size={18} color={colors.primary} />
        <Text className="font-sans-black text-[18px] text-ink">{title}</Text>
        <Text className="font-sans-semibold text-[13px] text-ink-muted">({people.length})</Text>
      </View>
      {people.length ? (
        people.map((p) => (
          <View key={p.id} className="flex-row flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
            <View className="min-w-[220px] flex-1 gap-0.5">
              <Text className="font-sans-semibold text-[14px] text-ink">{p.name}</Text>
              <Text className="font-sans text-[13px] text-ink-muted">{p.email}</Text>
            </View>
            <Button label="Retirar" variant="outline" size="sm" icon={UserMinus} onPress={() => onRemove(p)} />
          </View>
        ))
      ) : (
        <Text className="font-sans text-[14px] text-ink-muted">Ninguém nesta função ainda.</Text>
      )}
    </Card>
  );
}
