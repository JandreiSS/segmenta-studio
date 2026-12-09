// POST /functions/v1/drive-sync  { batch_id, device?, preview?, annotations? }
//
// Traz para o lote as imagens novas da pasta pública do Google Drive dele:
//  - só o gestor do projeto (o lote é lido com o token dele, pelo RLS);
//  - lista a pasta com a chave da API do Google e registra cada JPG/PNG novo pelo
//    register_drive_image (service_role). O arquivo continua só no Drive de quem criou;
//  - sincronizar de novo não duplica: o banco ignora o arquivo já registrado.
//
// Imagens também numa subpasta "images"/"imagens" (estrutura do YOLO).
//
// Anotações prontas (09/12/2026): arquivos YOLO (.txt) e LabelMe (.json) com o mesmo nome
// da imagem, na pasta ou numa subpasta "labels"/"anotacoes"/"annotations", viram a
// pré-anotação da imagem.
//  - preview: true  -> só lê a pasta e devolve as classes encontradas (nada é registrado);
//  - annotations: { mapping, mode } -> sincroniza e grava a pré-anotação (set_pre_annotation,
//    com o token do gestor) nas imagens novas e nas já registradas que ainda não têm uma.
import { MAX_BYTES } from '../_shared/batch.ts';
import {
  ANNOTATION_EXTENSIONS,
  baseName,
  type ImportMode,
  parseAnnotationFile,
  type ParsedAnnotationFile,
  sourceClasses,
  toPreAnnotation,
} from '../_shared/annotationImport.ts';
import { type DriveFile, downloadFile, FOLDER_MIME, googleKey, listChildren, listFolder } from '../_shared/drive.ts';
import { handle, HttpError, json, readJson } from '../_shared/http.ts';
import { inspectImage } from '../_shared/imageInspect.ts';
import { requireUser, serviceClient, userClient } from '../_shared/supabase.ts';

const IMAGES = ['image/jpeg', 'image/png'];
const IMAGE_DIRS = /^(images?|imagens?)$/i;
const LABEL_DIRS = /^(labels?|anota[cç](o|õ)es|annotations?)$/i;
const MAX_ANNOTATION_BYTES = 5 * 1024 * 1024;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';
const isAnnotation = (f: DriveFile) => f.mimeType !== FOLDER_MIME && ANNOTATION_EXTENSIONS.includes(extOf(f.name));

interface AnnotationOptions {
  mapping?: Record<string, string | null>;
  mode?: ImportMode;
}

export const handler = handle(async (req) => {
  const { user, token } = await requireUser(req);
  const body = await readJson<{ batch_id?: string; device?: string; preview?: boolean; annotations?: AnnotationOptions }>(req);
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
  const root = await listFolder(String(batch.drive_folder_id), key);

  // Imagens e anotações: na pasta e nas subpastas conhecidas; as outras subpastas ficam de fora.
  const files: DriveFile[] = [];
  const annotationFiles: DriveFile[] = [];
  let ignored = 0;
  for (const f of root) {
    if (f.mimeType === FOLDER_MIME) {
      if (IMAGE_DIRS.test(f.name)) {
        for (const c of await listChildren(f.id, key)) (isAnnotation(c) ? annotationFiles : c.mimeType === FOLDER_MIME ? [] : files).push(c);
      } else if (LABEL_DIRS.test(f.name)) {
        annotationFiles.push(...(await listChildren(f.id, key)).filter(isAnnotation));
      } else {
        ignored++;
      }
    } else if (isAnnotation(f)) {
      annotationFiles.push(f);
    } else {
      files.push(f);
    }
  }

  // Só as anotações que têm imagem com o mesmo nome (e só quando vão ser usadas).
  const imageBases = new Set(files.filter((f) => IMAGES.includes(f.mimeType)).map((f) => baseName(f.name)));
  const wantAnnotations = body.preview === true || !!body.annotations?.mapping;
  const parsed = new Map<string, ParsedAnnotationFile>();
  const annotationErrors: { name: string; reason: string }[] = [];
  if (wantAnnotations) {
    for (const f of annotationFiles) {
      if (!imageBases.has(baseName(f.name))) continue;
      try {
        if (Number(f.size ?? 0) > MAX_ANNOTATION_BYTES) throw new Error('Arquivo de anotação acima de 5 MB.');
        const text = new TextDecoder('utf-8').decode(await downloadFile(f.id, MAX_ANNOTATION_BYTES, key));
        const p = parseAnnotationFile(f.name, text);
        parsed.set(p.base, p);
      } catch (e) {
        annotationErrors.push({ name: f.name, reason: e instanceof Error ? e.message : 'Arquivo inválido.' });
      }
    }
  }

  if (body.preview === true) {
    const all = [...parsed.values()];
    return json(req, {
      ok: true,
      images: imageBases.size,
      annotation_files: annotationFiles.length,
      matched: all.length,
      classes: sourceClasses(all),
      has_shapes: all.some((p) => p.marks.some((m) => m.type !== 'point')),
      skipped_lines: all.reduce((s, p) => s + p.skipped, 0),
      annotation_errors: annotationErrors,
    });
  }

  const svc = serviceClient(req);
  const asManager = userClient(req, token);
  const mapping = body.annotations?.mapping ?? null;
  const mode: ImportMode = body.annotations?.mode === 'pontos' ? 'pontos' : 'caixas';

  const imported: string[] = [];
  const duplicates: string[] = [];
  const rejected: { name: string; reason: string }[] = [...annotationErrors];
  let already = 0;
  let preAnnotated = 0;

  /** Grava a pré-anotação da imagem (uma vez só; a já gravada fica). */
  const preAnnotate = async (fileName: string, imageVersionId: string | null) => {
    const file = mapping && parsed.get(baseName(fileName));
    if (!file || !imageVersionId) return;
    const marks = toPreAnnotation(file, mapping, mode);
    if (!marks.length) return;
    const { data, error } = await asManager.rpc('set_pre_annotation', { p_image_version_id: imageVersionId, p_marks: marks, p_device: device });
    if (error) rejected.push({ name: fileName, reason: `Pré-anotação não gravada: ${error.message}` });
    else if ((data as { ok?: boolean })?.ok) preAnnotated++;
  };

  for (const f of files) {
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
    const r = data as { status?: string; code?: string; reason?: string; image_version_id?: string };
    if (r.status === 'uploaded') {
      imported.push(String(r.code));
      await preAnnotate(f.name, r.image_version_id ?? null);
    } else if (r.status === 'already') {
      already++;
      if (mapping && parsed.has(baseName(f.name))) {
        // Já registrada: recebe a pré-anotação se ainda não tiver uma.
        const { data: v } = await svc
          .from('image_versions')
          .select('id, pre_annotation')
          .eq('storage_key', `drive:${batch.id}:${f.id}`)
          .maybeSingle();
        const ver = v as { id: string; pre_annotation: unknown } | null;
        if (ver && ver.pre_annotation === null) await preAnnotate(f.name, ver.id);
      }
    } else if (r.status === 'duplicate') duplicates.push(f.name);
    else rejected.push({ name: f.name, reason: r.reason ?? 'Recusada.' });
  }

  return json(req, { ok: true, total: files.length, imported, already, duplicates, rejected, ignored, pre_annotated: preAnnotated });
});
