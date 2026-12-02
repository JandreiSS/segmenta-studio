// POST /functions/v1/admin-create-user  { name, email, institution?, roles: ['avaliador', ...], modo?: 'convite' | 'senha' }
//
// Cadastro de usuário pelo administrador (RF-04, RF-06, RF-07):
//  - só um admin ativo, com 2FA confirmado, pode chamar;
//  - modo 'convite' (padrão): a conta nasce SEM senha conhecida e o usuário recebe por
//    e-mail um link para criar a própria senha;
//  - modo 'senha' (RF-04): o servidor gera uma senha provisória forte, devolvida UMA vez
//    para o admin repassar; a conta fica com must_change_password e a pessoa troca no
//    primeiro login (auth-change-password). Não depende de e-mail;
//  - papéis e autor vão no app_metadata, que só o servidor grava, e o trigger do
//    banco cria o perfil e registra USUARIO_CRIADO no log.
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { generateTempPassword } from '../_shared/password.ts';
import { anonClient, mySession, requireUser, serviceClient } from '../_shared/supabase.ts';

const ROLES = ['admin', 'gestor', 'avaliador', 'validador'];

export const handler = handle(async (req) => {
  const { user, token } = await requireUser(req);
  const caller = await mySession(req, token);
  const verified = caller.two_factor_verified || !caller.two_factor_required;
  if (!caller.is_active || !verified || !caller.roles?.includes('admin')) {
    throw new HttpError(403, 'Somente o administrador cadastra usuários.');
  }

  const body = await readJson<{ name?: string; email?: string; institution?: string; roles?: string[]; modo?: string }>(req);
  const withPassword = body.modo === 'senha';
  const password = withPassword ? generateTempPassword() : undefined;
  const name = String(body.name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  const roles = Array.from(new Set((body.roles ?? []).map((r) => String(r).toLowerCase()))).filter((r) => ROLES.includes(r));
  if (name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Nome e e-mail válidos são obrigatórios.');
  if (!roles.length) throw new HttpError(400, 'Escolha ao menos um papel.');

  const svc = serviceClient(req);
  const { data, error } = await svc.auth.admin.createUser({
    email,
    email_confirm: true,
    ...(password ? { password } : {}),
    app_metadata: { roles, created_by: user.id },
    user_metadata: { name, institution: String(body.institution ?? '').trim() || undefined },
  });
  if (error || !data.user) {
    const duplicated = /already|registered|exists/i.test(error?.message ?? '');
    throw new HttpError(duplicated ? 409 : 400, duplicated ? 'Já existe um usuário com este e-mail.' : 'Não foi possível criar o usuário.');
  }

  if (password) {
    const { error: flagError } = await svc.from('profiles').update({ must_change_password: true }).eq('id', data.user.id);
    if (flagError) throw flagError;
    return json(req, { ok: true, user_id: data.user.id, invite_sent: false, temp_password: password });
  }

  // Link de uso único para o novo usuário definir a senha (e-mail do Supabase Auth).
  const redirectTo = `${(Deno.env.get('APP_URL') ?? '').replace(/\/$/, '')}/redefinir-senha`;
  const { error: mailError } = await anonClient(req).auth.resetPasswordForEmail(email, { redirectTo });

  return json(req, { ok: true, user_id: data.user.id, invite_sent: !mailError });
});
