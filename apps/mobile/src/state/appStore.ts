/**
 * Estado global do app (porte do AppContext do protótipo para Zustand).
 *
 * Cada ação chama o banco (RPCs de supabase/migrations) ou uma Edge Function e
 * depois recarrega os dados do papel ativo (refresh). O banco aplica o RLS e as
 * regras (RN-07, RN-08, RF-29...) e grava o log de auditoria com hash SHA-256 encadeado.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { createLocalLabel, LOCAL_USER, loadLocalData, updateLocalLabel } from '@/data/local/localData';
import * as localRepo from '@/data/local/localRepo';
import { toDbRoles } from '@/data/mappers';
import * as repo from '@/data/repo';
import { uploadImagesToBatch } from '@/services/cloudflare';
import { deviceLabel } from '@/services/device';
import { invokeFunction, rpc, supabase } from '@/services/supabase';
import { clearAllDrafts } from '@/storage/drafts';
import type {
  ProjectMember,
  AnnotationMark,
  AuditLog,
  Batch,
  EvaluatorAnalysis,
  ImageItem,
  Project,
  User,
  UserRole,
} from '@/types';
import { parseDriveFolderId } from '@/utils/drive';
import { passwordProblem } from '@/utils/password';
import { DEFAULT_LABELS, MAX_ACTIVE_LABELS, type ProjectLabel } from '@/utils/classes';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const ROLE_ORDER: UserRole[] = ['Admin', 'Gestor', 'Avaliador', 'Validador'];

/** Rota inicial de cada papel (Expo Router). */
export function roleHome(role: UserRole) {
  switch (role) {
    case 'Avaliador':
      return '/avaliador' as const;
    case 'Validador':
      return '/validador' as const;
    case 'Gestor':
      return '/gestor' as const;
    case 'Admin':
      return '/admin/usuarios' as const;
  }
}

export interface UploadSummary {
  uploaded: string[];
  duplicates: string[];
  rejected: { filename: string; reason: string }[];
  sanitized: number;
  /** Imagens que receberam a pré-anotação importada (YOLO/LabelMe). */
  preAnnotated: number;
  /** Imagens cuja pré-anotação não foi gravada (a imagem entrou). */
  preAnnotationFailed: { filename: string; reason: string }[];
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado.');

const TWO_FACTOR_ERRORS: Record<string, string> = {
  INVALID_CODE: 'Código incorreto.',
  EXPIRED: 'O código expirou. Toque em "Reenviar código".',
  TOO_MANY_ATTEMPTS: 'Muitas tentativas com este código. Peça um novo.',
  NO_CHALLENGE: 'Nenhum código ativo para esta sessão. Toque em "Reenviar código".',
  INACTIVE: 'Usuário desativado.',
};

interface AppState {
  // Sessão
  booting: boolean;
  /** Uso sem login: tudo fica neste computador (src/data/local), nada vai à nuvem. */
  localMode: boolean;
  enterLocalMode: () => Promise<void>;
  exitLocalMode: () => Promise<void>;
  /** Modo local: reabre a própria análise finalizada (cria uma versão "reabertura"). */
  reopenLocalAnalysis: (analysisId: string) => Promise<Result>;
  currentUser: User | null;
  pendingUserId: string | null; // senha conferida, aguardando o código 2FA
  activeRole: UserRole;
  activeProjectId: string | null; // projeto em foco do gestor
  isOnline: boolean;
  toastMessage: string | null;
  /** 'warning': alerta amarelo (ex.: upload com duplicadas ou recusadas). */
  toastTone: 'success' | 'warning';

  // Dados
  users: User[];
  projects: Project[];
  batches: Batch[];
  images: ImageItem[];
  analyses: EvaluatorAnalysis[];
  auditLogs: AuditLog[];
  validationFinalized: Record<string, number>; // imageId → análises finalizadas (fila do validador)
  imageVersions: Record<string, string>; // imageId → imageVersionId
  loading: boolean;

  // Navegação auxiliar
  lastAnnotationImageId: string | null;
  lastComparisonImageId: string | null;

