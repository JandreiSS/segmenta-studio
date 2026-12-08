// Tipos de domínio usados pelas telas, migrados do protótipo do AI Studio.
// Os tipos que espelham as tabelas do Supabase ficam em ./database.ts; a
// conversão entre os dois é feita pelos serviços (Fase 4).
export * from './database';

export type UserRole = 'Admin' | 'Gestor' | 'Avaliador' | 'Validador';

export interface User {
  id: string;
  name: string;
  email: string;
  roles: UserRole[];
  isActive: boolean;
  avatar?: string;
  institution?: string;
  createdAt: string;
  lastLogin?: string;
  /** Senha provisória: precisa trocar no primeiro login (RF-04). */
  mustChangePassword?: boolean;
  /** Conta criada pela própria pessoa (cadastro aberto): projetos só com Google Drive. */
  selfSignup?: boolean;
  /** Excluída pelo admin (anonimizada). */
  anonymized?: boolean;
}

export type MarkType = 'point' | 'box' | 'polygon';
/** Chave de uma classe do projeto (R-24), ex.: 'reagente', 'mitose'. Ver src/utils/classes.ts. */
export type MarkLabel = string;

export interface AnnotationMark {
  id: string;
  type: MarkType;
  label: MarkLabel;
  isAutoSuggested: boolean; // Pre-annotation uses dashed outline; manual uses solid outline
  /** Origem da marcação (premissa da Q2): permite medir o efeito da pré-anotação. */
  origin?: 'manual' | 'pre_anotacao' | 'pre_anotacao_editada';
  // For point:
  x: number; // 0 to 100 (percentage of image width)
  y: number; // 0 to 100 (percentage of image height)
  // For box:
  width?: number;
  height?: number;
  // For polygon:
  points?: Array<{ x: number; y: number }>;
  createdAt: string;
}

export interface AnalysisVersion {
  versionNumber: number;
  createdAt: string;
  savedBy: string; // Evaluator pseudonym or blind ID
  /** Contagem de cada classe (R-09): { chave_da_classe: quantidade }. */
  classCounts: Record<string, number>;
  /** Tipo da versão: salva, finalização, reabertura (R-30) ou restauração. */
  kind?: 'autosave' | 'manual' | 'finalizacao' | 'restauracao' | 'reabertura';
  marks: AnnotationMark[];
  observation: string;
}

export type AnalysisStatus = 'pendente' | 'em_andamento' | 'finalizada';

export interface EvaluatorAnalysis {
  id: string;
  imageId: string;
  evaluatorId: string;
  evaluatorCode: string; // e.g., "Avaliador A", "Avaliador B" (never real names shown to validator)
  status: AnalysisStatus;
  currentVersion: number;
  lastSavedAt: string;
  finalizedAt?: string;
  marks: AnnotationMark[];
  observation: string;
  history: AnalysisVersion[];
  hashSHA256: string;
  /** R-30: já foi reavaliada (pedido aprovado). */
  reevaluated?: boolean;
  /** R-30: o pedido de reavaliação mais recente. */
  reevaluation?: ReevaluationInfo;
}

export interface ReevaluationInfo {
  id: string;
  status: 'pendente' | 'aprovado' | 'recusado';
  reason: string;
  requestedAt: string;
  decisionNote?: string;
}

export interface ImageItem {
  id: string;
  code: string; // e.g., "LT01-0042"
  batchId: string;
  batchName: string;
  imageUrl: string;
  opticalMagnification: string; // e.g. "40x Óptico"
  organ: string; // e.g. "Mama - Carcinoma Ductal Invasivo"
  uploadedAt: string;
  width: number;
  height: number;
  assignedEvaluatorIds: string[];
  requiredEvaluatorsCount: number; // N, default 3
  status: 'pendente' | 'em_andamento' | 'pronta_para_validacao' | 'validada';
  consensusResult?: ConsensusResult;
  /** Retirada do lote pelo gestor (nada é apagado). */
  withdrawnAt?: string;
  withdrawReason?: string;
}

export interface ConsensusResult {
  id: string;
  imageId: string;
  validatorId: string;
  validatorName: string;
  adoptedAnalysisCode?: string; // e.g. "Análise A" or "Consenso Fisionado"
  /** Contagem de cada classe no resultado (R-09). */
  classCounts: Record<string, number>;
  justification: string;
  frozenAt: string;
  isImmutable: boolean;
  hashSHA256: string;
}

export interface Batch {
  id: string;
  projectId?: string;
  name: string;
  evaluatorsPerImage: number; // N, default 3, min 1
  createdAt: string;
  createdBy: string;
  description: string;
  imagesCount: number;
  completedImagesCount: number;
  /** Pasta pública do Google Drive com as imagens (projetos drive). */
  driveFolderId?: string;
}

export interface UploadBatchResult {
  uploaded: number;
  duplicates: number;
  rejected: Array<{ filename: string; reason: string }>;
  exifWarningShown: boolean;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  action: string;
  category: 'auth' | 'annotation' | 'validation' | 'batch' | 'user_management' | 'security' | 'export';
  timestamp: string;
  ipAddress: string;
  device: string;
  imageId?: string;
  batchId?: string;
  /** Projeto do evento (eventos de projeto, como classes e equipe, não têm lote nem imagem). */
  projectId?: string;
  hashSHA256: string;
  details?: string;
  /** R-24: evento destacado no registro de atividades (mudanças de classe). */
  highlight?: boolean;
}

/** R-27: quem está (ou esteve) na equipe do projeto. removedAt = retirado (nada é apagado). */
export interface ProjectMember {
  projectId: string;
  profileId: string;
  role: 'Avaliador' | 'Validador';
  addedAt: string;
  removedAt: string | null;
}

export interface Project {
  id: string;
  name: string;
  code: string;
  description: string;
  managerId: string;
  managerName: string;
  batchesCount: number;
  createdAt: string;
  status: 'ativo' | 'concluido' | 'pausado';
  /** Onde ficam as imagens: bucket do Segmenta (r2) ou pasta pública do Google Drive do gestor. */
  storage?: 'r2' | 'drive';
  /** Mantém os metadados (EXIF, XMP...) das imagens enviadas; escolhido na criação do projeto. */
  keepMetadata?: boolean;
}
