// Google Drive: pastas públicas ("qualquer pessoa com o link pode ver") lidas com a chave
// da API do Google (GOOGLE_API_KEY, restrita à Drive API). Ninguém entra com conta Google:
// o Segmenta só lista a pasta e entrega o endereço de cada arquivo.
import { HttpError } from './http.ts';

const API = 'https://www.googleapis.com/drive/v3/files';
const ID = /^[A-Za-z0-9_-]{10,200}$/;

/** Aceita o link da pasta (…/folders/<id>, …?id=<id>) ou o próprio id. Null se não reconhecer. */
export function parseFolderId(link: string): string | null {
  const text = String(link ?? '').trim();
  const match = text.match(/\/folders\/([A-Za-z0-9_-]+)/) ?? text.match(/[?&]id=([A-Za-z0-9_-]+)/);
  const id = match ? match[1] : text;
  return ID.test(id) ? id : null;
}

export function googleKey(): string {
  const key = Deno.env.get('GOOGLE_API_KEY');
  if (!key) throw new HttpError(503, 'O acesso ao Google Drive ainda não foi configurado no servidor.');
  return key;
}

/** Endereço do conteúdo do arquivo público (o navegador baixa direto do Google). */
export function mediaUrl(fileId: string, key = googleKey()): string {
  return `${API}/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(key)}`;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  sha256Checksum?: string;
  imageMediaMetadata?: { width?: number; height?: number };
}

const NOT_PUBLIC =
  'Não consegui abrir a pasta. No Google Drive, clique em Compartilhar e mude o acesso geral para "Qualquer pessoa com o link" (Leitor).';

async function driveGet(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url);
  if (res.status === 404 || res.status === 403) {
    const text = await res.text();
    // 403 com a chave errada ou a API desligada é problema do servidor, não da pasta.
    if (res.status === 403 && /API key|accessNotConfigured|keyInvalid|has not been used/i.test(text)) {
      console.error('Google Drive recusou a chave', text.slice(0, 500));
      throw new HttpError(503, 'O acesso ao Google Drive está mal configurado no servidor.');
    }
    throw new HttpError(404, NOT_PUBLIC);
  }
  if (!res.ok) {
    console.error('Google Drive respondeu', res.status, (await res.text()).slice(0, 500));
    throw new HttpError(502, 'O Google Drive não respondeu. Tente de novo em instantes.');
  }
  return (await res.json()) as Record<string, unknown>;
}

/** Arquivos (não as subpastas) da pasta pública, com hash e dimensões quando o Drive informa. */
export async function listFolder(folderId: string, key = googleKey(), max = 2000): Promise<DriveFile[]> {
  const folder = await driveGet(`${API}/${encodeURIComponent(folderId)}?fields=id,mimeType&supportsAllDrives=true&key=${encodeURIComponent(key)}`);
  if (folder.mimeType !== 'application/vnd.google-apps.folder') throw new HttpError(400, 'O link não é de uma pasta do Google Drive.');
  return listChildren(folderId, key, max);
}

export const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** Arquivos e subpastas de uma pasta já conferida (sem o teste de "é pasta"). */
export async function listChildren(folderId: string, key = googleKey(), max = 2000): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,size,sha256Checksum,imageMediaMetadata(width,height))',
      pageSize: '1000',
      orderBy: 'name',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      key,
    });
    if (pageToken) params.set('pageToken', pageToken);
    const page = await driveGet(`${API}?${params}`);
    files.push(...((page.files as DriveFile[]) ?? []));
    pageToken = String(page.nextPageToken ?? '');
  } while (pageToken && files.length < max);
  return files.slice(0, max);
}

/** Baixa o arquivo (para conferir hash e dimensões quando o Drive não informa). */
export async function downloadFile(fileId: string, maxBytes: number, key = googleKey()): Promise<Uint8Array> {
  const res = await fetch(mediaUrl(fileId, key));
  if (!res.ok) throw new HttpError(502, 'Não consegui baixar o arquivo do Drive.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new HttpError(413, 'Arquivo acima de 50 MB.');
  return bytes;
}

/** O id do arquivo guardado na chave 'drive:<lote>:<arquivo>'; null se não for do Drive. */
export function driveFileOf(storageKey: string): string | null {
  if (!storageKey.startsWith('drive:')) return null;
  return storageKey.split(':')[2] || null;
}
