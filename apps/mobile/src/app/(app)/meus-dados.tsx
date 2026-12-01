import { Download, ShieldCheck } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout, Card, KeyValue, PageHeader } from '@/components/ui/Card';
import { Screen } from '@/components/ui/Screen';
import { isDemo } from '@/data/mode';
import { demoMyData, exportMyData, myDataFileName } from '@/data/repo';
import { saveTextFile } from '@/services/download';
import { useAppStore } from '@/state/appStore';
import { useSubmitOnce } from '@/utils/submitGuard';

// Meus dados (R-21, art. 18 da LGPD): qualquer usuário baixa tudo o que o sistema guarda
// sobre ele. O arquivo nunca traz dados de outras pessoas. Ver docs/07-privacidade-lgpd.md.
export default function MyDataScreen() {
  const user = useAppStore((s) => s.currentUser);
  const showToast = useAppStore((s) => s.showToast);

  const { submit, pending } = useSubmitOnce(async () => {
    if (!user) return;
    try {
      const { analyses, auditLogs } = useAppStore.getState();
      const data = isDemo ? demoMyData({ user, analyses, auditLogs }) : await exportMyData();
      await saveTextFile(myDataFileName(), JSON.stringify(data, null, 2), 'application/json');
      showToast('Arquivo com os seus dados baixado. A exportação ficou registrada no log.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Não foi possível exportar os seus dados.');
    }
  });

  if (!user) return null;
  return (
    <Screen maxWidth={760}>
      <PageHeader title="Meus dados" description="O que o sistema guarda sobre você, e como baixar uma cópia." />
      <View className="gap-6">
        <Card className="gap-1 p-7">
          <KeyValue label="Nome" value={user.name} bordered />
          <KeyValue label="E-mail" value={user.email} bordered />
          <KeyValue label="Papéis" value={user.roles.join(', ')} bordered />
          {user.institution ? <KeyValue label="Instituição" value={user.institution} /> : null}
        </Card>

        <Card className="gap-4 p-7">
          <Text className="font-sans-black text-[18px] text-ink">Baixar uma cópia dos meus dados</Text>
          <Text className="font-sans text-[14px] leading-[21px] text-ink-muted">
            O arquivo (JSON) traz o seu perfil, as equipes de que você participa ou participou, as suas análises com todas
            as versões, as validações que você fez, os seus pedidos de reavaliação e o registro das suas atividades, além
            do que outras pessoas fizeram sobre você (sem os dados delas).
          </Text>
          <Callout tone="info" icon={ShieldCheck}>
            Ele não traz dados de outras pessoas nem as imagens das lâminas. Cada exportação fica registrada no log de auditoria.
          </Callout>
          <View className="flex-row justify-end">
            <Button label="Baixar meus dados" icon={Download} onPress={submit} loading={pending} />
          </View>
        </Card>
      </View>
    </Screen>
  );
}
