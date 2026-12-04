import { Download } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';

interface UpdateInfo {
  version: string;
  current: string;
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** `invoke` do Tauri, só dentro do app de desktop. */
function desktopInvoke(): Invoke | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const t = (window as unknown as { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__;
  return t?.core?.invoke ?? null;
}

/**
 * No app de desktop: ao abrir, procura uma versão nova no GitHub e oferece atualizar.
 * A atualização baixa o instalador assinado, instala e reinicia o app. "Depois" pergunta
 * de novo na próxima vez que o app abrir.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const invoke = desktopInvoke();
    if (!invoke) return;
    // Sem rede ou sem release nova: segue sem avisar nada.
    invoke<UpdateInfo | null>('update_check')
      .then((info) => setUpdate(info ?? null))
      .catch(() => undefined);
  }, []);

  const install = async () => {
    const invoke = desktopInvoke();
    if (!invoke) return;
    setInstalling(true);
    setError(null);
    try {
      await invoke('update_install');
    } catch (e) {
      setError(typeof e === 'string' ? e : e instanceof Error ? e.message : 'Não foi possível atualizar.');
      setInstalling(false);
    }
  };

  if (!update) return null;
  return (
    <Dialog
      visible
      onClose={() => (installing ? undefined : setUpdate(null))}
      title="Nova versão disponível"
      subtitle={`Segmenta Studio ${update.version} (você está na ${update.current}).`}
      maxWidth={480}
      footer={
        <>
          <Button label="Depois" variant="neutral" onPress={() => setUpdate(null)} disabled={installing} />
          <Button label="Atualizar agora" icon={Download} onPress={install} loading={installing} />
        </>
      }
    >
      <Text className="font-sans text-[14px] leading-[20px] text-ink">
        O app baixa a versão nova, instala e abre de novo sozinho. Salve o que estiver anotando antes de atualizar.
      </Text>
      {error ? (
        <Callout tone="danger" title="A atualização falhou">
          {error}
        </Callout>
      ) : null}
    </Dialog>
  );
}
