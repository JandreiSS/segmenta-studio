import { Copy, KeyRound } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Badge, Callout, PageHeader, StatusDot } from '@/components/ui/Card';
import { Cell, DataTable } from '@/components/ui/DataTable';
import { Dialog } from '@/components/ui/Dialog';
import { Checkbox, Label, RadioRow, TextField } from '@/components/ui/Field';
import { Grid } from '@/components/ui/Grid';
import { Screen } from '@/components/ui/Screen';
import { useRefreshOnFocus } from '@/features/sessao/useRefreshOnFocus';
import { ROLE_ORDER, useAppStore } from '@/state/appStore';
import type { User, UserRole } from '@/types';
import { useSubmitOnce } from '@/utils/submitGuard';

// Usuários e papéis (RF-04, RF-06, RF-07). Não existe botão de excluir: só desativar.
export default function UsersScreen() {
  useRefreshOnFocus();
  const users = useAppStore((s) => s.users);
  const me = useAppStore((s) => s.currentUser);
  const createUser = useAppStore((s) => s.createUser);
  const toggleUserActive = useAppStore((s) => s.toggleUserActive);
  const resetUserPassword = useAppStore((s) => s.resetUserPassword);
  const updateUserRoles = useAppStore((s) => s.updateUserRoles);
  const showToast = useAppStore((s) => s.showToast);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [institution, setInstitution] = useState('');
  const [roles, setRoles] = useState<UserRole[]>(['Avaliador']);
  const [editing, setEditing] = useState<User | null>(null);
  const [editRoles, setEditRoles] = useState<UserRole[]>([]);
  // RF-04: senha provisória (padrão) ou convite por e-mail; a senha aparece uma única vez.
  const [modo, setModo] = useState<'senha' | 'convite'>('senha');
  const [shownPassword, setShownPassword] = useState<{ who: string; password: string } | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);

  const toggleIn = (list: UserRole[], role: UserRole) => (list.includes(role) ? list.filter((r) => r !== role) : [...list, role]);

  const { submit, pending } = useSubmitOnce(async () => {
    const result = await createUser({ name, email, institution, roles }, modo);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    if (result.tempPassword) setShownPassword({ who: `${name.trim()} (${email.trim()})`, password: result.tempPassword });
    else showToast(`Usuário cadastrado: convite enviado para ${email.trim()}.`);
    setCreateOpen(false);
    setName('');
    setEmail('');
    setInstitution('');
    setRoles(['Avaliador']);
  });

  const saveRoles = async () => {
    if (!editing) return;
    const result = await updateUserRoles(editing.id, editRoles);
    showToast(result.ok ? `Papéis atualizados: ${editing.name}.` : result.error);
    if (result.ok) setEditing(null);
  };

  const { submit: confirmReset, pending: resettingBusy } = useSubmitOnce(async () => {
    if (!resetting) return;
    const result = await resetUserPassword(resetting.id);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    setShownPassword({ who: `${resetting.name} (${resetting.email})`, password: result.tempPassword });
    setResetting(null);
  });

  const copyPassword = async () => {
    if (!shownPassword || Platform.OS !== 'web') return;
    try {
      await navigator.clipboard.writeText(shownPassword.password);
      showToast('Senha copiada.');
    } catch {
      showToast('Não foi possível copiar: selecione e copie a senha.');
    }
  };

  const toggleActive = async (u: User) => {
    const result = await toggleUserActive(u.id);
    showToast(result.ok ? `${u.name}: Conta ${u.isActive ? 'desativada' : 'reativada'}.` : result.error);
  };

  return (
    <Screen maxWidth={1024}>
      <PageHeader
        title="Usuários"
        description="Contas são desativadas, nunca excluídas, para preservar o histórico."
        actions={<Button label="Novo usuário" onPress={() => setCreateOpen(true)} />}
      />

      <DataTable<User>
        rows={users}
        keyOf={(u) => u.id}
        columns={[
          {
            key: 'u',
            title: 'Usuário',
            width: 360,
            render: (u) => (
              <View className="gap-0.5">
                <Text numberOfLines={1} className="font-sans-bold text-[14px] text-ink">
                  {u.name}
                  {u.id === me?.id ? <Text className="font-sans-medium text-ink-muted"> (você)</Text> : null}
                </Text>
                <Text numberOfLines={1} className="font-sans text-[13px] text-ink-muted">
                  {u.email}
                </Text>
              </View>
            ),
          },
          {
            key: 'i',
            title: 'Instituição',
            width: 140,
            render: (u) => <Cell className="font-sans text-[14px] text-ink-muted">{u.institution || '—'}</Cell>,
          },
          {
            key: 'r',
            title: 'Papel',
            width: 150,
            render: (u) => <Cell className="font-sans-semibold text-[14px] text-ink">{u.roles.join(', ')}</Cell>,
          },
          {
            key: 's',
            title: 'Status',
            width: 110,
            render: (u) => (
              <View className="gap-1">
                <StatusDot label={u.isActive ? 'Ativo' : 'Inativo'} active={u.isActive} />
                {u.mustChangePassword ? <Badge label="Troca de senha pendente" tone="dab" /> : null}
              </View>
            ),
          },
          {
            key: 'a',
            title: 'Ações',
            width: 330,
            align: 'right',
            render: (u) => (
              <View className="flex-row flex-wrap items-center justify-end gap-2">
                {u.id !== me?.id ? (
                  <Pressable
                    onPress={() => toggleActive(u)}
                    accessibilityRole="button"
                    className="h-9 items-center justify-center rounded-[8px] px-3.5 web:hover:bg-danger-soft"
                  >
                    <Text className={`font-sans-semibold text-[13px] ${u.isActive ? 'text-danger' : 'text-primary'}`}>
                      {u.isActive ? 'Desativar' : 'Reativar'}
                    </Text>
                  </Pressable>
                ) : null}
                {u.id !== me?.id && u.isActive ? (
                  <Pressable
                    onPress={() => setResetting(u)}
                    accessibilityRole="button"
                    className="h-9 items-center justify-center rounded-[8px] px-3.5 web:hover:bg-surface-alt"
                  >
                    <Text className="font-sans-semibold text-[13px] text-primary">Nova senha</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => {
                    setEditing(u);
                    setEditRoles(u.roles);
                  }}
                  accessibilityRole="button"
                  className="h-9 items-center justify-center rounded-[8px] border border-primary bg-white px-3.5 web:hover:bg-surface-alt"
                >
                  <Text className="font-sans-semibold text-[13px] text-primary">Editar papéis</Text>
                </Pressable>
              </View>
            ),
          },
        ]}
      />

      <Dialog
        visible={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Novo usuário"
        subtitle={modo === 'senha' ? 'O sistema gera uma senha provisória; a pessoa troca no primeiro login.' : 'Um convite será enviado por e-mail.'}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setCreateOpen(false)} />
            <Button
              label={modo === 'senha' ? 'Cadastrar e gerar senha' : 'Cadastrar e convidar'}
              onPress={submit}
              loading={pending}
              disabled={!name.trim() || !email.trim() || !roles.length}
            />
          </>
        }
      >
        <TextField label="Nome completo" value={name} onChangeText={setName} placeholder="Dra. Mariana Vasconcelos" />
        <TextField
          label="E-mail institucional"
          value={email}
          onChangeText={setEmail}
          placeholder="mariana@hospital.org.br"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <TextField label="Instituição" optional="opcional" value={institution} onChangeText={setInstitution} placeholder="Instituto do Câncer - SP" />
        <View>
          <Label optional="um ou mais">Papéis</Label>
          <Grid cols={{ base: 1, sm: 2 }} gap={10}>
            {ROLE_ORDER.map((r) => (
              <Checkbox key={r} checked={roles.includes(r)} onChange={() => setRoles(toggleIn(roles, r))} label={r} />
            ))}
          </Grid>
        </View>
        <View className="gap-2">
          <Label>Primeiro acesso</Label>
          <RadioRow selected={modo === 'senha'} onPress={() => setModo('senha')} label="Senha provisória (recomendado)" value="sem e-mail" />
          <RadioRow selected={modo === 'convite'} onPress={() => setModo('convite')} label="Convite por e-mail" value="link" />
        </View>
      </Dialog>

      <Dialog
        visible={!!resetting}
        onClose={() => setResetting(null)}
        title="Gerar nova senha provisória"
        subtitle={resetting ? `${resetting.name} · ${resetting.email}` : undefined}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setResetting(null)} />
            <Button label="Gerar senha" onPress={confirmReset} loading={resettingBusy} />
          </>
        }
      >
        <Text className="font-sans text-[14px] leading-[21px] text-ink-muted">
          A senha atual deixa de valer, e a pessoa vai precisar criar uma senha nova no próximo login.
        </Text>
      </Dialog>

      <Dialog
        visible={!!shownPassword}
        onClose={() => setShownPassword(null)}
        title="Senha provisória"
        subtitle={shownPassword?.who}
        footer={<Button label="Já anotei" onPress={() => setShownPassword(null)} />}
      >
        <View className="items-center gap-3 rounded-[12px] border border-line bg-surface-subtle p-5">
          <Text selectable className="font-mono-bold text-[26px] tracking-[2px] text-ink">
            {shownPassword?.password}
          </Text>
          {Platform.OS === 'web' ? <Button label="Copiar" icon={Copy} variant="outline" size="sm" onPress={copyPassword} /> : null}
        </View>
        <Callout tone="warning" icon={KeyRound} title="Esta senha não será mostrada de novo">
          Repasse por um canal seguro (pessoalmente ou mensagem direta). No primeiro login, a pessoa cria a própria senha. Se ela perder esta, gere uma nova em “Nova senha”.
        </Callout>
      </Dialog>

      <Dialog
        visible={!!editing}
        onClose={() => setEditing(null)}
        title="Editar papéis"
        subtitle={editing?.name}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setEditing(null)} />
            <Button label="Salvar papéis" onPress={saveRoles} disabled={!editRoles.length} />
          </>
        }
      >
        <View>
          <Label optional="um ou mais">Papéis</Label>
          <Grid cols={{ base: 1, sm: 2 }} gap={10}>
            {ROLE_ORDER.map((r) => (
              <Checkbox key={r} checked={editRoles.includes(r)} onChange={() => setEditRoles(toggleIn(editRoles, r))} label={r} />
            ))}
          </Grid>
        </View>
        <Text className="font-sans text-[13px] text-ink-muted">
          A mudança vale na próxima ação do usuário e fica registrada no log.
        </Text>
      </Dialog>
    </Screen>
  );
}
