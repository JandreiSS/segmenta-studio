// R-06 · r2-upload-url (RF-08, RF-11): só o gestor do projeto recebe a URL de envio;
// arquivo repetido é avisado antes do envio; a chave no bucket vem do hash.
import { chamadas, comToken, post, restaurar, rpc, simular, tabela, tokenValido, USUARIO } from './_fake.ts';
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { handler } from '../r2-upload-url/handler.ts';

const SHA = 'a'.repeat(64);
const PEDIDO = { batch_id: 'lote-1', sha256: SHA, mime_type: 'image/png', size_bytes: 1024 };
const semUso = rpc('storage_used_bytes', 0);
const lote = (managerId: string, status = 'ativo') => ({
  id: 'lote-1', project_id: 'proj-1', projects: { manager_id: managerId, status },
});

Deno.test('o gestor do projeto recebe a URL de PUT assinada, com a chave derivada do hash', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), semUso);
  const res = await handler(post(PEDIDO, comToken));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.duplicate, false);
  assertEquals(body.storage_key, `projects/proj-1/batches/lote-1/${SHA}.png`);
  const url = new URL(body.upload_url);
  assertEquals(url.pathname, `/ki67-teste/projects/proj-1/batches/lote-1/${SHA}.png`);
  assertEquals(url.searchParams.get('X-Amz-Expires'), '600');
  assert(url.searchParams.get('X-Amz-Signature'));
  restaurar();
});

Deno.test('o lote é consultado com o token do usuário (RLS)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), semUso);
  await handler(post(PEDIDO, comToken));
  const consulta = chamadas.find((c) => c.path.startsWith('/rest/v1/batches'));
  assertEquals(consulta?.headers.get('authorization'), comToken.Authorization);
  restaurar();
});

Deno.test('quem não é o gestor do projeto: 404, como se o lote não existisse', async () => {
  simular(tokenValido, tabela('batches', [lote('outro-gestor')]));
  assertEquals((await handler(post(PEDIDO, comToken))).status, 404);
  restaurar();
});

Deno.test('lote invisível pelo RLS: 404', async () => {
  simular(tokenValido, tabela('batches', []));
  assertEquals((await handler(post(PEDIDO, comToken))).status, 404);
  restaurar();
});

Deno.test('projeto encerrado: 409', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id, 'concluido')]));
  assertEquals((await handler(post(PEDIDO, comToken))).status, 409);
  restaurar();
});

Deno.test('arquivo já cadastrado no mesmo projeto: avisa a duplicata e não devolve URL (RF-11)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]),
    tabela('image_versions', [{ id: 'v9', images: { code: 'LT01-0007', project_id: 'proj-1' } }]));
  const body = await (await handler(post(PEDIDO, comToken))).json();
  assertEquals(body, { duplicate: true, existing_code: 'LT01-0007' });
  restaurar();
});

Deno.test('duplicata de OUTRO projeto: avisa sem revelar o código da imagem alheia', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]),
    tabela('image_versions', [{ id: 'v9', images: { code: 'LT01-0007', project_id: 'proj-2' } }]));
  const body = await (await handler(post(PEDIDO, comToken))).json();
  assertEquals(body, { duplicate: true, existing_code: null });
  restaurar();
});

for (const [motivo, pedido] of Object.entries({
  'hash inválido': { ...PEDIDO, sha256: 'xyz' },
  'formato não aceito': { ...PEDIDO, mime_type: 'image/gif' },
  'arquivo vazio': { ...PEDIDO, size_bytes: 0 },
  'acima de 50 MB': { ...PEDIDO, size_bytes: 50 * 1024 * 1024 + 1 },
})) {
  Deno.test(`recusa antes de consultar o banco: ${motivo} (400)`, async () => {
    simular(tokenValido);
    assertEquals((await handler(post(pedido, comToken))).status, 400);
    assertEquals(chamadas.filter((c) => c.path.startsWith('/rest/')).length, 0);
    restaurar();
  });
}

