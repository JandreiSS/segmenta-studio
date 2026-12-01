/**
 * Pixels da imagem aberta, para a ferramenta Segmentar (só na web). A imagem é reduzida
 * para no máximo 1024 px no maior lado (rápido o bastante para um clique) e guardada em
 * cache por endereço. O servidor da imagem precisa permitir a leitura (CORS): o bucket R2
 * permite para a origem do app.
 */
import { Platform } from 'react-native';

import type { Pixels } from '@/features/anotacao/segmentation';

const MAX_SIDE = 1024;
const cache = new Map<string, Promise<Pixels | null>>();

export const canSegment = () => Platform.OS === 'web' && typeof createImageBitmap !== 'undefined';

export function loadPixels(uri: string): Promise<Pixels | null> {
  if (!canSegment() || !uri) return Promise.resolve(null);
  let pending = cache.get(uri);
  if (!pending) {
    pending = read(uri).catch(() => null);
    cache.set(uri, pending);
    if (cache.size > 6) cache.delete(cache.keys().next().value as string); // poucas imagens por vez
  }
  return pending;
}

async function read(uri: string): Promise<Pixels | null> {
  const res = await fetch(uri, { mode: 'cors' });
  if (!res.ok) return null;
  const bitmap = await createImageBitmap(await res.blob());
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}
