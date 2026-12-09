// Marcação de anotação, como o app grava (apps/mobile/src/types/index.ts, AnnotationMark).
export interface AnnotationMark {
  id: string;
  type: 'point' | 'box' | 'polygon';
  label: string;
  isAutoSuggested: boolean;
  origin?: 'manual' | 'pre_anotacao' | 'pre_anotacao_editada';
  x: number;
  y: number;
  width?: number;
  height?: number;
  points?: { x: number; y: number }[];
  createdAt: string;
}
