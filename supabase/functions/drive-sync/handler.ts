// POST /functions/v1/drive-sync  { batch_id, device? }
//
// Traz para o lote as imagens novas da pasta pública do Google Drive dele:
//  - só o gestor do projeto (o lote é lido com o token dele, pelo RLS);
//  - lista a pasta com a chave da API do Google e registra cada JPG/PNG novo pelo
//    register_drive_image (service_role). O arquivo continua só no Drive de quem criou;
//  - sincronizar de novo não duplica: o banco ignora o arquivo já registrado.
import { MAX_BYTES } from '../_shared/batch.ts';
import { downloadFile, googleKey, listFolder } from '../_shared/drive.ts';
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { inspectImage } from '../_shared/imageInspect.ts';
import { requireUser, serviceClient, userClient } from '../_shared/supabase.ts';

const IMAGES = ['image/jpeg', 'image/png'];

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const handler = handle(async (req) => {
  const { user, token } = await requireUser(req);
  const body = await readJson<{ batch_id?: string; device?: string }>(req);
  const device = String(body.device ?? '').slice(0, 300) || null;

  const { data: batch } = await userClient(req, token)
    .from('batches')
    .select('id, drive_folder_id, projects!inner(manager_id, status, storage)')
    .eq('id', String(body.batch_id ?? ''))
    .maybeSingle();
  const project = (batch as unknown as { projects?: { manager_id: string; status: string; storage: string } } | null)?.projects;
  if (!batch || project?.manager_id !== user.id) throw new HttpError(404, 'Lote não encontrado.');
  if (project.storage !== 'drive' || !batch.drive_folder_id) throw new HttpError(409, 'Este lote não usa o Google Drive.');
  if (project.status !== 'ativo') throw new HttpError(409, 'O projeto não está ativo.');

  const key = googleKey();
  const files = await listFolder(String(batch.drive_folder_id), key);
  const svc = serviceClient(req);

  const imported: string[] = [];
  const duplicates: string[] = [];
  const rejected: { name: string; reason: string }[] = [];
  let already = 0;
  let ignored = 0;

  for (const f of files) {
    if (f.mimeType === 'application/vnd.google-apps.folder') {
      ignored++;
      continue;
    }
    if (!IMAGES.includes(f.mimeType)) {
      rejected.push({ name: f.name, reason: 'Formato não aceito (use JPG ou PNG).' });
      continue;
    }
    const size = Number(f.size ?? 0);
    if (size > MAX_BYTES) {
      rejected.push({ name: f.name, reason: 'Arquivo acima de 50 MB.' });
      continue;
    }
    let sha = (f.sha256Checksum ?? '').toLowerCase();
    let width = Number(f.imageMediaMetadata?.width ?? 0);
    let height = Number(f.imageMediaMetadata?.height ?? 0);
    let mime = f.mimeType;
    let bytes = size;
    try {
      if (!/^[0-9a-f]{64}$/.test(sha) || !width || !height || !size) {
        const content = await downloadFile(f.id, MAX_BYTES, key);
        const info = inspectImage(content);
        sha = await sha256Hex(content);
        width = info.width;
        height = info.height;
        mime = info.mime;
        bytes = content.byteLength;
      }
    } catch (e) {
      rejected.push({ name: f.name, reason: e instanceof Error ? e.message : 'Arquivo ilegível.' });
      continue;
    }

    const { data, error } = await svc.rpc('register_drive_image', {
      p_user_id: user.id,
      p_batch_id: batch.id,
      p_file_id: f.id,
      p_sha256: sha,
      p_mime_type: mime,
      p_size_bytes: bytes,
      p_width_px: width,
      p_height_px: height,
      p_device: device,
    });
    if (error) throw new Error(error.message);
    const r = data as { status?: string; code?: string; reason?: string };
    if (r.status === 'uploaded') imported.push(String(r.code));
    else if (r.status === 'already') already++;
    else if (r.status === 'duplicate') duplicates.push(f.name);
    else rejected.push({ name: f.name, reason: r.reason ?? 'Recusada.' });
  }

  return json(req, { ok: true, total: files.length, imported, already, duplicates, rejected, ignored });
});
