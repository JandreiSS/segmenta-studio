import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { toConsensus } from '@/data/mappers';
import { isDemo } from '@/data/mode';
import * as repo from '@/data/repo';
import { type BlindAnalysis, adoptable, analyzeBlind, blindFromServer, buildComparison } from '@/features/validacao/comparison';
import { labelsOfImage, useAppStore } from '@/state/appStore';
import type { ConsensusResult, ImageItem } from '@/types';
import { type ProjectLabel } from '@/utils/classes';

export interface QueueEntry {
  img: ImageItem;
  blindCodes: string[];
  finalized: number;
}

/**
 * Fila do validador (RF-30). Demo: calcula a partir das análises em memória.
 * Real: a RPC validation_queue já filtra RN-05/RN-08 e traz quantas análises estão finalizadas.
 */
export function useValidationQueue(): QueueEntry[] {
  const user = useAppStore((s) => s.currentUser);
  const images = useAppStore((s) => s.images);
  const analyses = useAppStore((s) => s.analyses);
  const finalizedById = useAppStore((s) => s.validationFinalized);

  return useMemo(() => {
    if (!isDemo) {
      return images.map((img) => {
        const finalized = finalizedById[img.id] ?? 0;
        return { img, blindCodes: Array.from({ length: finalized }, (_, i) => String.fromCharCode(65 + i)), finalized };
      });
    }
    return images
      .filter((img) => !img.assignedEvaluatorIds.includes(user?.id ?? ''))
      .map((img) => ({ img, cmp: buildComparison(img, analyses) }))
      .filter(({ img, cmp }) => img.status === 'validada' || (img.requiredEvaluatorsCount >= 2 && cmp.ready))
      .map(({ img, cmp }) => ({ img, blindCodes: cmp.blind.map((b) => b.code), finalized: cmp.blind.length }));
  }, [images, analyses, finalizedById, user]);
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
  const analyses = useAppStore((s) => s.analyses);
  const users = useAppStore((s) => s.users);
  const demoLabels = useAppStore((s) => labelsOfImage(s, imageId));

  const query = useQuery({
    queryKey: ['comparison', imageId],
    queryFn: () => repo.loadComparison(imageId as string),
    enabled: !isDemo && !!imageId,
    staleTime: 0,
    gcTime: 0,
  });

  return useMemo((): { data: ComparisonData | null; loading: boolean; denied: boolean } => {
    if (isDemo) {
      if (!image) return { data: null, loading: false, denied: true };
      const cmp = buildComparison(image, analyses);
      return { data: { image, ...cmp, labels: demoLabels, result: image.consensusResult ?? null }, loading: false, denied: false };
    }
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
  }, [image, analyses, users, demoLabels, query.isPending, query.data]);
}
