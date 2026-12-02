// POST /functions/v1/admin-reset-password  { user_id }
//
// O admin gera uma NOVA senha provisória para outra pessoa (ex.: perdeu a primeira):
//  - só um admin ativo (e com 2FA, quando ligado) pode chamar; nunca para a própria conta;
//  - a senha é gerada aqui e devolvida uma única vez;
//  - a conta volta a exigir a troca no próximo login (must_change_password = true),
//    o que o banco registra no log como SENHA_PROVISORIA_GERADA.
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { generateTempPassword } from '../_shared/password.ts';
import { mySession, requireUser, serviceClient } from '../_shared/supabase.ts';

export const handler = handle(async (req) => {
  const { user, token } = await requireUser(req);
  const caller = await mySession(req, token);
  const verified = caller.two_factor_verified || !caller.two_factor_required;
  if (!caller.is_active || !verified || !caller.roles?.includes('admin')) {
    throw new HttpError(403, 'Somente o administrador gera senhas provisórias.');
  }

  const body = await readJson<{ user_id?: string }>(req);
  const target = String(body.user_id ?? '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)) throw new HttpError(400, 'Usuário inválido.');
  if (target === user.id) throw new HttpError(400, 'Use a troca de senha da sua própria conta.');

  const svc = serviceClient(req);
  const password = generateTempPassword();
  const { error } = await svc.auth.admin.updateUserById(target, { password });
  if (error) throw new HttpError(404, 'Usuário não encontrado.');
  const { error: flagError } = await svc.from('profiles').update({ must_change_password: true }).eq('id', target);
  if (flagError) throw flagError;

  return json(req, { ok: true, temp_password: password });
});
