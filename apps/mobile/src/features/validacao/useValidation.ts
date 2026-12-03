import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { toConsensus } from '@/data/mappers';
import * as repo from '@/data/repo';
import { type BlindAnalysis, adoptable, analyzeBlind, blindFromServer } from '@/features/validacao/comparison';
import { useAppStore } from '@/state/appStore';
import type { ConsensusResult, ImageItem } from '@/types';
import { type ProjectLabel } from '@/utils/classes';

export interface QueueEntry {
  img: ImageItem;
  blindCodes: string[];
  finalized: number;
}

/**
 * Fila do validador (RF-30). A RPC validation_queue já filtra RN-05/RN-08 e traz
 * quantas análises estão finalizadas.
 */
export function useValidationQueue(): QueueEntry[] {
  const images = useAppStore((s) => s.images);
  const finalizedById = useAppStore((s) => s.validationFinalized);

  return useMemo(
    () =>
      images.map((img) => {
        const finalized = finalizedById[img.id] ?? 0;
        return { img, blindCodes: Array.from({ length: finalized }, (_, i) => String.fromCharCode(65 + i)), finalized };
      }),
    [images, finalizedById],
  );
}

export interface ComparisonData {
  image: ImageItem;
  imageVersionId?: string;
  blind: BlindAnalysis[];
  /** Classes do projeto (R-24): nomes e cores das marcações. */
  labels: ProjectLabel[];
  spatialAgreementPct: number;
  heat: { x: number; y: number }[];
  result: ConsensusResult | null;
  ready: boolean;
}

/** Comparação cega de uma imagem. Real: RPC get_comparison (grava COMPARACAO_ABERTA no log). */
export function useComparison(imageId: string | undefined) {
  const image = useAppStore((s) => s.images.find((i) => i.id === imageId));
  const users = useAppStore((s) => s.users);

  const query = useQuery({
    queryKey: ['comparison', imageId],
    queryFn: () => repo.loadComparison(imageId as string),
    enabled: !!imageId,
    staleTime: 0,
    gcTime: 0,
  });

  return useMemo((): { data: ComparisonData | null; loading: boolean; denied: boolean } => {
    if (query.isPending) return { data: null, loading: true, denied: false };
    const res = query.data;
    if (!res || !res.ok) return { data: null, loading: false, denied: true };
    const blind = blindFromServer(res);
    const serverImage: ImageItem = image
      ? { ...image, width: res.image.width, height: res.image.height }
      : {
          id: res.image.id,
          code: res.image.code,
          batchId: '',
          batchName: res.image.batch_name,
          imageUrl: '',
          opticalMagnification: res.image.optical_magnification ?? '—',
          organ: res.image.organ ?? 'Não informado',
          uploadedAt: '',
          width: res.image.width,
          height: res.image.height,
          assignedEvaluatorIds: [],
          requiredEvaluatorsCount: res.image.n,
          status: res.image.status === 'validada' ? 'validada' : 'pronta_para_validacao',
        };
    return {
      data: {
        image: serverImage,
        imageVersionId: res.image.image_version_id,
        blind,
        labels: res.labels.map((l, i) => ({ key: l.key, name: l.name, color: l.color, symbol: l.symbol, isActive: l.is_active ?? true, sortOrder: i })),
        ...analyzeBlind(adoptable(blind)), // R-27: análise excluída pela gestão não entra nas métricas
        result: res.result ? toConsensus(res.result, users) : null,
        ready: true,
      },
      loading: false,
      denied: false,
    };
  }, [image, users, query.isPending, query.data]);
}
