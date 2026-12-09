export type DesktopOs = 'Windows' | 'Linux';

/**
 * Instalador da versão mais recente para o sistema: no Windows o "-setup.exe"; no Linux o
 * ".deb" (Ubuntu, Debian, Mint...) ou o ".AppImage" (Fedora, openSUSE e quando não há .deb).
 */
export function pickInstaller(assets: { name: string; browser_download_url: string }[], os: DesktopOs, userAgent = ''): string | null {
  const find = (re: RegExp) => assets.find((a) => re.test(a.name))?.browser_download_url ?? null;
  if (os === 'Windows') return find(/-setup\.exe$/i) ?? find(/\.msi$/i);
  const rpmFamily = /Fedora|Red Hat|SUSE|CentOS/i.test(userAgent);
  return rpmFamily ? find(/\.AppImage$/i) ?? find(/\.deb$/i) : find(/\.deb$/i) ?? find(/\.AppImage$/i);
}
