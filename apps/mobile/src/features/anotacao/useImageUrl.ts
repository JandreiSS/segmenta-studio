import { useQuery } from '@tanstack/react-query';

import { getImageUrl } from '@/data/local/localRepo';
import { getSignedImageUrl } from '@/services/cloudflare';
import { useAppStore } from '@/state/appStore';

/**
 * URL da imagem para exibir agora: pede uma URL assinada nova (válida por 5 min,
 * RNF-06) sempre que a tela abre.
 */
export function useImageUrl(imageId: string | undefined, fallback = '', versionId?: string | null) {
  const storedVersion = useAppStore((s) => (imageId ? s.imageVersions[imageId] : undefined));
  const localMode = useAppStore((s) => s.localMode);
  const id = versionId ?? storedVersion;
  const query = useQuery({
    queryKey: ['image-url', localMode, id],
    // Uso local: a imagem vem do banco deste computador (URL blob:).
    queryFn: () => (localMode ? getImageUrl(id as string) : getSignedImageUrl(id as string, 'preview')),
    enabled: !!id,
    staleTime: 4 * 60_000,
    gcTime: 0,
  });
  return query.data ?? fallback;
}
