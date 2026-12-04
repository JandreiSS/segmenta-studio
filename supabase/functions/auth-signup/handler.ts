// POST /functions/v1/auth-signup  { name, email, institution?, password, accept_terms, device? }
//
// Cadastro aberto: a pessoa cria a própria conta para montar projetos com as imagens no
// Google Drive dela e convidar a equipe pelo e-mail.
//  - a conta nasce com os papéis gestor, avaliador e validador e self_signup = true, no
//    app_metadata, que só o servidor grava (o trigger do banco cria o perfil);
//  - limites: 5 cadastros por IP por hora e 300 por dia no total;
//  - sem serviço de e-mail configurado, a conta nasce confirmada (a pessoa entra em seguida).
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { passwordProblem } from '../_shared/password.ts';
import { serviceClient } from '../_shared/supabase.ts';

const PER_IP_PER_HOUR = 5;
const PER_DAY = 300;

export const handler = handle(async (req) => {
  const body = await readJson<{
    name?: string;
    email?: string;
    institution?: string;
    password?: string;
    accept_terms?: boolean;
    device?: string;
  }>(req);
  const name = String(body.name ?? '').trim().slice(0, 120);
  const email = String(body.email ?? '').trim().toLowerCase();
  const institution = String(body.institution ?? '').trim().slice(0, 160);
  const password = String(body.password ?? '');
  const device = String(body.device ?? '').slice(0, 300) || null;

  if (name.length < 2) throw new HttpError(400, 'Informe o seu nome.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Informe um e-mail válido.');
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, problem);
  if (body.accept_terms !== true) throw new HttpError(400, 'Para criar a conta, aceite os termos de uso e privacidade.');

  const svc = serviceClient(req);
  const { data: counts, error: countError } = await svc.rpc('count_recent_signups');
  if (countError) throw countError;
  const { ip = 0, dia = 0 } = (counts ?? {}) as Record<string, number>;
  if (ip >= PER_IP_PER_HOUR) throw new HttpError(429, 'Muitos cadastros a partir desta rede. Tente de novo em 1 hora.');
  if (dia >= PER_DAY) throw new HttpError(429, 'O limite de cadastros de hoje foi atingido. Tente de novo amanhã.');

  const { data, error } = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { roles: ['gestor', 'avaliador', 'validador'], self_signup: true },
    user_metadata: { name, institution: institution || undefined },
  });
  if (error || !data.user) {
    const duplicated = /already|registered|exists/i.test(error?.message ?? '');
    throw new HttpError(duplicated ? 409 : 400, duplicated ? 'Já existe uma conta com este e-mail. Use "Esqueci a senha" para entrar.' : 'Não foi possível criar a conta.');
  }

  const { error: logError } = await svc.rpc('log_signup', { p_user_id: data.user.id, p_device: device });
  if (logError) console.error('log_signup falhou', logError.message);

  return json(req, { ok: true, user_id: data.user.id });
});
