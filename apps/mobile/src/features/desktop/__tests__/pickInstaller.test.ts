import { pickInstaller } from '../installer';

const A = ['latest.json', 'S_0.3.1_amd64.AppImage', 'S_0.3.1_amd64.AppImage.sig', 'S_0.3.1_amd64.deb', 'S_0.3.1_amd64.deb.sig',
  'S_0.3.1_x64-setup.exe', 'S_0.3.1_x64-setup.exe.sig', 'S_0.3.1_x64_en-US.msi'].map((name) => ({ name, browser_download_url: `u/${name}` }));

it('Windows baixa o -setup.exe; Linux o .deb; Fedora e openSUSE o AppImage; nunca o .sig', () => {
  expect(pickInstaller(A, 'Windows')).toBe('u/S_0.3.1_x64-setup.exe');
  expect(pickInstaller(A, 'Linux', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64)')).toBe('u/S_0.3.1_amd64.deb');
  expect(pickInstaller(A, 'Linux', 'Mozilla/5.0 (X11; Fedora; Linux x86_64)')).toBe('u/S_0.3.1_amd64.AppImage');
  expect(pickInstaller([], 'Windows')).toBeNull();
});
