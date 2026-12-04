// POST /functions/v1/admin-delete
//   { kind: 'image', image_id, device? } -> exclui a imagem (banco e arquivo no R2)
//   { kind: 'user',  user_id,  device? } -> anonimiza o usuário (as análises ficam)
//
// Só um admin ativo (e com 2FA, quando ligado). O banco faz a exclusão numa transação
// (admin_purge_image / admin_anonymize_user, exclusivas do service_role) e devolve as
// chaves dos arquivos; depois disso a função apaga os arquivos no R2. Imagens do Google
// Drive continuam no Drive de quem criou o projeto.
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { deleteProjectObject } from '../_shared/r2.ts';
import { mySession, requireUser, serviceClient } from '../_shared/supabase.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USER_ERRORS: Record<string, [number, string]> = {
  FORBIDDEN: [403, 'Somente o administrador exclui usuários.'],
  NOT_FOUND: [404, 'Usuário não encontrado.'],
  SELF: [400, 'Você não pode excluir a sua própria conta.'],
  IS_ADMIN: [409, 'Tire o papel de administrador antes de excluir esta conta.'],
};

export const handler = handle(async (req) => {
  const { user, token } = await requireUser(req);
  const caller = await mySession(req, token);
  const verified = caller.two_factor_verified || !caller.two_factor_required;
  if (!caller.is_active || !verified || !caller.roles?.includes('admin')) {
    throw new HttpError(403, 'Somente o administrador exclui imagens e usuários.');
  }

  const body = await readJson<{ kind?: string; image_id?: string; user_id?: string; device?: string }>(req);
  const device = String(body.device ?? '').slice(0, 300) || null;
  const svc = serviceClient(req);

  if (body.kind === 'image') {
    const imageId = String(body.image_id ?? '');
    if (!UUID.test(imageId)) throw new HttpError(400, 'Imagem inválida.');
    const { data, error } = await svc.rpc('admin_purge_image', { p_admin: user.id, p_image_id: imageId, p_device: device });
    if (error) throw new Error(error.message);
    const r = data as { ok: boolean; error?: string; code?: string; analyses?: number; keys?: string[] };
    if (!r.ok) throw new HttpError(r.error === 'NOT_FOUND' ? 404 : 403, r.error === 'NOT_FOUND' ? 'Imagem não encontrada.' : 'Somente o administrador exclui imagens.');

    // O banco já excluiu; um arquivo que não saia do R2 fica só ocupando espaço.
    let filesFailed = 0;
    for (const key of r.keys ?? []) {
      try {
        await deleteProjectObject(key);
      } catch (e) {
        filesFailed++;
        console.error('admin-delete: arquivo não apagado no R2', key, e instanceof Error ? e.message : e);
      }
    }
    return json(req, { ok: true, code: r.code, analyses: r.analyses ?? 0, files: (r.keys ?? []).length, files_failed: filesFailed });
  }

  if (body.kind === 'user') {
    const userId = String(body.user_id ?? '');
    if (!UUID.test(userId)) throw new HttpError(400, 'Usuário inválido.');
    const { data, error } = await svc.rpc('admin_anonymize_user', { p_admin: user.id, p_user_id: userId, p_device: device });
    if (error) throw new Error(error.message);
    const r = data as { ok: boolean; error?: string };
    if (!r.ok) {
      const [status, message] = USER_ERRORS[r.error ?? ''] ?? [400, 'Não foi possível excluir o usuário.'];
      throw new HttpError(status, message);
    }
    return json(req, { ok: true });
  }

  throw new HttpError(400, 'Informe o que excluir.');
});
