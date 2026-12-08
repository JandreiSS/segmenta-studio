import { Copy, KeyRound, Pencil, RotateCcw, Trash2, UserX } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Button, IconButton } from '@/components/ui/Button';
import { Badge, Callout, PageHeader, StatusDot } from '@/components/ui/Card';
import { Cell, DataTable } from '@/components/ui/DataTable';
import { Dialog } from '@/components/ui/Dialog';
import { Checkbox, Label, RadioRow, TextField } from '@/components/ui/Field';
import { Grid } from '@/components/ui/Grid';
import { Screen } from '@/components/ui/Screen';
import { useRefreshOnFocus } from '@/features/sessao/useRefreshOnFocus';
import { ROLE_ORDER, useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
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
  const adminDeleteUser = useAppStore((s) => s.adminDeleteUser);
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
  const [deleting, setDeleting] = useState<User | null>(null);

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

  const { submit: confirmDelete, pending: deletingBusy } = useSubmitOnce(async () => {
    if (!deleting) return;
    const result = await adminDeleteUser(deleting.id);
    showToast(result.ok ? `Usuário excluído: ${deleting.name}.` : result.error, result.ok ? 'success' : undefined);
    if (result.ok) setDeleting(null);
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
        description="Desativar bloqueia o acesso. Excluir apaga nome, e-mail e acesso; as análises da pessoa ficam no estudo."
        actions={<Button label="Novo usuário" onPress={() => setCreateOpen(true)} />}
      />

      <DataTable<User>
        rows={users.filter((u) => !u.anonymized)}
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
            width: 190,
            align: 'right',
            render: (u) => (
              <View className="flex-row items-center justify-end gap-1">
                <IconButton
                  icon={Pencil}
                  label={`Editar papéis de ${u.name}`}
                  tooltip="Editar papéis"
                  color={colors.primary}
                  onPress={() => {
                    setEditing(u);
                    setEditRoles(u.roles);
                  }}
                />
                {u.id !== me?.id && u.isActive ? (
                  <IconButton icon={KeyRound} label={`Gerar nova senha para ${u.name}`} tooltip="Gerar nova senha" color={colors.primary} onPress={() => setResetting(u)} />
                ) : null}
                {u.id !== me?.id ? (
                  u.isActive ? (
                    <IconButton icon={UserX} label={`Desativar ${u.name}`} tooltip="Desativar usuário" color={colors.danger} onPress={() => toggleActive(u)} />
                  ) : (
                    <IconButton icon={RotateCcw} label={`Reativar ${u.name}`} tooltip="Reativar usuário" color={colors.primary} onPress={() => toggleActive(u)} />
                  )
                ) : null}
                {u.id !== me?.id && !u.roles.includes('Admin') ? (
                  <IconButton icon={Trash2} label={`Excluir ${u.name}`} tooltip="Excluir usuário" color={colors.danger} onPress={() => setDeleting(u)} />
                ) : null}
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
        visible={!!deleting}
        onClose={() => setDeleting(null)}
        title="Excluir usuário"
        subtitle={deleting ? `${deleting.name} · ${deleting.email}` : undefined}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setDeleting(null)} />
            <Button label="Excluir" variant="danger" icon={Trash2} onPress={confirmDelete} loading={deletingBusy} />
          </>
        }
      >
        <Text className="font-sans text-[14px] leading-[21px] text-ink-muted">
          O nome, o e-mail e a instituição são apagados e a conta deixa de entrar. As análises que a pessoa fez continuam no
          estudo como “Usuário removido”. Não dá para desfazer.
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
