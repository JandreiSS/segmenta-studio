import { Folder } from 'lucide-react-native';
import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card, PageHeader, StatusDot } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented, TextField } from '@/components/ui/Field';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import type { Project } from '@/types';
import { newRequestId, useSubmitOnce } from '@/utils/submitGuard';

// Projetos e gestores (RF-09, R-25): só o admin cria e edita projetos e designa ou troca o gestor.
const STATUS_LABEL: Record<Project['status'], string> = { ativo: 'Ativo', pausado: 'Pausado', concluido: 'Encerrado' };
const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as Project['status'][]).map((value) => ({ value, label: STATUS_LABEL[value] }));

export default function ProjectsScreen() {
  const wide = useWindowDimensions().width >= 900;
  const projects = useAppStore((s) => s.projects);
  const users = useAppStore((s) => s.users);
  const batches = useAppStore((s) => s.batches);
  const createProject = useAppStore((s) => s.createProject);
  const updateProject = useAppStore((s) => s.updateProject);
  const showToast = useAppStore((s) => s.showToast);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [managerId, setManagerId] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<'remover' | 'manter'>('remover');
  const [requestId, setRequestId] = useState(newRequestId);
  const [editing, setEditing] = useState<Project | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editStatus, setEditStatus] = useState<Project['status']>('ativo');
  const [editManagerId, setEditManagerId] = useState<string | null>(null);

  const managers = users.filter((u) => u.roles.includes('Gestor') && u.isActive);
  const chosen = managerId ?? managers[0]?.id ?? null;

  const openCreate = () => {
    setRequestId(newRequestId());
    setOpen(true);
  };

  const openEdit = (p: Project) => {
    setEditing(p);
    setEditName(p.name);
    setEditDescription(p.description);
    setEditStatus(p.status);
    setEditManagerId(p.managerId);
  };

  const { submit: submitEdit, pending: savingEdit } = useSubmitOnce(async () => {
    if (!editing || !editManagerId) return;
    const result = await updateProject(editing.id, {
      name: editName,
      description: editDescription,
      status: editStatus,
      managerId: editManagerId,
    });
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    const trocou = editManagerId !== editing.managerId;
    showToast(trocou ? 'Projeto salvo e gestor trocado. O gestor anterior perdeu o acesso ao projeto.' : 'Projeto salvo.');
    setEditing(null);
  });

  // O gestor atual aparece na lista mesmo se tiver sido desativado depois.
  const editManagers = editing && !managers.some((m) => m.id === editing.managerId)
    ? [...managers, ...users.filter((u) => u.id === editing.managerId)]
    : managers;

  const { submit, pending } = useSubmitOnce(async () => {
    if (!chosen) return;
    const result = await createProject(name, description, chosen, requestId, metadata === 'manter');
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(`Projeto criado: ${name.trim()} já está na lista.`);
    setOpen(false);
    setName('');
    setDescription('');
    setMetadata('remover');
  });

  return (
    <Screen maxWidth={1024}>
      <PageHeader
        title="Projetos"
        description="Crie e edite projetos e designe o gestor responsável por cada um."
        actions={<Button label="Novo projeto" onPress={openCreate} />}
      />

      <View className="gap-4">
        {projects.map((p) => {
          const manager = users.find((u) => u.id === p.managerId);
          const batchCount = batches.filter((b) => b.projectId === p.id).length;
          return (
            <Card key={p.id} className={wide ? 'flex-row items-center gap-6 px-7 py-6' : 'gap-5 px-5 py-5'}>
              <View className="min-w-0 flex-1 flex-row items-center gap-4">
                <View className="h-10 w-10 items-center justify-center">
                  <Folder size={22} color={colors.primary} />
                </View>
                <View className="flex-1 gap-1">
                  <Text className="font-sans-black text-[20px] leading-[24px] tracking-[-0.4px] text-ink">{p.name}</Text>
                  <Text className="font-sans-semibold text-[12px] tracking-[0.36px] text-ink-muted">{p.code}</Text>
                  <Text className="pt-0.5 font-sans text-[14px] leading-[21px] text-ink-muted">
                    {p.description || 'Sem descrição.'}
                  </Text>
                </View>
              </View>

              <View className={wide ? 'w-[200px] shrink-0 gap-1' : 'gap-1'}>
                <Text className="font-sans-semibold text-[12px] text-ink-muted">Gestor</Text>
                <Text numberOfLines={1} className="font-sans-semibold text-[14px] text-ink">
                  {manager?.email ?? p.managerName}
                </Text>
              </View>

              <View className={wide ? 'flex-row items-center gap-6' : 'flex-row flex-wrap items-center gap-x-8 gap-y-4'}>
                <View className={wide ? 'w-[48px] shrink-0 gap-1' : 'gap-1'}>
                  <Text className="font-sans-semibold text-[12px] text-ink-muted">Lotes</Text>
                  <Text className="font-sans-semibold text-[14px] text-ink">{batchCount}</Text>
                </View>

                <View className={wide ? 'w-[92px] shrink-0 gap-1' : 'gap-1'}>
                  <Text className="font-sans-semibold text-[12px] text-ink-muted">Criado em</Text>
                  <Text className="font-sans-semibold text-[14px] text-ink">
                    {new Date(p.createdAt).toLocaleDateString('pt-BR')}
                  </Text>
                </View>

                <View className={wide ? 'w-[96px] shrink-0' : undefined}>
                  <StatusDot label={STATUS_LABEL[p.status]} active={p.status === 'ativo'} />
                </View>
                <View className={wide ? 'w-[72px] shrink-0 items-end' : 'ml-auto'}>
                  <Button label="Editar" variant="outline" size="sm" onPress={() => openEdit(p)} />
                </View>
              </View>
            </Card>
          );
        })}
      </View>

      <Dialog
        visible={open}
        onClose={() => setOpen(false)}
        title="Novo projeto"
        subtitle="Título do estudo e gestor responsável."
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setOpen(false)} />
            <Button label="Criar projeto" onPress={submit} loading={pending} disabled={!name.trim() || !chosen} />
          </>
        }
      >
        <TextField
          label="Nome do projeto"
          value={name}
          onChangeText={setName}
          placeholder="Ex.: Contagem de objetos em imagens de campo"
        />
        <TextField
          label="Descrição e protocolo"
          optional="opcional"
          value={description}
          onChangeText={setDescription}
          multiline
          placeholder="Objetivos, amostragem e critérios de marcação"
        />
        <View className="gap-1.5">
          <Select
            label="Gestor responsável"
            value={chosen}
            onChange={setManagerId}
            options={managers.map((m) => ({ value: m.id, label: m.email, description: m.name }))}
          />
          <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
            Só gestores ativos. O gestor não avalia o próprio projeto.
          </Text>
        </View>
        <View className="gap-1.5">
          <Text className="font-sans-semibold text-[13px] text-ink">Metadados das imagens</Text>
          <Segmented
            value={metadata}
            onChange={setMetadata}
            options={[
              { value: 'remover', label: 'Remover' },
              { value: 'manter', label: 'Manter' },
            ]}
          />
          <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
            {metadata === 'remover'
              ? 'O app tira EXIF, XMP, IPTC e textos do TIFF (data, aparelho, GPS, autor) antes do envio. Recomendado para imagens de saúde ou com dados pessoais.'
              : 'As imagens vão com os metadados originais (data, aparelho, GPS, autor). Use quando eles fazem parte do dado e não identificam pessoas.'}{' '}
            A escolha não muda depois que o projeto é criado.
          </Text>
        </View>
      </Dialog>

      <Dialog
        visible={!!editing}
        onClose={() => setEditing(null)}
        title="Editar projeto"
        subtitle={editing ? `${editing.code} · o código não muda. Metadados das imagens: ${editing.keepMetadata ? 'mantidos' : 'removidos'}.` : undefined}
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setEditing(null)} />
            <Button label="Salvar projeto" onPress={submitEdit} loading={savingEdit} disabled={editName.trim().length < 3 || !editManagerId} />
          </>
        }
      >
        <TextField label="Nome do projeto" value={editName} onChangeText={setEditName} />
        <TextField label="Descrição e protocolo" optional="opcional" value={editDescription} onChangeText={setEditDescription} multiline />
        <Select label="Situação" value={editStatus} onChange={(v) => setEditStatus(v as Project['status'])} options={STATUS_OPTIONS} />
        <View className="gap-1.5">
          <Select
            label="Gestor responsável"
            value={editManagerId}
            onChange={setEditManagerId}
            options={editManagers.map((m) => ({ value: m.id, label: m.email, description: m.name }))}
          />
          <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
            Um gestor por projeto. Ao trocar, o gestor anterior perde o acesso ao projeto. Quem já anotou
            neste projeto não pode ser o gestor dele.
          </Text>
        </View>
      </Dialog>
    </Screen>
  );
}
