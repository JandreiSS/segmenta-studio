// Projetos com as imagens no Google Drive e cadastro aberto.
import { chamou, comToken, post, resposta, restaurar, rpc, simular, tabela, tokenValido, USUARIO } from './_fake.ts';
import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { driveFileOf, parseFolderId } from '../_shared/drive.ts';
import { handler as signup } from '../auth-signup/handler.ts';
import { handler as sync } from '../drive-sync/handler.ts';
import { handler as download } from '../r2-download-url/handler.ts';

Deno.env.set('GOOGLE_API_KEY', 'chave-google-teste');
const PASTA = '1AbCdEfGhIjKlMnOpQrStUvWxYz';
const SHA = 'a'.repeat(64);

Deno.test('reconhece o link da pasta em vários formatos', () => {
  assertEquals(parseFolderId(`https://drive.google.com/drive/folders/${PASTA}?usp=sharing`), PASTA);
  assertEquals(parseFolderId(`https://drive.google.com/open?id=${PASTA}`), PASTA);
  assertEquals(parseFolderId(` ${PASTA} `), PASTA);
  assertEquals(parseFolderId('https://exemplo.com/nada'), null);
  assertEquals(driveFileOf('drive:lote:arquivo123'), 'arquivo123');
  assertEquals(driveFileOf('projects/p/b/x.png'), null);
});

// --- drive-sync ------------------------------------------------------------------------

const lote = (storage = 'drive', manager = USUARIO.id) =>
  tabela('batches', [{ id: 'lote-1', drive_folder_id: PASTA, projects: { manager_id: manager, status: 'ativo', storage } }]);

const google = (arquivos: unknown[], pastaStatus = 200) => (c: { host: string; path: string }) => {
  if (c.host !== 'www.googleapis.com') return undefined;
  if (c.path.startsWith(`/drive/v3/files/${PASTA}?`)) {
    return pastaStatus === 200 ? resposta({ id: PASTA, mimeType: 'application/vnd.google-apps.folder' }) : resposta({ error: { code: 404 } }, 404);
  }
  if (c.path.startsWith('/drive/v3/files?')) return resposta({ files: arquivos });
  return undefined;
};

const registra = (c: { path: string; body: unknown }) => {
  if (c.path !== '/rest/v1/rpc/register_drive_image') return undefined;
  const b = c.body as { p_file_id: string };
  if (b.p_file_id === 'arquivo-ja-0001') return resposta({ ok: true, status: 'already' });
  return resposta({ ok: true, status: 'uploaded', code: 'LT01-0001' });
};

Deno.test('sincroniza: registra os JPG/PNG novos e recusa o resto', async () => {
  simular(tokenValido, lote(), registra, google([
    { id: 'arquivo-novo-0001', name: 'a.png', mimeType: 'image/png', size: '100', sha256Checksum: SHA, imageMediaMetadata: { width: 10, height: 20 } },
    { id: 'arquivo-ja-0001', name: 'b.jpg', mimeType: 'image/jpeg', size: '100', sha256Checksum: SHA, imageMediaMetadata: { width: 10, height: 20 } },
    { id: 'arquivo-doc-0001', name: 'notas.pdf', mimeType: 'application/pdf', size: '100' },
    { id: 'subpasta-000001', name: 'outra', mimeType: 'application/vnd.google-apps.folder' },
  ]));
  const res = await sync(post({ batch_id: 'lote-1' }, comToken));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.imported, ['LT01-0001']);
  assertEquals(body.already, 1);
  assertEquals(body.rejected.length, 1);
  assertEquals(body.ignored, 1);
  const pedido = chamou('POST', 'register_drive_image')[0].body as Record<string, unknown>;
  assertEquals(pedido.p_user_id, USUARIO.id);
  assertEquals(pedido.p_width_px, 10);
  restaurar();
});

Deno.test('pasta que não é pública: 404 com a instrução de compartilhar', async () => {
  simular(tokenValido, lote(), google([], 404));
  const res = await sync(post({ batch_id: 'lote-1' }, comToken));
  assertEquals(res.status, 404);
  assertStringIncludes((await res.json()).error, 'Qualquer pessoa com o link');
  restaurar();
});

Deno.test('lote de outro gestor ou de projeto do R2: não sincroniza', async () => {
  simular(tokenValido, lote('drive', 'outra-pessoa'));
  assertEquals((await sync(post({ batch_id: 'lote-1' }, comToken))).status, 404);
  simular(tokenValido, lote('r2'));
  assertEquals((await sync(post({ batch_id: 'lote-1' }, comToken))).status, 409);
  restaurar();
});

// --- anotações prontas (YOLO/LabelMe) no Drive ---------------------------------------------

const IMG = (id: string, name: string) =>
  ({ id, name, mimeType: 'image/jpeg', size: '100', sha256Checksum: SHA, imageMediaMetadata: { width: 10, height: 20 } });
const TXT = (id: string, name: string) => ({ id, name, mimeType: 'text/plain', size: '40' });

