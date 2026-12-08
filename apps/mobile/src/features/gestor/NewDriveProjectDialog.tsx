import { router } from 'expo-router';
import { FolderOpen } from 'lucide-react-native';
import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/Field';
import { useAppStore } from '@/state/appStore';
import { newRequestId, useSubmitOnce } from '@/utils/submitGuard';

/**
 * Projeto com as imagens no Google Drive de quem cria. Quem cria vira o gestor dele:
 * monta os lotes (uma pasta do Drive cada), convida a equipe pelo e-mail e acompanha.
 */
export function NewDriveProjectDialog({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const createDriveProject = useAppStore((s) => s.createDriveProject);
  const showToast = useAppStore((s) => s.showToast);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);

  const { submit, pending } = useSubmitOnce(async () => {
    const result = await createDriveProject(name, description, requestId);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(`Projeto criado: ${name.trim()}. Agora crie um lote com a pasta do Drive.`, 'success');
    setName('');
    setDescription('');
    setRequestId(newRequestId());
    onClose();
    router.push('/gestor/lotes');
  });

  return (
    <Dialog
      visible={visible}
      onClose={onClose}
      title="Novo projeto"
      subtitle="As imagens ficam numa pasta do seu Google Drive; as anotações ficam no Segmenta."
      maxWidth={580}
      footer={
        <>
          <Button label="Cancelar" variant="neutral" onPress={onClose} />
          <Button label="Criar projeto" onPress={submit} loading={pending} disabled={name.trim().length < 3} />
        </>
      }
    >
      <TextField label="Nome do projeto" value={name} onChangeText={setName} placeholder="Ex.: Contagem de objetos em imagens de campo" />
      <TextField
        label="Descrição"
        optional="opcional"
        value={description}
        onChangeText={setDescription}
        multiline
        placeholder="Objetivo, critérios de marcação, origem das imagens"
      />
      <Callout tone="info" icon={FolderOpen} title="Como funciona">
        {'1. Crie o projeto.\n2. Em Lotes, cole o link de uma pasta do Google Drive com as imagens (JPG ou PNG), compartilhada como "Qualquer pessoa com o link".\n3. Em Equipe, convide avaliadores e validadores pelo e-mail da conta deles no Segmenta.\n4. Em Atribuição, distribua as imagens.\n\nAs imagens ficam no seu Drive como estão, com os metadados (data, aparelho, GPS). Se forem de saúde ou tiverem dados pessoais, remova os metadados antes de colocá-las na pasta.'}
      </Callout>
    </Dialog>
  );
}
