import { Download } from 'lucide-react-native';
import { Linking, Platform, Pressable, Text } from 'react-native';

import { Button } from '@/components/ui/Button';
import { colors } from '@/theme/colors';

import { type DesktopOs, pickInstaller } from './installer';

/** Página da versão mais recente do app de desktop (instaladores para Windows e Linux). */
export const DESKTOP_RELEASES_URL = 'https://github.com/JandreiSS/segmenta-studio/releases/latest';

/**
 * Sistema do computador quando vale oferecer o app de desktop: só na web, fora do
 * próprio app (Tauri) e fora de celular e tablet. Mac fica de fora: não há instalador.
 */
export function desktopOsForDownload(): DesktopOs | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  const w = window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown };
  if (w.__TAURI__ || w.__TAURI_INTERNALS__) return null;
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return null;
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux|X11/i.test(ua) && !/CrOS/i.test(ua)) return 'Linux';
  return null;
}

const openReleases = () => {
  if (Platform.OS === 'web') window.open(DESKTOP_RELEASES_URL, '_blank', 'noopener');
  else void Linking.openURL(DESKTOP_RELEASES_URL);
};

const LATEST_RELEASE_API = 'https://api.github.com/repos/JandreiSS/segmenta-studio/releases/latest';

/** Baixa direto o instalador; se a consulta ao GitHub falhar, abre a página da versão. */
async function downloadInstaller(os: DesktopOs) {
  try {
    const res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(String(res.status));
    const release = (await res.json()) as { assets?: { name: string; browser_download_url: string }[] };
    const url = pickInstaller(release.assets ?? [], os, navigator.userAgent);
    if (!url) throw new Error('sem instalador');
    window.location.assign(url); // o GitHub responde como anexo: a página não sai daqui
  } catch {
    openReleases();
  }
}

/** Botão largo, para a tela de entrada. */
export function DownloadDesktopButton() {
  const os = desktopOsForDownload();
  if (!os) return null;
  return (
    <Button label={`Baixar o app para ${os}`} icon={Download} variant="neutral" size="lg" className="w-full" onPress={() => void downloadInstaller(os)} />
  );
}

/** Atalho discreto, para o cabeçalho. */
export function DownloadDesktopLink({ compact }: { compact?: boolean }) {
  const os = desktopOsForDownload();
  if (!os) return null;
  return (
    <Pressable
      onPress={() => void downloadInstaller(os)}
      accessibilityRole="link"
      accessibilityLabel={`Baixar o app de desktop para ${os}`}
      className="h-9 flex-row items-center gap-1.5 rounded-[8px] px-2.5 web:hover:bg-surface-alt"
    >
      <Download size={15} color={colors.primary} />
      {!compact ? <Text className="font-sans-semibold text-[13px] text-primary">App para {os}</Text> : null}
    </Pressable>
  );
}