  // Sessão e utilidades
  showToast: (message: string, tone?: 'success' | 'warning') => void;
  setIsOnline: (online: boolean) => void;
  setActiveRole: (role: UserRole) => void;
  setActiveProjectId: (projectId: string) => void;
  setLastAnnotationImage: (imageId: string) => void;
  setLastComparisonImage: (imageId: string) => void;
  addAuditLog: (action: string, category: AuditLog['category'], details?: string, imageId?: string, batchId?: string, extra?: { projectId?: string; highlight?: boolean }) => void;

  /** Recarrega os dados do papel ativo. */
  refresh: () => Promise<void>;
  /** Ao abrir o app: retoma a sessão salva se o 2FA dela já foi confirmado. */
  restoreSession: () => Promise<void>;

  // Autenticação (RF-01 a RF-03)
  login: (email: string, password: string) => Promise<Result<{ twoFactorRequired: boolean; role?: UserRole }>>;
  verify2FA: (code: string) => Promise<Result<{ role: UserRole }>>;
  resend2FA: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  resetPassword: (password: string) => Promise<Result>;
  logout: () => Promise<void>;

  // Validador (RF-32)
  submitConsensus: (data: {
    imageId: string;
    adoptedAnalysisCode: string;
    /** Letra da análise adotada; ausente = consenso (marcações em que todas concordam). */
    adoptedBlindCode?: string;
    /** R-09: marcações do consenso (quando não adota uma análise). */
    consensusMarks?: AnnotationMark[];
    /** Contagem por classe do resultado (adotada ou consenso). */
    classCounts: Record<string, number>;
    justification: string;
  }) => Promise<Result>;

  // Gestor (RF-08 a RF-10, RF-29, RF-40)
  /** `requestId`: chave gerada ao abrir o formulário; reenviar com a mesma chave não duplica. */
  createBatch: (projectId: string, name: string, evaluatorsPerImage: number, description: string, requestId: string) => Promise<Result>;
  /** Higieniza, calcula o SHA-256 e envia ao R2 (com conferência no servidor). */
  uploadImages: (
    batchId: string,
    assets: DocumentPickerAsset[],
    onProgress?: (text: string) => void,
    /** Anotações prontas: devolve a pré-anotação de cada arquivo de imagem (ou null). */
    preAnnotationFor?: (fileName: string) => AnnotationMark[] | null,
  ) => Promise<UploadSummary>;
  assignEvaluators: (imageIds: string[], evaluatorIds: string[]) => Promise<Result<{ created: number }>>;

