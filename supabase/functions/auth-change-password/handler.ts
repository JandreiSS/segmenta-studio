// POST /functions/v1/auth-change-password  { current_password, new_password }
//
// Troca da senha provisória no primeiro login (RF-04):
//  - exige a sessão da própria pessoa;
//  - a senha nova precisa ser forte e diferente da atual;
//  - confere a senha atual (provisória) no Supabase Auth antes de mudar qualquer coisa;
//  - grava a nova e desliga must_change_password, liberando o acesso aos dados. O banco
//    registra SENHA_PROVISORIA_TROCADA no log.
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { passwordProblem } from '../_shared/password.ts';
import { anonClient, mySession, requireUser, serviceClient } from '../_shared/supabase.ts';

export const handler = handle(async (req) => {
  const { user, token } = await requireUser(req);
  const body = await readJson<{ current_password?: string; new_password?: string }>(req);
  const current = String(body.current_password ?? '');
  const next = String(body.new_password ?? '');

  const problem = passwordProblem(next);
  if (problem) throw new HttpError(400, problem);
  if (next === current) throw new HttpError(400, 'A senha nova precisa ser diferente da provisória.');

  const session = await mySession(req, token);
  if (!session.is_active) throw new HttpError(403, 'Usuário desativado.');

  const { error: wrong } = await anonClient(req).auth.signInWithPassword({ email: user.email ?? '', password: current });
  if (wrong) throw new HttpError(401, 'A senha atual não confere.');

  const svc = serviceClient(req);
  const { error } = await svc.auth.admin.updateUserById(user.id, { password: next });
  if (error) throw new HttpError(500, 'Não foi possível trocar a senha.');
  const { error: flagError } = await svc.from('profiles').update({ must_change_password: false }).eq('id', user.id);
  if (flagError) throw flagError;

  return json(req, { ok: true });
});
