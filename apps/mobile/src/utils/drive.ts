// Google Drive: o link da pasta pública com as imagens de um lote.
// O servidor (supabase/functions/_shared/drive.ts) confere de novo.

const ID = /^[A-Za-z0-9_-]{10,200}$/;

/** Aceita o link da pasta (…/folders/<id>, …?id=<id>) ou o próprio id. Null se não reconhecer. */
export function parseDriveFolderId(link: string): string | null {
  const text = String(link ?? '').trim();
  const match = text.match(/\/folders\/([A-Za-z0-9_-]+)/) ?? text.match(/[?&]id=([A-Za-z0-9_-]+)/);
  const id = match ? match[1] : text;
  return ID.test(id) ? id : null;
}

export const driveFolderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;
