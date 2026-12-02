/**
 * R-08: conferência entre os tipos escritos à mão (database.ts e os do repo) e os tipos
 * GERADOS do banco (supabase.generated.ts, por `npm run gen:types` a partir das migrações).
 *
 * Não roda nada: só a checagem de tipos (`tsc`). Se uma migração adicionar, remover ou
 * renomear uma coluna, ou mudar um enum, sem o app acompanhar, a linha da tabela/enum
 * abaixo deixa de compilar e aponta exatamente o que divergiu. O CI ainda regera o
 * supabase.generated.ts e falha se ele estiver desatualizado.
 */
import type { ProjectAnalysisRow } from '@/data/mappers';
import type { Database } from '@/types/supabase.generated';
import type {
  DbAnalysis,
  DbAnalysisStatus,
  DbAnalysisVersion,
  DbAppRole,
  DbAuditCategory,
  DbAuditLog,
  DbBatch,
  DbBatchProgressRow,
  DbConsensusResult,
  DbEvaluatorProgressRow,
  DbImage,
  DbImageStatus,
  DbImageVersion,
  DbLabel,
  DbLabelSymbol,
  DbMyAnalysisRow,
  DbProfile,
  DbProject,
  DbProjectStatus,
  DbValidationKind,
  DbVersionKind,
} from '@/types/database';

type Pub = Database['public'];
type Row<T extends keyof Pub['Tables']> = Pub['Tables'][T]['Row'];
type ViewRow<V extends keyof Pub['Views']> = Pub['Views'][V]['Row'];
type Enum<E extends keyof Pub['Enums']> = Pub['Enums'][E];

/** `true` só se as duas listas de colunas forem iguais; senão mostra as que sobram de cada lado. */
type SameKeys<Hand, Db> = [Exclude<keyof Hand, keyof Db>, Exclude<keyof Db, keyof Hand>] extends [never, never]
  ? true
  : { soNoApp: Exclude<keyof Hand, keyof Db>; soNoBanco: Exclude<keyof Db, keyof Hand> };
/** `true` só se os dois enums tiverem os mesmos valores. */
type SameUnion<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : { soNoApp: Exclude<A, B>; soNoBanco: Exclude<B, A> };

// Tabelas
export const tabelas: {
  profiles: SameKeys<DbProfile, Row<'profiles'>>;
  projects: SameKeys<DbProject, Row<'projects'>>;
  labels: SameKeys<DbLabel, Row<'labels'>>;
  batches: SameKeys<DbBatch, Row<'batches'>>;
  images: SameKeys<DbImage, Row<'images'>>;
  image_versions: SameKeys<DbImageVersion, Row<'image_versions'>>;
  analyses: SameKeys<DbAnalysis, Row<'analyses'>>;
  analysis_versions: SameKeys<DbAnalysisVersion, Row<'analysis_versions'>>;
  consensus_results: SameKeys<DbConsensusResult, Row<'consensus_results'>>;
  audit_logs: SameKeys<DbAuditLog, Row<'audit_logs'>>;
} = {
  profiles: true, projects: true, labels: true, batches: true, images: true, image_versions: true,
  analyses: true, analysis_versions: true, consensus_results: true, audit_logs: true,
};

// Views
export const views: {
  v_my_analyses: SameKeys<DbMyAnalysisRow, ViewRow<'v_my_analyses'>>;
  v_project_analyses: SameKeys<ProjectAnalysisRow, ViewRow<'v_project_analyses'>>;
  v_batch_progress: SameKeys<DbBatchProgressRow, ViewRow<'v_batch_progress'>>;
  v_evaluator_progress: SameKeys<DbEvaluatorProgressRow, ViewRow<'v_evaluator_progress'>>;
} = { v_my_analyses: true, v_project_analyses: true, v_batch_progress: true, v_evaluator_progress: true };

// Enums
export const enums: {
  app_role: SameUnion<DbAppRole, Enum<'app_role'>>;
  project_status: SameUnion<DbProjectStatus, Enum<'project_status'>>;
  image_status: SameUnion<DbImageStatus, Enum<'image_status'>>;
  analysis_status: SameUnion<DbAnalysisStatus, Enum<'analysis_status'>>;
  version_kind: SameUnion<DbVersionKind, Enum<'version_kind'>>;
  validation_kind: SameUnion<DbValidationKind, Enum<'validation_kind'>>;
  audit_category: SameUnion<DbAuditCategory, Enum<'audit_category'>>;
  label_symbol: SameUnion<DbLabelSymbol, Enum<'label_symbol'>>;
} = {
  app_role: true, project_status: true, image_status: true, analysis_status: true,
  version_kind: true, validation_kind: true, audit_category: true, label_symbol: true,
};