  // Admin (RF-04, RF-06, RF-07, RF-09)
  /** RF-04: 'senha' gera a senha provisória (devolvida uma vez); 'convite' manda o link por e-mail. */
  createUser: (data: { name: string; email: string; institution?: string; roles: UserRole[] }, modo?: 'senha' | 'convite') => Promise<Result<{ tempPassword?: string }>>;
  /** RF-04: o admin gera uma nova senha provisória para outra pessoa. */
  resetUserPassword: (userId: string) => Promise<Result<{ tempPassword: string }>>;
  /** Gestor: órgão e aumento de uma imagem do lote. */
  updateImageMetadata: (imageId: string, organ: string, opticalMagnification: string) => Promise<Result>;
  /** Gestor: retira a imagem do lote (com motivo); análises pendentes são canceladas. */
  withdrawImage: (imageId: string, reason: string) => Promise<Result<{ cancelled: number }>>;
  adminDeleteImage: (imageId: string) => Promise<Result<{ code: string; filesFailed: number }>>;
  adminDeleteUser: (userId: string) => Promise<Result>;
  /** RF-04: a pessoa troca a senha provisória no primeiro login. */
  changeMyPassword: (current: string, next: string) => Promise<Result<{ role: UserRole }>>;
  toggleUserActive: (userId: string) => Promise<Result>;
  updateUserRoles: (userId: string, roles: UserRole[]) => Promise<Result>;
  createProject: (name: string, description: string, managerId: string, requestId: string, keepMetadata?: boolean) => Promise<Result>;
  /** R-25: o admin edita o projeto e troca o gestor. */
  updateProject: (projectId: string, patch: repo.ProjectPatch) => Promise<Result>;
  /** R-27: equipe do projeto (gestor). */
  projectMembers: ProjectMember[];
  /** R-24: classes de cada projeto (gestor e admin). */
  labelsByProject: Record<string, ProjectLabel[]>;
  createLabel: (projectId: string, data: { name: string; color: string; symbol: ProjectLabel['symbol'] }) => Promise<Result>;
  updateLabel: (projectId: string, key: string, patch: repo.LabelPatch) => Promise<Result>;
  /** R-30: o avaliador pede a reavaliação de uma análise finalizada. */
  requestReevaluation: (analysisId: string, reason: string) => Promise<Result>;
  /** R-30: o gestor aprova ou recusa (recusar exige justificativa). */
  decideReevaluation: (analysisId: string, approve: boolean, note: string) => Promise<Result>;
  addProjectMember: (projectId: string, profileId: string, role: ProjectMember['role']) => Promise<Result>;
  addProjectMemberByEmail: (projectId: string, email: string, role: ProjectMember['role']) => Promise<Result>;
  createDriveProject: (name: string, description: string, requestId: string) => Promise<Result<{ projectId: string }>>;
  createDriveBatch: (projectId: string, name: string, folderLink: string, evaluatorsPerImage: number, requestId: string) => Promise<Result>;
  syncDriveBatch: (
    batchId: string,
    annotations?: { mapping: Record<string, string | null>; mode: 'caixas' | 'pontos' },
  ) => Promise<Result<{ report: repo.DriveSyncResult }>>;
  previewDriveBatch: (batchId: string) => Promise<Result<{ preview: repo.DriveSyncPreview }>>;
  removeProjectMember: (projectId: string, profileId: string, role: ProjectMember['role']) => Promise<Result<{ suspended: number }>>;
  decideAnalysisInclusion: (analysisId: string, include: boolean, justification: string) => Promise<Result>;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

const LOCAL_MODE_KEY = 'segmenta.localMode';

/** Classes do projeto a que a imagem pertence (R-24); sem projeto conhecido, as padrão. */
export function labelsOfImage(state: { images: ImageItem[]; batches: Batch[]; labelsByProject: Record<string, ProjectLabel[]> }, imageId: string | null | undefined): ProjectLabel[] {
  const image = state.images.find((i) => i.id === imageId);
  const projectId = state.batches.find((b) => b.id === image?.batchId)?.projectId;
  return (projectId && state.labelsByProject[projectId]) || DEFAULT_LABELS;
}

export const useAppStore = create<AppState>()((set, get) => {
  const me = () => get().currentUser;

  // Depois do 2FA (ou ao retomar a sessão), carrega o perfil e os dados.
  const finishLogin = async (): Promise<Result<{ role: UserRole }>> => {
    const session = await repo.loadMySession();
    if (!session.authenticated || !session.user_id || !session.is_active) {
      await supabase.auth.signOut();
      return { ok: false, error: 'Usuário desativado ou sessão inválida.' };
    }
    const user = (await repo.loadProfile(session.user_id)) ?? {
      id: session.user_id,
      name: session.name ?? '',
      email: session.email ?? '',
      roles: [],
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    if (!user.roles.length) {
      await supabase.auth.signOut();
      return { ok: false, error: 'Sua conta ainda não tem papel atribuído. Fale com o administrador.' };
    }
    const role = ROLE_ORDER.find((r) => user.roles.includes(r)) ?? user.roles[0];
    set({ currentUser: user, pendingUserId: null, activeRole: role, activeProjectId: null });
    await get().refresh();
    return { ok: true, role };
  };

  const emptyData = { users: [], projects: [], batches: [], images: [], analyses: [], auditLogs: [], validationFinalized: {}, imageVersions: {}, projectMembers: [], labelsByProject: {} };

  /** Executa a ação no banco, recarrega os dados e traduz erros em { ok: false }. */
  const remote = async <T extends object = object>(fn: () => Promise<T | { ok: false; error?: string } | void>): Promise<Result<T>> => {
    try {
      const res = await fn();
      if (res && 'ok' in res && res.ok === false) {
        return { ok: false, error: res.error === 'NOT_FOUND' || res.error === 'FORBIDDEN' ? 'Acesso negado ou registro inexistente.' : (res.error ?? 'Operação recusada.') };
      }
      await get().refresh();
      return { ok: true, ...((res ?? {}) as T) };
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  };

  return {
    booting: true,
    localMode: false,
    currentUser: null,
    pendingUserId: null,
    activeRole: 'Avaliador',
    activeProjectId: null,
    isOnline: true,
    toastMessage: null,
    toastTone: 'success',
    users: [],
    projects: [],
    batches: [],
    images: [],
    analyses: [],
    auditLogs: [],
    projectMembers: [],
    labelsByProject: {},
    validationFinalized: {},
    imageVersions: {},
    loading: false,
    lastAnnotationImageId: null,
    lastComparisonImageId: null,

    refresh: async () => {
      const user = me();
      if (!user) return;
      set({ loading: true });
      try {
        const data = get().localMode ? await loadLocalData() : await repo.loadRoleData(get().activeRole, user);
        set({ ...data, loading: false });
      } catch (e) {
        set({ loading: false });
        get().showToast(`Não foi possível carregar os dados: ${errorText(e)}`);
      }
    },
    restoreSession: async () => {
      try {
        if ((await AsyncStorage.getItem(LOCAL_MODE_KEY).catch(() => null)) === '1') {
          await get().enterLocalMode();
          return;
        }
        const { data } = await supabase.auth.getSession();
        if (!data.session) return;
        const session = await repo.loadMySession();
        // Sessão com 2FA pendente não é retomada: volta para o login.
        if (session.authenticated && session.is_active && session.two_factor_verified !== false) await finishLogin();
      } catch {
        // sem rede ou sessão expirada: segue para o login
      } finally {
        set({ booting: false });
      }
    },

    showToast: (message, tone = 'success') => {
      clearTimeout(toastTimer);
      set({ toastMessage: message, toastTone: tone });
      // Alerta fica um pouco mais na tela, para dar tempo de ler.
      toastTimer = setTimeout(() => set({ toastMessage: null }), tone === 'warning' ? 7000 : 4000);
    },
    setIsOnline: (isOnline) => set({ isOnline }),
    setActiveRole: (activeRole) => {
      set({ activeRole, ...emptyData });
      get().addAuditLog('PERFIL_TROCADO', 'auth', `Papel ativo: ${activeRole}.`);
      void get().refresh();
    },
    setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
    setLastAnnotationImage: (lastAnnotationImageId) => set({ lastAnnotationImageId }),
    setLastComparisonImage: (lastComparisonImageId) => set({ lastComparisonImageId }),

    addAuditLog: (action, category, details, imageId, batchId, extra) => {
      if (get().localMode) return; // uso local: não há log no servidor
      // Ações críticas já são registradas pelas RPCs; aqui só as do próprio app.
      const projectId = extra?.projectId
        ?? (action === 'EXPORTACAO' ? (get().activeProjectId ?? get().projects.find((p) => p.managerId === me()?.id)?.id) : undefined);
      void repo.logEvent(action, category, details, { imageId, batchId, projectId });
    },

    // --- Autenticação -----------------------------------------------------------
    login: async (email, password) => {
      try {
        // A Edge Function confere a senha e limita tentativas; com o 2FA ligado, envia o código.
        const res = await invokeFunction<{ access_token: string; refresh_token: string; two_factor_required: boolean }>('auth-login', {
          email,
          password,
          device: deviceLabel(),
        });
        const { data, error } = await supabase.auth.setSession({ access_token: res.access_token, refresh_token: res.refresh_token });
        if (error || !data.user) return { ok: false, error: 'Não foi possível iniciar a sessão.' };
        set({ pendingUserId: data.user.id });
        // RF-04: senha provisória — entra, mas a tela "Crie sua senha" segura o resto (o banco também).
        if (!res.two_factor_required && (await repo.loadMySession()).must_change_password) {
          const done = await finishLogin();
          return done.ok ? { ok: true, twoFactorRequired: false, role: done.role } : done;
        }
        if (!res.two_factor_required) {
          await rpc('register_login', { p_device: deviceLabel() });
          const done = await finishLogin();
          return done.ok ? { ok: true, twoFactorRequired: false, role: done.role } : done;
        }
        return { ok: true, twoFactorRequired: true };
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
    },
    verify2FA: async (code) => {
      try {
        const res = await rpc<{ ok: boolean; error?: string; attempts_left?: number }>('verify_two_factor_code', { p_code: code, p_device: deviceLabel() });
        if (!res.ok) {
          const base = TWO_FACTOR_ERRORS[res.error ?? ''] ?? 'Código de verificação incorreto ou expirado.';
          return { ok: false, error: res.attempts_left !== undefined ? `${base} Restam ${res.attempts_left} tentativa(s).` : base };
        }
        return await finishLogin();
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
    },
    resend2FA: async () => {
      try {
        await invokeFunction('auth-resend-2fa', {});
      } catch (e) {
        get().showToast(errorText(e));
        return;
      }
      get().showToast('Novo código de verificação enviado para o seu e-mail institucional.');
    },
    requestPasswordReset: async (email) => {
      // A resposta na tela é a mesma para e-mail cadastrado ou não (RF-03).
      const redirectTo = Platform.OS === 'web' && typeof window !== 'undefined' ? `${window.location.origin}/redefinir-senha` : undefined;
      await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
    },
    resetPassword: async (password) => {
      if (password.length < 8) return { ok: false, error: 'A senha deve possuir no mínimo 8 caracteres.' };
      if (!/[A-Z]/.test(password) || !/\d/.test(password)) {
        return { ok: false, error: 'Use ao menos uma letra maiúscula e um número.' };
      }
      // O link do e-mail abre uma sessão de recuperação (detectSessionInUrl na web).
      const { data } = await supabase.auth.getSession();
      if (!data.session) return { ok: false, error: 'Link inválido ou expirado. Peça um novo em "Esqueci a senha".' };
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { ok: false, error: error.message };
      await supabase.auth.signOut({ scope: 'global' }); // encerra todas as sessões (RF-03)
      return { ok: true };
    },
    enterLocalMode: async () => {
      await AsyncStorage.setItem(LOCAL_MODE_KEY, '1').catch(() => undefined);
      set({ ...emptyData, localMode: true, currentUser: LOCAL_USER, pendingUserId: null, activeRole: 'Avaliador', activeProjectId: null });
      await get().refresh();
    },
    exitLocalMode: async () => {
      await AsyncStorage.removeItem(LOCAL_MODE_KEY).catch(() => undefined);
      // Os rascunhos e os dados locais ficam: são da pessoa, neste computador.
      set({ ...emptyData, localMode: false, currentUser: null, lastAnnotationImageId: null, lastComparisonImageId: null });
    },
    reopenLocalAnalysis: async (analysisId) => {
      try {
        const res = await localRepo.reopenAnalysis(analysisId);
        if (!res.ok) return { ok: false, error: 'Não foi possível reabrir a análise.' };
        await get().refresh();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
    },
    logout: async () => {
      if (get().localMode) return get().exitLocalMode();
      await repo.logEvent('LOGOUT', 'auth', 'Usuário desconectado.'); // antes de encerrar a sessão
      await supabase.auth.signOut().catch(() => undefined);
      set(emptyData);
      await clearAllDrafts(); // rascunhos só vivem até o logout (seção 8 dos requisitos)
      set({ currentUser: null, pendingUserId: null, lastAnnotationImageId: null, lastComparisonImageId: null });
    },

    // --- Validador ------------------------------------------------------------------
    submitConsensus: async (data) =>
      remote(() =>
        repo.submitValidation({
          imageId: data.imageId,
          adoptedBlindCode: data.adoptedBlindCode,
          consensusMarks: data.consensusMarks,
          justification: data.justification,
        }),
      ),

    // --- Gestor ---------------------------------------------------------------------
    createBatch: async (projectId, name, evaluatorsPerImage, description, requestId) => {
      if (!name.trim()) return { ok: false, error: 'O nome do lote é obrigatório.' };
      if (evaluatorsPerImage < 1 || evaluatorsPerImage > 26) return { ok: false, error: 'N deve ficar entre 1 e 26.' };
      return remote(() => repo.createBatch(projectId, name.trim(), evaluatorsPerImage, description.trim(), requestId));
    },

    uploadImages: async (batchId, assets, onProgress, preAnnotationFor) => {
      // R2 (quarentena) + r2-confirm-upload. A pré-anotação por cor (só Ki-67) saiu:
      // agora é o "pré-marcar por exemplo", feito pelo avaliador na tela de anotação.
      let preAnnotated = 0;
      const preAnnotationFailed: UploadSummary['preAnnotationFailed'] = [];
      const batch = get().batches.find((b) => b.id === batchId);
      const project = get().projects.find((p) => p.id === batch?.projectId);
      const report = await uploadImagesToBatch(assets, {
        batchId,
        keepMetadata: project?.keepMetadata === true,
        onRegistered: preAnnotationFor
          ? async (imageVersionId, _bytes, _mime, fileName) => {
              const marks = preAnnotationFor(fileName);
              if (!marks) return;
              try {
                const res = await repo.setPreAnnotation(imageVersionId, marks);
                if (res.ok) preAnnotated++;
                else preAnnotationFailed.push({ filename: fileName, reason: 'Sem permissão para gravar a pré-anotação.' });
              } catch (e) {
                preAnnotationFailed.push({ filename: fileName, reason: errorText(e) });
              }
            }
          : undefined,
        onProgress: (done, total, name) => onProgress?.(`Enviado ${done} de ${total}: ${name}`),
      });
      await get().refresh();
      return {
        uploaded: report.uploadedCodes,
        duplicates: report.duplicateFiles.map((d) => d.existingCode ?? d.filename),
        rejected: report.rejected,
        sanitized: report.sanitized,
        preAnnotated,
        preAnnotationFailed,
      };
    },

    assignEvaluators: async (imageIds, evaluatorIds) => {
      const targets = get().images.filter((i) => imageIds.includes(i.id));
      if (!targets.length || !evaluatorIds.length) return { ok: false, error: 'Selecione imagens e ao menos 1 avaliador.' };
      // O banco aplica RN-07, RF-29 e o papel Avaliador; as mensagens de erro já vêm em português.
      return remote(async () => {
        const res = await repo.assignEvaluators(imageIds, evaluatorIds);
        return { ...res, created: res.created ?? 0 };
      });
    },

    // --- Admin ----------------------------------------------------------------------
    createUser: async ({ name, email, institution, roles }, modo = 'senha') => {
      if (!name.trim() || !email.trim()) return { ok: false, error: 'Nome e e-mail são obrigatórios.' };
      if (!roles.length) return { ok: false, error: 'O usuário deve possuir pelo menos um papel atribuído.' };
      if (get().users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) {
        return { ok: false, error: 'Já existe um usuário com este e-mail.' };
      }
      // Edge Function com o service_role: senha provisória (devolvida uma vez) ou convite por e-mail.
      return remote(async () => {
        const res = await repo.createUserAccount({ name: name.trim(), email: email.trim(), institution, roles: toDbRoles(roles) }, modo);
        return { tempPassword: res.temp_password };
      });
    },
    updateImageMetadata: async (imageId, organ, opticalMagnification) => {
      return remote(async () => {
        const res = await repo.updateImageMetadata(imageId, organ, opticalMagnification);
        return res.ok ? undefined : { ok: false as const, error: res.error === 'WITHDRAWN' ? 'A imagem foi retirada do lote.' : res.error };
      });
    },
    withdrawImage: async (imageId, reason) => {
      if (reason.trim().length < 10) return { ok: false, error: 'Retirar exige um motivo (mínimo de 10 caracteres).' };
      return remote<{ cancelled: number }>(async () => {
        const res = await repo.withdrawImage(imageId, reason.trim());
        return res.ok ? { cancelled: res.cancelled ?? 0 } : { ok: false as const, error: res.error };
      });
    },
    adminDeleteImage: async (imageId) =>
      remote(async () => {
        const res = await repo.adminDeleteImage(imageId);
        return { code: res.code, filesFailed: res.files_failed };
      }),
    adminDeleteUser: async (userId) => {
      if (userId === me()?.id) return { ok: false, error: 'Você não pode excluir a sua própria conta.' };
      return remote(async () => {
        await repo.adminDeleteUser(userId);
      });
    },
    resetUserPassword: async (userId) => {
      if (userId === me()?.id) return { ok: false, error: 'Use a troca de senha da sua própria conta.' };
      return remote(async () => {
        const res = await repo.resetUserPassword(userId);
        return { tempPassword: res.temp_password };
      });
    },
    changeMyPassword: async (current, next) => {
      const problem = passwordProblem(next);
      if (problem) return { ok: false, error: problem };
      if (next === current) return { ok: false, error: 'A senha nova precisa ser diferente da provisória.' };
      if (!me()) return { ok: false, error: 'Sessão expirada. Entre novamente.' };
      try {
        await repo.changeMyPassword(current, next);
        const session = await repo.loadMySession();
        if (!session.two_factor_required) await rpc('register_login', { p_device: deviceLabel() });
        return await finishLogin();
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
    },
    toggleUserActive: async (userId) => {
      if (userId === me()?.id) return { ok: false, error: 'Você não pode desativar a própria conta.' };
      const target = get().users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Usuário não encontrado.' };
      return remote(() => repo.adminUpdateUser(userId, { isActive: !target.isActive }));
    },
    updateUserRoles: async (userId, roles) => {
      if (!roles.length) return { ok: false, error: 'O usuário deve possuir pelo menos um papel atribuído.' };
      if (userId === me()?.id && !roles.includes('Admin')) {
        return { ok: false, error: 'Você não pode remover o próprio papel de administrador.' };
      }
      return remote(() => repo.adminUpdateUser(userId, { roles: toDbRoles(roles) }));
    },
    createProject: async (name, description, managerId, requestId, keepMetadata = false) => {
      if (!name.trim()) return { ok: false, error: 'O nome do projeto é obrigatório.' };
      const manager = get().users.find((u) => u.id === managerId);
      if (!manager || !manager.isActive || !manager.roles.includes('Gestor')) {
        return { ok: false, error: 'O gestor designado precisa estar ativo e ter o papel Gestor.' };
      }
      return remote(() => repo.createProject(name.trim(), description.trim(), managerId, requestId, keepMetadata));
    },
    addProjectMember: async (projectId, profileId, role) => {
      return remote(async () => {
        const res = await repo.addProjectMember(projectId, profileId, role);
        return res.ok ? undefined : { ok: false as const, error: res.error };
      });
    },
    addProjectMemberByEmail: async (projectId, email, role) => {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return { ok: false, error: 'Informe um e-mail válido.' };
      return remote(async () => {
        const res = await repo.addProjectMemberByEmail(projectId, email, role);
        if (res.ok) return undefined;
        return {
          ok: false as const,
          error: res.error === 'NO_ACCOUNT' ? 'Não há conta com este e-mail. Peça para a pessoa criar a conta no Segmenta e tente de novo.' : res.error,
        };
      });
    },
    createDriveProject: async (name, description, requestId) => {
      if (name.trim().length < 3) return { ok: false, error: 'O nome do projeto precisa ter ao menos 3 caracteres.' };
      const result = await remote<{ projectId: string }>(async () => {
        const res = await repo.createDriveProject(name.trim(), description.trim(), requestId);
        return res.ok ? { projectId: res.project_id } : { ok: false as const, error: res.error };
      });
      if (result.ok) set({ activeProjectId: result.projectId });
      return result;
    },
    createDriveBatch: async (projectId, name, folderLink, evaluatorsPerImage, requestId) => {
      const folderId = parseDriveFolderId(folderLink);
      if (!name.trim()) return { ok: false, error: 'O nome do lote é obrigatório.' };
      if (!folderId) return { ok: false, error: 'Cole o link da pasta do Google Drive (drive.google.com/drive/folders/...).' };
      if (evaluatorsPerImage < 1 || evaluatorsPerImage > 26) return { ok: false, error: 'N deve ficar entre 1 e 26.' };
      return remote(async () => {
        const res = await repo.createDriveBatch(projectId, name.trim(), folderId, evaluatorsPerImage, requestId);
        return res.ok ? undefined : { ok: false as const, error: res.error };
      });
    },
    syncDriveBatch: async (batchId, annotations) =>
      remote<{ report: repo.DriveSyncResult }>(async () => ({ report: await repo.syncDriveBatch(batchId, annotations) })),
    previewDriveBatch: async (batchId) => remote<{ preview: repo.DriveSyncPreview }>(async () => ({ preview: await repo.previewDriveBatch(batchId) })),
    removeProjectMember: async (projectId, profileId, role) => {
      return remote<{ suspended: number }>(async () => {
        const res = await repo.removeProjectMember(projectId, profileId, role);
        return res.ok ? { suspended: res.suspended ?? 0 } : { ok: false as const, error: res.error };
      });
    },
    decideAnalysisInclusion: async (analysisId, include, justification) => {
      if (justification.trim().length < 10) return { ok: false, error: 'A decisão exige justificativa (mínimo de 10 caracteres).' };
      try {
        const res = await repo.setAnalysisInclusion(analysisId, include, justification.trim());
        return res.ok ? { ok: true } : { ok: false, error: 'Acesso negado ou registro inexistente.' };
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
    },
    createLabel: async (projectId, data) => {
      const list = get().labelsByProject[projectId] ?? DEFAULT_LABELS;
      if (data.name.trim().length < 1 || data.name.trim().length > 80) return { ok: false, error: 'O nome da classe deve ter de 1 a 80 caracteres.' };
      if (!/^#[0-9a-fA-F]{6}$/.test(data.color)) return { ok: false, error: 'Escolha uma cor válida.' };
      if (list.filter((l) => l.isActive).length >= MAX_ACTIVE_LABELS) {
        return { ok: false, error: `O projeto já tem ${MAX_ACTIVE_LABELS} classes ativas. Desative uma antes de criar outra.` };
      }
      if (list.some((l) => l.name.trim().toLowerCase() === data.name.trim().toLowerCase())) return { ok: false, error: 'Já existe uma classe com esse nome.' };
      return remote(() => (get().localMode ? createLocalLabel(projectId, data) : repo.createLabel(projectId, data, list)));
    },
    updateLabel: async (projectId, key, patch) => {
      const list = get().labelsByProject[projectId] ?? DEFAULT_LABELS;
      const old = list.find((l) => l.key === key);
      if (!old) return { ok: false, error: 'Classe não encontrada.' };
      if (patch.name !== undefined && (patch.name.trim().length < 1 || patch.name.trim().length > 80)) return { ok: false, error: 'O nome da classe deve ter de 1 a 80 caracteres.' };
      if (patch.isActive && !old.isActive && list.filter((l) => l.isActive).length >= MAX_ACTIVE_LABELS) {
        return { ok: false, error: `O projeto já tem ${MAX_ACTIVE_LABELS} classes ativas. Desative uma antes de reativar outra.` };
      }
      return remote(() => (get().localMode ? updateLocalLabel(projectId, key, patch) : repo.updateLabel(projectId, key, patch)));
    },
    requestReevaluation: async (analysisId, reason) => {
      if (reason.trim().length < 10) return { ok: false, error: 'O pedido exige um motivo (mínimo de 10 caracteres).' };
      return remote(() => repo.requestReevaluation(analysisId, reason.trim()));
    },
    decideReevaluation: async (analysisId, approve, note) => {
      const analysis = get().analyses.find((a) => a.id === analysisId);
      const request = analysis?.reevaluation;
      if (!analysis || !request || request.status !== 'pendente') return { ok: false, error: 'Pedido não encontrado ou já decidido.' };
      if (!approve && note.trim().length < 10) return { ok: false, error: 'Recusar exige justificativa (mínimo de 10 caracteres).' };
      return remote(() => repo.decideReevaluation(request.id, approve, note.trim() || null));
    },
    updateProject: async (projectId, patch) => {
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) return { ok: false, error: 'Projeto não encontrado.' };
      if (patch.name !== undefined && patch.name.trim().length < 3) return { ok: false, error: 'O nome do projeto precisa de ao menos 3 letras.' };
      const changingManager = patch.managerId !== undefined && patch.managerId !== project.managerId;
      const manager = changingManager ? get().users.find((u) => u.id === patch.managerId) : undefined;
      if (changingManager && (!manager || !manager.isActive || !manager.roles.includes('Gestor'))) {
        return { ok: false, error: 'O gestor designado precisa estar ativo e ter o papel Gestor.' };
      }
      return remote(() => repo.updateProject(projectId, patch));
    },
  };
});