// R-11 (S1): a URL de envio amarra tamanho, tipo e o SHA-256 informado. O R2 recusa um PUT
// com qualquer um deles diferente do que foi assinado.
const hexParaBase64 = (hex: string) => btoa(String.fromCharCode(...hex.match(/../g)!.map((b) => parseInt(b, 16))));

Deno.test('a URL assinada carrega Content-Length, Content-Type e o checksum SHA-256 (R-11)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), semUso);
  const body = await (await handler(post(PEDIDO, comToken))).json();
  const assinados = new URL(body.upload_url).searchParams.get('X-Amz-SignedHeaders')!.split(';');
  for (const h of ['content-length', 'content-type', 'host', 'x-amz-checksum-sha256']) {
    assert(assinados.includes(h), `${h} precisa estar entre os cabeçalhos assinados (${assinados.join(';')})`);
  }
  restaurar();
});

Deno.test('devolve ao app os cabeçalhos que o PUT precisa mandar, com o checksum em base64 (R-11)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), semUso);
  const body = await (await handler(post(PEDIDO, comToken))).json();
  assertEquals(body.headers, { 'Content-Type': 'image/png', 'x-amz-checksum-sha256': hexParaBase64(SHA) });
  restaurar();
});

// R-12: com `quarantine: true`, o arquivo vai para a quarentena; só a r2-confirm-upload,
// depois de conferir o arquivo, grava em projects/. Sem a opção, nada muda (app atual).
Deno.test('com quarantine: true, a URL de envio aponta para a quarentena do lote (R-12)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), semUso);
  const body = await (await handler(post({ ...PEDIDO, quarantine: true }, comToken))).json();
  assertEquals(body.storage_key, `quarantine/proj-1/lote-1/${SHA}.png`);
  assertEquals(new URL(body.upload_url).pathname, `/ki67-teste/quarantine/proj-1/lote-1/${SHA}.png`);
  restaurar();
});

Deno.test('sem a opção quarantine, a chave continua em projects/ (o app atual não quebra) (R-12)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), semUso);
  const body = await (await handler(post(PEDIDO, comToken))).json();
  assert(body.storage_key.startsWith('projects/'));
  restaurar();
});

// Cota: o bucket nunca passa de R2_QUOTA_GB (padrão 9 GB), para a conta ficar no plano gratuito.
const GB = 1024 ** 3;

Deno.test('cota: com espaço sobrando, o envio segue', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), rpc('storage_used_bytes', 8 * GB));
  assertEquals((await handler(post(PEDIDO, comToken))).status, 200);
  restaurar();
});

Deno.test('cota: o envio que passaria de 9 GB é recusado (507) e não recebe URL', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), rpc('storage_used_bytes', 9 * GB - 100));
  const res = await handler(post({ ...PEDIDO, size_bytes: 1000 }, comToken));
  assertEquals(res.status, 507);
  const body = await res.json();
  assertEquals(body.upload_url, undefined);
  assert(body.error.includes('cheio'));
  restaurar();
});

Deno.test('cota: R2_QUOTA_GB muda o limite', async () => {
  Deno.env.set('R2_QUOTA_GB', '1');
  try {
    simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []), rpc('storage_used_bytes', GB));
    assertEquals((await handler(post(PEDIDO, comToken))).status, 507);
  } finally {
    Deno.env.delete('R2_QUOTA_GB');
    restaurar();
  }
});

Deno.test('cota: sem como conferir o espaço usado, recusa (503)', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]), tabela('image_versions', []),
    rpc('storage_used_bytes', { message: 'falhou' }, 500));
  assertEquals((await handler(post(PEDIDO, comToken))).status, 503);
  restaurar();
});

Deno.test('cota: duplicata é avisada sem consultar a cota', async () => {
  simular(tokenValido, tabela('batches', [lote(USUARIO.id)]),
    tabela('image_versions', [{ id: 'v9', images: { code: 'LT01-0007', project_id: 'proj-1' } }]));
  assertEquals((await (await handler(post(PEDIDO, comToken))).json()).duplicate, true);
  restaurar();
});
