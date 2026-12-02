/**
 * Monta a comparação cega das N análises finalizadas de uma imagem (RF-30, RF-31).
 * Os avaliadores aparecem só como A, B, C... Sem índice (R-09): cada análise traz a
 * contagem de cada classe do projeto. A concordância espacial e o mapa de divergências
 * são só para a tela (comparam onde cada classe foi marcada) e não são gravados.
 */
import type { AnnotationMark, ComparisonResult, EvaluatorAnalysis, ImageItem } from '@/types';
import { type ClassCounts, calculateSpatialCoincidence, countByClass, totalOf } from '@/utils/classes';

export const LAYER_COLORS = ['#00236f', '#0284c7', '#8e4d2d', '#047857', '#7c3aed', '#be123c'];
const TOLERANCE_PCT = 3.5;

export interface BlindAnalysis {
  code: string; // A, B, C...
  color: string;
  version: number;
  /** Contagem de cada classe (R-09). */
  classCounts: ClassCounts;
  total: number;
  finalizedAt?: string;
  hash: string;
  marks: AnnotationMark[];
  observation: string;
  /** R-27: o avaliador saiu da equipe do projeto. */
  removed?: boolean;
  /** R-27: conta para o resultado (false = excluída pela gestão, com justificativa). */
  counts?: boolean;
}

/** R-27: o validador só adota análises que contam para o resultado. */
export const adoptable = (blind: BlindAnalysis[]) => blind.filter((b) => b.counts !== false);

/** Concordância espacial e mapa de divergências entre as análises anônimas. */
export function analyzeBlind(blind: BlindAnalysis[], tolerancePct = TOLERANCE_PCT) {
  // Concordância espacial: média das coincidências entre todos os pares (RF-31).
  let pairs = 0;
  let sum = 0;
  for (let i = 0; i < blind.length; i++) {
    for (let j = i + 1; j < blind.length; j++) {
      sum += calculateSpatialCoincidence(blind[i].marks, blind[j].marks, tolerancePct);
      pairs += 1;
    }
  }
  const spatialAgreementPct = pairs ? Math.round((sum / pairs) * 10) / 10 : 100;

  // Mapa de calor: marcações sem par (mesma classe, dentro da tolerância) em TODAS as outras análises.
  const heat: { x: number; y: number }[] = [];
  blind.forEach((a, i) => {
    a.marks.forEach((m) => {
      const agreed = blind.every((b, j) => j === i || b.marks.some((o) => o.label === m.label && Math.hypot(o.x - m.x, o.y - m.y) <= tolerancePct));
      if (!agreed && !heat.some((h) => Math.hypot(h.x - m.x, h.y - m.y) < tolerancePct)) heat.push({ x: m.x, y: m.y });
    });
  });

  return { spatialAgreementPct, heat };
}

/**
 * Consenso (R-09): as marcações da primeira análise que conta que têm par (mesma classe,
 * dentro da tolerância) em TODAS as outras que contam. É o mesmo critério do mapa de
 * divergências: o que sobra no mapa é exatamente o que fica fora do consenso.
 */
export function consensusMarks(blind: BlindAnalysis[], tolerancePct = TOLERANCE_PCT): AnnotationMark[] {
  const [first, ...rest] = adoptable(blind);
  if (!first) return [];
  return first.marks
    .filter((mk) => rest.every((b) => b.marks.some((o) => o.label === mk.label && Math.hypot(o.x - mk.x, o.y - mk.y) <= tolerancePct)))
    .map((mk, i) => ({ ...mk, id: `consenso_${i + 1}`, isAutoSuggested: false }));
}

/** Modo demo: monta as análises anônimas a partir do appStore. */
export function buildComparison(image: ImageItem, analyses: EvaluatorAnalysis[]) {
  const finalized = analyses
    .filter((a) => a.imageId === image.id && a.status === 'finalizada')
    .sort((a, b) => image.assignedEvaluatorIds.indexOf(a.evaluatorId) - image.assignedEvaluatorIds.indexOf(b.evaluatorId));

  const blind: BlindAnalysis[] = finalized.map((a, i) => {
    const classCounts = countByClass(a.marks);
    return {
      code: String.fromCharCode(65 + i),
      color: LAYER_COLORS[i % LAYER_COLORS.length],
      version: a.currentVersion,
      classCounts,
      total: totalOf(classCounts),
      finalizedAt: a.finalizedAt,
      hash: a.hashSHA256,
      marks: a.marks,
      observation: a.observation,
    };
  });
  return { blind, ...analyzeBlind(blind), ready: blind.length >= image.requiredEvaluatorsCount };
}

/** Modo real: converte a resposta da RPC get_comparison (já anônima). */
export function blindFromServer(res: ComparisonResult): BlindAnalysis[] {
  return res.analyses.map((a, i) => {
    const classCounts = a.class_counts ?? countByClass(a.marks as unknown as AnnotationMark[]);
    return {
      code: a.blind_code,
      color: LAYER_COLORS[i % LAYER_COLORS.length],
      version: a.version_number,
      classCounts,
      total: totalOf(classCounts),
      finalizedAt: a.finalized_at,
      hash: a.content_sha256,
      marks: a.marks as unknown as AnnotationMark[],
      observation: a.observation,
      removed: a.evaluator_removed ?? false,
      counts: a.counts ?? true,
    };
  });
}
