// R-13 (S3): roda antes do build de produção (npm run build:web). Falha se o app
// sairia sem Supabase configurado e sem EXPO_PUBLIC_DEMO=true, para um build de
// produção nunca cair sozinho no modo demonstração. Mesma regra de src/data/mode.ts.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const vars = { ...process.env };
const arquivo = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');
// Como o Expo: lê o .env, mas o que já está no ambiente vale mais. EXPO_NO_DOTENV=1 ignora o arquivo.
if (process.env.EXPO_NO_DOTENV !== '1' && existsSync(arquivo)) {
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(linha);
    if (m && vars[m[1]] === undefined) vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const url = vars.EXPO_PUBLIC_SUPABASE_URL ?? '';
const chave = vars.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
const configurado = /^https?:\/\/.+/.test(url) && chave.length > 20;
const demo = vars.EXPO_PUBLIC_DEMO === 'true';

if (!configurado && !demo) {
  console.error(
    'Build recusado (R-13): o app não tem Supabase configurado nem EXPO_PUBLIC_DEMO=true.\n' +
      'Preencha EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY em apps/mobile/.env,\n' +
      'ou, só para demonstração, defina EXPO_PUBLIC_DEMO=true.',
  );
  process.exit(1);
}
console.log(demo ? 'Ambiente: modo demonstração (EXPO_PUBLIC_DEMO=true).' : 'Ambiente: Supabase configurado.');
