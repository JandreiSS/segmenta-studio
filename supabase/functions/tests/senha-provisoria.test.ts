// Senha provisória (RF-04): o admin cadastra (ou gera de novo) uma senha forte, mostrada
// uma vez; a pessoa troca no primeiro login. Só o servidor liga e desliga a marca
// must_change_password, e a troca confere a senha provisória.
import { chamadas, chamou, comToken, post, resposta, restaurar, rpc, simular, tokenValido, USUARIO } from './_fake.ts';
import { assert, assertEquals, assertMatch, assertNotEquals } from 'jsr:@std/assert@1';
import { handler as criar } from '../admin-create-user/handler.ts';
import { handler as gerarDeNovo } from '../admin-reset-password/handler.ts';
import { handler as trocar } from '../auth-change-password/handler.ts';
import { generateTempPassword, passwordProblem } from '../_shared/password.ts';

const OUTRA = '00000000-0000-4000-8000-0000000000aa';
const admin = (s: Record<string, unknown> = {}) =>
  rpc('my_session', { is_active: true, roles: ['admin'], two_factor_required: false, two_factor_verified: true, ...s });
const criado = (c: { method: string; path: string }) =>
  c.method === 'POST' && c.path === '/auth/v1/admin/users' ? resposta({ id: 'novo-id', email: 'nova@teste.local' }) : undefined;
const perfil = (c: { method: string; path: string }) =>
  c.method === 'PATCH' && c.path.startsWith('/rest/v1/profiles?') ? resposta([{ id: 'x' }]) : undefined;
const senhaAlterada = (c: { method: string; path: string }) =>
  c.method === 'PUT' && c.path.startsWith('/auth/v1/admin/users/') ? resposta({ id: 'x' }) : undefined;
const marca = () => chamadas.filter((c) => c.method === 'PATCH' && c.path.startsWith('/rest/v1/profiles?'))
  .map((c) => [(c.body as { must_change_password: boolean }).must_change_password, decodeURIComponent(c.path)]);

Deno.test('a senha gerada é forte: 12 caracteres, letras e números, sem caracteres confundíveis', () => {
  const senhas = new Set(Array.from({ length: 50 }, () => generateTempPassword()));
  assertEquals(senhas.size, 50);
  for (const s of senhas) {
    assertMatch(s, /^[A-HJ-NP-Za-km-z2-9]{12}$/);
    assert(/[a-z]/.test(s) && /[A-Z]/.test(s) && /[0-9]/.test(s));
  }
});

Deno.test('regras da senha nova', () => {
  assertEquals(passwordProblem('curta1'), 'A senha precisa ter ao menos 10 caracteres.');
  assertEquals(passwordProblem('sóletrasaqui'), 'A senha precisa ter letras e números.');
  assertEquals(passwordProblem('boa-senha-2026'), null);
});

Deno.test('cadastro com senha provisória: conta com a senha, marca ligada e a senha devolvida uma vez', async () => {
  simular(tokenValido, admin(), criado, perfil);
  const res = await criar(post({ name: 'Nova Pessoa', email: 'nova@teste.local', roles: ['avaliador'], modo: 'senha' }, comToken));
  assertEquals(res.status, 200);
  const body = await res.json();
  const corpo = chamou('POST', '/auth/v1/admin/users')[0].body as { password: string };
  assertEquals(body.temp_password, corpo.password);
  assertEquals(body.invite_sent, false);
  assertEquals(marca(), [[true, '/rest/v1/profiles?id=eq.novo-id']]);
  assertEquals(chamou('POST', '/auth/v1/recover').length, 0);
  restaurar();
});

Deno.test('o admin gera uma nova senha provisória para outra pessoa', async () => {
  simular(tokenValido, admin(), senhaAlterada, perfil);
  const res = await gerarDeNovo(post({ user_id: OUTRA }, comToken));
  const body = await res.json();
  assertEquals(res.status, 200);
  assertEquals((chamou('PUT', `/auth/v1/admin/users/${OUTRA}`)[0].body as { password: string }).password, body.temp_password);
  assertEquals(marca(), [[true, `/rest/v1/profiles?id=eq.${OUTRA}`]]);
  restaurar();
});

Deno.test('gerar senha provisória: só o admin, e nunca para a própria conta', async () => {
  simular(tokenValido, admin({ roles: ['gestor'] }));
  assertEquals((await gerarDeNovo(post({ user_id: OUTRA }, comToken))).status, 403);
  simular(tokenValido, admin());
  assertEquals((await gerarDeNovo(post({ user_id: USUARIO.id }, comToken))).status, 400);
  assertEquals(chamadas.filter((c) => c.method === 'PUT').length, 0);
  restaurar();
});

const pessoa = rpc('my_session', { is_active: true, roles: ['avaliador'], must_change_password: true });
const senhaAtual = (certa: boolean) => (c: { method: string; path: string }) =>
  c.method === 'POST' && c.path.startsWith('/auth/v1/token')
    ? certa ? resposta({ access_token: 't', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, refresh_token: 'r', user: { ...USUARIO, aud: 'authenticated' } }) : resposta({ error: 'invalid_grant', error_description: 'Invalid login credentials' }, 400)
    : undefined;

Deno.test('trocar: confere a senha provisória, grava a nova e desliga a marca', async () => {
  simular(tokenValido, pessoa, senhaAtual(true), senhaAlterada, perfil);
  const res = await trocar(post({ current_password: 'Provisoria23', new_password: 'minha-senha-2026' }, comToken));
  assertEquals(res.status, 200);
  const conferida = chamou('POST', '/auth/v1/token')[0].body as { email: string; password: string };
  assertEquals([conferida.email, conferida.password], [USUARIO.email, 'Provisoria23']);
  assertEquals((chamou('PUT', `/auth/v1/admin/users/${USUARIO.id}`)[0].body as { password: string }).password, 'minha-senha-2026');
  assertEquals(marca(), [[false, `/rest/v1/profiles?id=eq.${USUARIO.id}`]]);
  restaurar();
});

Deno.test('trocar com a senha provisória errada: 401 e nada muda', async () => {
  simular(tokenValido, pessoa, senhaAtual(false));
  assertEquals((await trocar(post({ current_password: 'errada', new_password: 'minha-senha-2026' }, comToken))).status, 401);
  assertEquals(chamadas.filter((c) => c.method === 'PUT' || c.method === 'PATCH').length, 0);
  restaurar();
});

Deno.test('trocar por senha fraca ou igual à provisória: 400 sem conferir nada', async () => {
  simular(tokenValido, pessoa);
  assertEquals((await trocar(post({ current_password: 'Provisoria23', new_password: 'curta' }, comToken))).status, 400);
  const igual = await trocar(post({ current_password: 'mesma-senha-2026', new_password: 'mesma-senha-2026' }, comToken));
  assertEquals(igual.status, 400);
  assertNotEquals(chamou('POST', '/auth/v1/token').length, 1);
  restaurar();
});
