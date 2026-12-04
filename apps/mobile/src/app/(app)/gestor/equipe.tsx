import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Mail, Scale, UserMinus, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout, Card, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Label, Segmented, TextField } from '@/components/ui/Field';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { type RemovedMemberAnalysis, removedMemberAnalyses, teamOf } from '@/data/repo';
import { ProjectPicker, useManagerScope } from '@/features/gestor/useManagerScope';
import { useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import type { Project, ProjectMember, User } from '@/types';
import { useSubmitOnce } from '@/utils/submitGuard';

type Role = ProjectMember['role'];

// Equipe do projeto (R-27, RN-12, RN-13): só a equipe recebe imagens ou valida.
// Retirar não apaga nada: as análises ficam guardadas e a não finalizada libera a vaga.
export default function TeamScreen() {
  const { project } = useManagerScope();
  const users = useAppStore((s) => s.users);
  const members = useAppStore((s) => s.projectMembers);
  const addMember = useAppStore((s) => s.addProjectMember);
  const addByEmail = useAppStore((s) => s.addProjectMemberByEmail);
  // Conta de cadastro aberto: não vê a lista de usuários, convida pelo e-mail.
  const byEmail = useAppStore((s) => !!s.currentUser?.selfSignup);
  const [email, setEmail] = useState('');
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

  const { submit: invite, pending: inviting } = useSubmitOnce(async () => {
    if (!project || !email.trim()) return;
    const result = await addByEmail(project.id, email, role);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(`${email.trim()} entrou na equipe como ${role}.`, 'success');
    setEmail('');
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
            {byEmail ? (
              <View className="flex-row flex-wrap items-end gap-3">
                <View className="min-w-[260px] flex-1">
                  <TextField
                    label="E-mail da conta no Segmenta"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="colega@instituto.org.br"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    returnKeyType="go"
                    onSubmitEditing={invite}
                  />
                </View>
                <Button label="Convidar" icon={Mail} onPress={invite} loading={inviting} disabled={!email.trim()} />
              </View>
            ) : candidates.length ? (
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
              {byEmail
                ? 'A pessoa precisa ter uma conta no Segmenta (em "Criar conta", na tela de entrada). Você não entra na equipe do próprio projeto (anotação cega).'
                : 'O gestor do projeto não entra na equipe dele (RN-07). Papéis novos são dados pelo administrador.'}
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

          <RemovedAnalyses project={project} />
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

// R-27 (parte 3, RN-13): análises finalizadas de quem saiu da equipe. Contam para o
// resultado até o gestor decidir o contrário, sempre com justificativa (vai para o log).
function useRemovedAnalyses(project: Project): RemovedMemberAnalysis[] {
  const query = useQuery({
    queryKey: ['removidos', project.id],
    queryFn: () => removedMemberAnalyses(project.id),
  });
  return query.data ?? [];
}

function RemovedAnalyses({ project }: { project: Project }) {
  const rows = useRemovedAnalyses(project);
  const decide = useAppStore((s) => s.decideAnalysisInclusion);
  const showToast = useAppStore((s) => s.showToast);
  const queryClient = useQueryClient();
  const [deciding, setDeciding] = useState<{ row: RemovedMemberAnalysis; include: boolean } | null>(null);
  const [justification, setJustification] = useState('');

  const { submit, pending } = useSubmitOnce(async () => {
    if (!deciding) return;
    const result = await decide(deciding.row.analysis_id, deciding.include, justification);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['removidos', project.id] });
    showToast(deciding.include ? 'A análise volta a contar para o resultado.' : 'A análise não conta mais para o resultado.');
    setDeciding(null);
    setJustification('');
  });

  if (!rows.length) return null;
  return (
    <Card className="gap-3 p-7">
      <View className="flex-row items-center gap-2">
        <Scale size={18} color={colors.primary} />
        <Text className="font-sans-black text-[18px] text-ink">Análises de quem saiu</Text>
      </View>
      <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
        Elas continuam na comparação, marcadas, e contam para o resultado até você decidir o contrário. Toda decisão
        exige justificativa e fica no registro de atividades. Depois que a imagem é validada, a decisão não muda.
      </Text>
      {rows.map((r) => {
        const closed = r.image_status === 'validada' || r.image_status === 'concluida';
        return (
          <View key={r.analysis_id} className="flex-row flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
            <View className="min-w-[240px] flex-1 gap-0.5">
              <Text className="font-sans-semibold text-[14px] text-ink">
                {r.image_code} · Análise {r.blind_code} · {r.evaluator_name}
              </Text>
              <Text className="font-sans text-[13px] text-ink-muted">
                {r.counts ? 'Conta para o resultado' : 'Não conta para o resultado'}
                {r.last_justification ? ` · ${r.last_justification}` : ''}
                {closed ? ' · imagem já fechada' : ''}
              </Text>
            </View>
            {!closed ? (
              <Button
                label={r.counts ? 'Não contar' : 'Contar'}
                variant="outline"
                size="sm"
                onPress={() => setDeciding({ row: r, include: !r.counts })}
              />
            ) : null}
          </View>
        );
      })}

      <Dialog
        visible={!!deciding}
        onClose={() => setDeciding(null)}
        title={deciding?.include ? 'Contar a análise' : 'Não contar a análise'}
        subtitle={deciding ? `${deciding.row.image_code} · Análise ${deciding.row.blind_code} · ${deciding.row.evaluator_name}` : undefined}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setDeciding(null)} />
            <Button label="Registrar decisão" onPress={submit} loading={pending} disabled={justification.trim().length < 10} />
          </>
        }
      >
        <TextField
          label="Justificativa"
          value={justification}
          onChangeText={setJustification}
          multiline
          placeholder="Por que esta análise deve (ou não) contar para o resultado"
        />
        <Callout tone="info" icon={AlertTriangle}>
          A decisão fica registrada com seu nome e a justificativa. Você pode mudar de ideia até a imagem ser validada.
        </Callout>
      </Dialog>
    </Card>
  );
}
