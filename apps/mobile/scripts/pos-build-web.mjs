// O `wrangler pages deploy` ignora qualquer pasta chamada node_modules, e o
// Expo exporta fontes e ícones em dist/assets/node_modules/... Sem este passo,
// o site publicado fica sem as fontes (Manrope, Inter, JetBrains Mono).
// Renomeia a pasta para dist/assets/pkgs e corrige as referências nos arquivos.
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const de = join(dist, 'assets', 'node_modules');
const para = join(dist, 'assets', 'pkgs');

if (!existsSync(de)) {
  console.log('pos-build-web: nada a renomear');
  process.exit(0);
}
renameSync(de, para);

let alterados = 0;
function percorrer(pasta) {
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) {
      percorrer(caminho);
    } else if (/\.(js|html|json|css|map)$/.test(nome)) {
      const texto = readFileSync(caminho, 'utf8');
      const novo = texto.replaceAll('assets/node_modules/', 'assets/pkgs/');
      if (novo !== texto) {
        writeFileSync(caminho, novo);
        alterados++;
      }
    }
  }
}
percorrer(dist);
console.log(`pos-build-web: assets/node_modules -> assets/pkgs (${alterados} arquivos corrigidos)`);