/** Pasta do lote com images/ e labels/ (como o kfold do YOLO). */
const arvore = (c: { host: string; path: string }) => {
  if (c.host !== 'www.googleapis.com') return undefined;
  if (c.path.startsWith(`/drive/v3/files/${PASTA}?`)) return resposta({ id: PASTA, mimeType: 'application/vnd.google-apps.folder' });
  if (c.path.startsWith('/drive/v3/files?')) {
    const q = new URL(`https://x${c.path}`).searchParams.get('q') ?? '';
    if (q.includes(PASTA)) {
      return resposta({ files: [
        { id: 'pasta-imagens-01', name: 'images', mimeType: 'application/vnd.google-apps.folder' },
        { id: 'pasta-rotulos-01', name: 'labels', mimeType: 'application/vnd.google-apps.folder' },
        { id: 'pasta-resultados', name: 'Resultados', mimeType: 'application/vnd.google-apps.folder' },
      ] });
    }
    if (q.includes('pasta-imagens-01')) return resposta({ files: [IMG('arquivo-novo-0001', 'roi_01.jpg'), IMG('arquivo-ja-0001', 'roi_02.jpg')] });
    if (q.includes('pasta-rotulos-01')) return resposta({ files: [TXT('rotulo-01', 'roi_01.txt'), TXT('rotulo-02', 'roi_02.txt'), TXT('rotulo-99', 'roi_99.txt')] });
    return resposta({ files: [] });
  }
  if (c.path.startsWith('/drive/v3/files/rotulo-01?')) return new Response('0 0.5 0.5 0.2 0.1\n1 0.1 0.1 0.1 0.1\n');
  if (c.path.startsWith('/drive/v3/files/rotulo-02?')) return new Response('1 0.5 0.5 0.2 0.2\n');
  return undefined;
};

const registraComVersao = (c: { path: string; body: unknown }) => {
  if (c.path !== '/rest/v1/rpc/register_drive_image') return undefined;
  const b = c.body as { p_file_id: string };
  if (b.p_file_id === 'arquivo-ja-0001') return resposta({ ok: true, status: 'already' });
  return resposta({ ok: true, status: 'uploaded', code: 'LT01-0001', image_version_id: 'versao-nova' });
};

Deno.test('prévia: lê images/ e labels/, liga pelo nome e devolve as classes', async () => {
  simular(tokenValido, lote(), arvore);
  const body = await (await sync(post({ batch_id: 'lote-1', preview: true }, comToken))).json();
  assertEquals([body.images, body.annotation_files, body.matched], [2, 3, 2]);
  assertEquals(body.classes, [{ name: '0', count: 1 }, { name: '1', count: 2 }]);
  assertEquals(body.has_shapes, true);
  assertEquals(chamou('POST', 'register_drive_image').length, 0);
  restaurar();
});

Deno.test('com anotações: grava a pré-anotação na imagem nova e na já registrada sem uma', async () => {
  simular(tokenValido, lote(), arvore, registraComVersao, rpc('set_pre_annotation', { ok: true, marks: 1 }),
    tabela('image_versions', [{ id: 'versao-antiga', pre_annotation: null }]));
  const res = await sync(post({ batch_id: 'lote-1', annotations: { mapping: { 0: 'reagente', 1: null }, mode: 'caixas' } }, comToken));
  const body = await res.json();
  assertEquals(body.imported, ['LT01-0001']);
  const gravadas = chamou('POST', 'set_pre_annotation').map((c) => c.body as { p_image_version_id: string; p_marks: { label: string; type: string }[] });
  // roi_01: só a classe 0 (a 1 ficou "não importar"); roi_02 só tinha a classe 1, então nada.
  assertEquals(gravadas.map((g) => [g.p_image_version_id, g.p_marks.length, g.p_marks[0].label, g.p_marks[0].type]), [['versao-nova', 1, 'reagente', 'box']]);
  assertEquals(body.pre_annotated, 1);
  restaurar();
});

// --- r2-download-url com imagem do Drive -------------------------------------------------

Deno.test('imagem do Drive: devolve o endereço do arquivo público', async () => {
  simular(tokenValido, tabela('image_versions', [{ id: 'v1', storage_key: 'drive:lote-1:arquivo-novo-0001', preview_storage_key: null }]));
  const body = await (await download(post({ image_version_id: 'v1' }, comToken))).json();
  const url = new URL(body.url);
  assertEquals(url.host, 'www.googleapis.com');
  assertEquals(url.pathname, '/drive/v3/files/arquivo-novo-0001');
  assertEquals(url.searchParams.get('alt'), 'media');
  restaurar();
});

// --- auth-signup ---------------------------------------------------------------------------

const NOVA = { name: 'Pessoa Nova', email: ' Nova@Teste.Local ', password: 'aaaaaaaaa1', accept_terms: true };
const criado = (c: { method: string; path: string }) =>
  c.method === 'POST' && c.path === '/auth/v1/admin/users' ? resposta({ id: 'novo-id', email: 'nova@teste.local' }) : undefined;

Deno.test('cadastro aberto: conta confirmada, papéis e self_signup no app_metadata', async () => {
  simular(rpc('count_recent_signups', { ip: 0, dia: 0 }), rpc('log_signup', null), criado);
  const res = await signup(post(NOVA));
  assertEquals(res.status, 200);
  const corpo = chamou('POST', '/auth/v1/admin/users')[0].body as Record<string, unknown>;
  assertEquals(corpo.email, 'nova@teste.local');
  assertEquals(corpo.app_metadata, { roles: ['gestor', 'avaliador', 'validador'], self_signup: true });
  assertEquals(chamou('POST', 'log_signup').length, 1);
  restaurar();
});

Deno.test('cadastro aberto: senha fraca, sem aceite ou acima do limite não cria', async () => {
  simular(rpc('count_recent_signups', { ip: 0, dia: 0 }), criado);
  assertEquals((await signup(post({ ...NOVA, password: 'curta1' }))).status, 400);
  assertEquals((await signup(post({ ...NOVA, accept_terms: false }))).status, 400);
  simular(rpc('count_recent_signups', { ip: 5, dia: 5 }), criado);
  assertEquals((await signup(post(NOVA))).status, 429);
  assertEquals(chamou('POST', '/auth/v1/admin/users').length, 0);
  restaurar();
});
