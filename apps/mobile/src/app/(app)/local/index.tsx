import { router } from 'expo-router';
import { FolderOpen, HardDrive, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout, Card, EmptyState, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/Field';
import { Grid } from '@/components/ui/Grid';
import { Screen } from '@/components/ui/Screen';
import { createLocalProject } from '@/data/local/localData';
import { useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import { useSubmitOnce } from '@/utils/submitGuard';

/** Uso local (sem login): os projetos deste computador. */
export default function LocalProjectsScreen() {
  const projects = useAppStore((s) => s.projects);
  const batches = useAppStore((s) => s.batches);
  const showToast = useAppStore((s) => s.showToast);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const { submit: create, pending } = useSubmitOnce(async () => {
    if (!name.trim()) return;
    try {
      const id = await createLocalProject(name, description);
      await useAppStore.getState().refresh();
      setOpen(false);
      setName('');
      setDescription('');
      router.push(`/local/${id}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Não foi possível criar o projeto.', 'warning');
    }
  });

  return (
    <Screen maxWidth={1160}>
      <PageHeader
        title="Meus projetos"
        description="Projetos guardados neste computador. As imagens e as anotações não saem daqui."
        actions={<Button label="Novo projeto" icon={Plus} onPress={() => setOpen(true)} />}
      />

      <Callout tone="info" icon={HardDrive} title="Uso local, sem login">
        Tudo fica no armazenamento deste navegador (ou do app de desktop). Limpar os dados do navegador apaga os projetos: exporte as
        anotações para guardar uma cópia. Para anotação cega com outros avaliadores, entre com a sua conta.
      </Callout>

      {projects.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title="Nenhum projeto ainda"
          description="Crie um projeto, importe as suas imagens e comece a anotar."
        />
      ) : (
        <Grid cols={{ base: 1, md: 2, lg: 3 }} gap={24}>
          {projects.map((p) => {
            const b = batches.find((x) => x.id === p.id);
            return (
              <Card key={p.id} className="h-full justify-between gap-6 p-7">
                <View className="gap-2">
                  <Text numberOfLines={1} className="font-sans-black text-[22px] leading-[26px] text-ink">
                    {p.name}
                  </Text>
                  <Text numberOfLines={2} className="font-sans text-[14px] leading-[21px] text-ink-muted">
                    {p.description || 'Sem descrição.'}
                  </Text>
                </View>
                <View className="flex-row gap-4 border-t border-line pt-5">
                  <View className="flex-1 gap-1">
                    <Text className="font-sans-semibold text-[13px] text-ink-muted">Imagens</Text>
                    <Text className="font-sans-black text-[22px] text-ink">{b?.imagesCount ?? 0}</Text>
                  </View>
                  <View className="flex-1 gap-1">
                    <Text className="font-sans-semibold text-[13px] text-ink-muted">Finalizadas</Text>
                    <Text className="font-sans-black text-[22px] text-ink">{b?.completedImagesCount ?? 0}</Text>
                  </View>
                </View>
                <Button label="Abrir projeto" icon={FolderOpen} className="w-full" onPress={() => router.push(`/local/${p.id}`)} />
              </Card>
            );
          })}
        </Grid>
      )}

      <Dialog
        visible={open}
        onClose={() => setOpen(false)}
        title="Novo projeto"
        subtitle="O projeto começa com duas classes padrão; você pode renomear, trocar ou criar outras depois."
        footer={
          <>
            <Button label="Cancelar" variant="neutral" onPress={() => setOpen(false)} />
            <Button label="Criar projeto" onPress={create} loading={pending} disabled={!name.trim()} />
          </>
        }
      >
        <TextField label="Nome" value={name} onChangeText={setName} placeholder="Ex.: Contagem de núcleos – amostras 2026" />
        <TextField label="Descrição (opcional)" value={description} onChangeText={setDescription} multiline />
        <Text className="font-sans text-[12px] text-ink-muted" style={{ color: colors.inkSubtle }}>
          Nada é enviado à internet.
        </Text>
      </Dialog>
    </Screen>
  );
}
