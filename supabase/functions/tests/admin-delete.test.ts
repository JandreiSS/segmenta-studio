// Exclusão pelo admin: imagem (banco + arquivo no R2) e anonimização de usuário.
import { chamou, comToken, post, r2Bucket, restaurar, rpc, simular, tokenValido } from './_fake.ts';
import { assertEquals } from 'jsr:@std/assert@1';
import { handler } from '../admin-delete/handler.ts';

const IMAGEM = '00000000-0000-4000-8000-0000000000c1';
const PESSOA = '00000000-0000-4000-8000-0000000000aa';
const CHAVE = 'projects/p1/batches/b1/' + 'a'.repeat(64) + '.png';

const sessao = (s: Record<string, unknown> = {}) =>
  rpc('my_session', { is_active: true, roles: ['admin'], two_factor_required: false, two_factor_verified: true, ...s });

Deno.test('o admin exclui a imagem: o banco tira o registro e a função apaga o arquivo no R2', async () => {
  const bucket = new Map([[CHAVE, new Uint8Array([1])], ['projects/outra.png', new Uint8Array([2])]]);
  simular(tokenValido, sessao(), rpc('admin_purge_image', { ok: true, code: 'LT01-0001', analyses: 2, keys: [CHAVE] }), r2Bucket(bucket));
  const res = await handler(post({ kind: 'image', image_id: IMAGEM }, comToken));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true, code: 'LT01-0001', analyses: 2, files: 1, files_failed: 0 });
  assertEquals([...bucket.keys()], ['projects/outra.png']);
  restaurar();
});

Deno.test('quem não é admin não exclui nada', async () => {
  simular(tokenValido, sessao({ roles: ['gestor'] }));
  assertEquals((await handler(post({ kind: 'image', image_id: IMAGEM }, comToken))).status, 403);
  assertEquals((await handler(post({ kind: 'user', user_id: PESSOA }, comToken))).status, 403);
  assertEquals(chamou('POST', 'admin_purge_image').length + chamou('POST', 'admin_anonymize_user').length, 0);
  restaurar();
});

Deno.test('o admin anonimiza o usuário; os erros do banco viram mensagens', async () => {
  simular(tokenValido, sessao(), rpc('admin_anonymize_user', { ok: true }));
  assertEquals((await handler(post({ kind: 'user', user_id: PESSOA }, comToken))).status, 200);
  simular(tokenValido, sessao(), rpc('admin_anonymize_user', { ok: false, error: 'IS_ADMIN' }));
  assertEquals((await handler(post({ kind: 'user', user_id: PESSOA }, comToken))).status, 409);
  assertEquals((await handler(post({ kind: 'user', user_id: 'nao-e-uuid' }, comToken))).status, 400);
  restaurar();
});
