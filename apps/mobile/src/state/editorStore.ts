/**
 * Estado do editor de anotação (02-arquitetura.md §2: "Zustand: sessão e editor").
 * Guarda as marcações abertas, ferramenta e label ativas, desfazer/refazer, o
 * status de salvamento e o rascunho local (RNF-05).
 *
 * Modo real: abre pela RPC open_analysis (que barra análises de outros e grava
 * ANALISE_ABERTA), salva com a "versão base" para detectar outro aparelho
 * salvando ao mesmo tempo (§6.4). Modo demo: usa o appStore em memória.
 *
 * R-28: o trabalho nunca se perde, mas só o "Salvar" de propósito vira versão (e log):
 *   - rascunho no aparelho 0,4 s depois de cada mudança (persistDraft);
 *   - rascunho no servidor por syncDraft (a tela chama no máximo a cada 30 s, ao sair e
 *     quando a rede volta), sem versão nem log;
 *   - ao abrir, vale o rascunho mais recente (aparelho ou servidor) feito sobre a versão atual.
 */
import { create } from 'zustand';

import { DATA_MODE } from '@/data/mode';
import * as repo from '@/data/repo';
import { getSignedImageUrl } from '@/services/cloudflare';
import { isNetworkError } from '@/services/supabase';
import { labelsOfImage, useAppStore } from '@/state/appStore';
import { clearDraft, readDraft, writeDraft } from '@/storage/drafts';
import type { AnnotationMark, MarkLabel, MarkType, RpcFailure, SaveVersionResult } from '@/types';
import { DEFAULT_LABELS, type ProjectLabel, sortLabels } from '@/utils/classes';

/** 'segment': clique segmenta a região (polígono editável), só na web. */
export type Tool = MarkType | 'select' | 'segment';
export type SaveStatus = 'saved' | 'saving' | 'unsaved';

const UNDO_LIMIT = 100; // RF-15 pede pelo menos 50
const real = DATA_MODE === 'supabase';

interface EditorState {
  imageId: string | null;
  analysisId: string | null;
  imageUrl: string | null;
  loading: boolean;
  loadError: string | null;
  marks: AnnotationMark[];
  observation: string;
  activeVersion: number;
  readOnly: boolean;
  /** Pré-anotação guardada da imagem (fonte do botão "pré-marcar não reagentes"). */
  undoStack: AnnotationMark[][];
  redoStack: AnnotationMark[][];
  saveStatus: SaveStatus;
  dirty: boolean;
  restoredDraft: boolean;
  /** Há mudança que ainda não foi para o rascunho do servidor (R-28). */
  draftPending: boolean;
  /** Outro aparelho salvou antes (VERSION_CONFLICT). */
  conflict: { serverVersion: number } | null;
  tool: Tool;
  activeLabel: MarkLabel;
  /** Classes do projeto da análise aberta (R-24); as inativas só desenham marcações antigas. */
  labels: ProjectLabel[];
  selectedMarkId: string | null;

  load: (imageId: string) => Promise<void>;
  setTool: (tool: Tool) => void;
  setActiveLabel: (label: MarkLabel) => void;
  selectMark: (id: string | null) => void;
  addMark: (mark: Omit<AnnotationMark, 'id' | 'createdAt' | 'isAutoSuggested'>) => void;
  replaceMark: (mark: AnnotationMark) => void;
  setMarkLabel: (id: string, label: MarkLabel) => void;
  acceptSuggestion: (id: string) => void;
  removeMark: (id: string) => void;
  setObservation: (text: string) => void;
  /** Pré-marcar por exemplo: acrescenta as sugestões (tracejadas) de uma vez, num passo do desfazer. */
  addSuggestions: (marks: Omit<AnnotationMark, 'id' | 'createdAt' | 'isAutoSuggested'>[]) => number;
  /** Aceita todas as sugestões ainda pendentes. */
  acceptAllSuggestions: () => number;
  undo: () => void;
  redo: () => void;
  save: () => Promise<boolean>;
  /** Envia o rascunho ao servidor se algo mudou desde o último envio (R-28). */
  syncDraft: () => Promise<void>;
  finalize: () => Promise<boolean>;
  restore: (versionNumber: number) => Promise<boolean>;
  resolveConflict: (keep: 'mine' | 'server') => Promise<void>;
}

/** Classes vindas do banco (open_analysis), na ordem do projeto. */
const projectLabels = (list: { key: string; name: string; color: string; symbol: ProjectLabel['symbol']; is_active?: boolean }[] | undefined): ProjectLabel[] =>
  list?.length ? list.map((l, i) => ({ key: l.key, name: l.name, color: l.color, symbol: l.symbol, isActive: l.is_active ?? true, sortOrder: i })) : DEFAULT_LABELS;
/** Mantém a classe escolhida se ela ainda estiver ativa; senão, a primeira ativa. */
const firstActive = (labels: ProjectLabel[], current: string) =>
  labels.some((l) => l.key === current && l.isActive) ? current : (sortLabels(labels).find((l) => l.isActive)?.key ?? current);

let markCounter = 0;
const newMarkId = () => `mk_${Date.now().toString(36)}_${(markCounter++).toString(36)}`;
let draftTimer: ReturnType<typeof setTimeout> | undefined;

const userId = () => useAppStore.getState().currentUser?.id ?? '';
const isFailure = (r: SaveVersionResult | RpcFailure): r is RpcFailure => r.ok === false;

export const useEditorStore = create<EditorState>()((set, get) => {
  // Grava o rascunho no aparelho logo depois de cada mudança (RNF-05).
  const persistDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const { imageId, marks, observation, activeVersion, readOnly, dirty } = get();
      if (imageId && !readOnly && dirty) void writeDraft(userId(), imageId, { baseVersion: activeVersion, marks, observation });
    }, 400);
    if (!get().readOnly) set({ draftPending: true });
  };

  // Toda mudança nas marcações passa por aqui: entra na pilha de desfazer.
  const commit = (marks: AnnotationMark[]) => {
    const { marks: previous, undoStack, readOnly } = get();
    if (readOnly) return;
    set({ marks, undoStack: [...undoStack, previous].slice(-UNDO_LIMIT), redoStack: [], dirty: true, saveStatus: 'unsaved' });
    persistDraft();
  };

  // Atualiza a análise na lista do appStore depois de um salvamento real.
  const patchAnalysis = async (version: number, finalized = false) => {
    const { analysisId, marks, observation } = get();
    if (!analysisId) return;
    const history = await repo.loadHistory(analysisId).catch(() => null);
    useAppStore.setState((s) => ({
      analyses: s.analyses.map((a) =>
        a.id === analysisId
          ? { ...a, currentVersion: version, marks, observation, lastSavedAt: new Date().toISOString(), status: finalized ? 'finalizada' : 'em_andamento', finalizedAt: finalized ? new Date().toISOString() : a.finalizedAt, history: history ?? a.history }
          : a,
      ),
    }));
  };

  const afterServerResult = async (res: SaveVersionResult | RpcFailure, finalized = false): Promise<boolean> => {
    const { imageId } = get();
    if (isFailure(res)) {
      if (res.error === 'VERSION_CONFLICT') set({ conflict: { serverVersion: res.current_version ?? 0 }, saveStatus: 'unsaved' });
      else {
        set({ saveStatus: 'unsaved' });
        useAppStore.getState().showToast('Análise não encontrada para este usuário.');
      }
      return false;
    }
    // O banco apaga o rascunho do servidor junto com a versão nova (R-28).
    set({ activeVersion: res.version_number, saveStatus: 'saved', dirty: false, draftPending: false, conflict: null, readOnly: finalized || get().readOnly });
    if (imageId) await clearDraft(userId(), imageId);
    await patchAnalysis(res.version_number, finalized);
    return true;
  };

  const networkAware = async (fn: () => Promise<boolean>): Promise<boolean> => {
    try {
      return await fn();
    } catch (e) {
      set({ saveStatus: 'unsaved' });
      // Sem rede: o rascunho já está no aparelho e o autosave tenta de novo quando a conexão voltar.
      if (!isNetworkError(e)) useAppStore.getState().showToast(e instanceof Error ? e.message : 'Erro ao salvar.');
      return false;
    }
  };

  return {
    imageId: null,
    analysisId: null,
    imageUrl: null,
    loading: false,
    loadError: null,
    marks: [],
    observation: '',
    activeVersion: 0,
    readOnly: false,
    undoStack: [],
    redoStack: [],
    saveStatus: 'saved',
    dirty: false,
    restoredDraft: false,
    draftPending: false,
    conflict: null,
    tool: 'point',
    activeLabel: 'reagente',
    labels: DEFAULT_LABELS,
    selectedMarkId: null,

    load: async (imageId) => {
      const app = useAppStore.getState();
      const analysis = app.analyses.find((a) => a.imageId === imageId && a.evaluatorId === app.currentUser?.id);
      const image = app.images.find((i) => i.id === imageId);
      const base = { imageId, undoStack: [], redoStack: [], saveStatus: 'saved' as SaveStatus, dirty: false, draftPending: false, selectedMarkId: null, conflict: null, restoredDraft: false, loadError: null };

      if (!real) {
        set({
          ...base,
          analysisId: analysis?.id ?? null,
          imageUrl: image?.imageUrl ?? null,
          marks: analysis ? analysis.marks : [],
          observation: analysis?.observation ?? '',
          activeVersion: analysis?.currentVersion ?? 0,
          readOnly: analysis?.status === 'finalizada',
          labels: labelsOfImage(app, imageId),
          activeLabel: firstActive(labelsOfImage(app, imageId), get().activeLabel),
          loading: false,
        });
      } else {
        if (!analysis) {
          set({ ...base, loading: false, loadError: 'Análise não encontrada.' });
          return;
        }
        set({ ...base, analysisId: analysis.id, loading: true, marks: [], imageUrl: null });
        try {
          const res = await repo.openAnalysis(analysis.id);
          if (!res.ok) {
            set({ loading: false, loadError: 'Análise não encontrada.' });
            return;
          }
          // A pré-anotação automática por cor (específica do Ki-67) saiu do fluxo: a análise
          // abre vazia e o avaliador usa o "pré-marcar por exemplo" quando quiser.
          const [url, history] = await Promise.all([
            getSignedImageUrl(res.image.image_version_id, 'preview').catch(() => null),
            repo.loadHistory(analysis.id).catch(() => analysis.history),
          ]);
          useAppStore.setState((s) => ({ analyses: s.analyses.map((a) => (a.id === analysis.id ? { ...a, history } : a)) }));
          set({
            imageUrl: url,
            marks: (res.latest_version?.marks as unknown as AnnotationMark[] | undefined) ?? [],
            observation: res.latest_version?.observation ?? '',
            activeVersion: res.analysis.current_version,
            readOnly: res.analysis.read_only,
            labels: projectLabels(res.labels),
            activeLabel: firstActive(projectLabels(res.labels), get().activeLabel),
            loading: false,
          });
        } catch (e) {
          set({ loading: false, loadError: isNetworkError(e) ? 'Sem conexão: abrir uma imagem exige rede (RNF-05).' : e instanceof Error ? e.message : 'Erro ao abrir a análise.' });
          return;
        }
      }

      // Rascunho ainda não salvo de propósito: vale o mais recente entre o do aparelho e o
      // do servidor (R-28), desde que feito sobre a versão que acabou de abrir.
      if (get().readOnly) return;
      const local = await readDraft(userId(), imageId);
      const server = real && get().analysisId ? await repo.getDraft(get().analysisId!).catch(() => null) : null;
      type Candidate = { marks: AnnotationMark[]; observation: string; base: number; at: string; fromServer: boolean };
      const candidates: Candidate[] = [];
      if (local) candidates.push({ marks: local.marks, observation: local.observation, base: local.baseVersion, at: local.updatedAt, fromServer: false });
      if (server?.ok && server.draft) {
        candidates.push({ marks: (server.marks ?? []) as AnnotationMark[], observation: server.observation ?? '',
                          base: server.base_version ?? -1, at: server.updated_at ?? '', fromServer: true });
      }
      const usable = candidates.filter((d) => d.base === get().activeVersion);
      const draft = usable.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      if (draft) {
        set({ marks: draft.marks, observation: draft.observation, dirty: true, saveStatus: 'unsaved', restoredDraft: true,
              draftPending: !draft.fromServer });
      }
    },

    setTool: (tool) => set({ tool, selectedMarkId: null }),
    setActiveLabel: (activeLabel) => set({ activeLabel }),
    selectMark: (selectedMarkId) => set({ selectedMarkId }),

    addMark: (mark) =>
      commit([...get().marks, { ...mark, id: newMarkId(), isAutoSuggested: false, origin: 'manual', createdAt: new Date().toISOString() }]),
    replaceMark: (mark) =>
      commit(get().marks.map((m) => (m.id === mark.id ? (m.isAutoSuggested || m.origin === 'pre_anotacao' ? { ...mark, isAutoSuggested: false, origin: 'pre_anotacao_editada' } : mark) : m))),
    setMarkLabel: (id, label) =>
      commit(get().marks.map((m) => (m.id !== id ? m : { ...m, label, ...(m.origin?.startsWith('pre_') ? { isAutoSuggested: false, origin: 'pre_anotacao_editada' as const } : {}) }))),
    acceptSuggestion: (id) => commit(get().marks.map((m) => (m.id === id ? { ...m, isAutoSuggested: false } : m))),
    removeMark: (id) => {
      commit(get().marks.filter((m) => m.id !== id));
      set({ selectedMarkId: null });
    },
    setObservation: (observation) => {
      if (get().readOnly) return;
      set({ observation: observation.slice(0, 2000), dirty: true, saveStatus: 'unsaved' });
      persistDraft();
    },
    addSuggestions: (suggestions) => {
      if (get().readOnly || !suggestions.length) return 0;
      const now = new Date().toISOString();
      const added = suggestions.map((m, k) => ({
        ...m,
        id: `sug_${Date.now().toString(36)}_${k}`,
        createdAt: now,
        isAutoSuggested: true,
        origin: 'pre_anotacao' as const,
      }));
      commit([...get().marks, ...added]);
      return added.length;
    },
    acceptAllSuggestions: () => {
      const pending = get().marks.filter((m) => m.isAutoSuggested).length;
      if (pending) commit(get().marks.map((m) => (m.isAutoSuggested ? { ...m, isAutoSuggested: false } : m)));
      return pending;
    },
    undo: () => {
      const { undoStack, redoStack, marks } = get();
      const previous = undoStack[undoStack.length - 1];
      if (!previous) return;
      set({ marks: previous, undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, marks], dirty: true, saveStatus: 'unsaved' });
      persistDraft();
    },
    redo: () => {
      const { undoStack, redoStack, marks } = get();
      const next = redoStack[redoStack.length - 1];
      if (!next) return;
      set({ marks: next, redoStack: redoStack.slice(0, -1), undoStack: [...undoStack, marks], dirty: true, saveStatus: 'unsaved' });
      persistDraft();
    },

    save: async () => {
      const { imageId, analysisId, marks, observation, readOnly, activeVersion, conflict } = get();
      if (!imageId || readOnly || conflict) return false;
      set({ saveStatus: 'saving' });
      if (real) {
        if (!analysisId) return false;
        return networkAware(async () => {
          const ok = await afterServerResult(await repo.saveVersion(analysisId, activeVersion, marks, observation));
          // Se mudou algo durante o salvamento, continua "não salvo" para o próximo autosave.
          if (ok && (get().marks !== marks || get().observation !== observation)) set({ dirty: true, saveStatus: 'unsaved' });
          return ok;
        });
      }
      const result = await useAppStore.getState().saveAnalysis(imageId, marks, observation);
      const changed = get().marks !== marks || get().observation !== observation;
      set(result.ok ? { activeVersion: result.version, saveStatus: changed ? 'unsaved' : 'saved', dirty: changed } : { saveStatus: 'unsaved' });
      if (!result.ok) useAppStore.getState().showToast(result.error);
      return result.ok;
    },
    syncDraft: async () => {
      const { analysisId, marks, observation, activeVersion, readOnly, conflict, draftPending } = get();
      if (!real || !analysisId || readOnly || conflict || !draftPending) return;
      set({ draftPending: false });
      try {
        const res = await repo.saveDraft(analysisId, activeVersion, marks, observation);
        // Mudou algo durante o envio: fica pendente para a próxima vez.
        if (!res.ok || get().marks !== marks || get().observation !== observation) set({ draftPending: !!res.ok || get().draftPending });
      } catch (e) {
        set({ draftPending: true });
        // Sem rede: o rascunho está no aparelho e vai ao servidor quando a conexão voltar.
        if (!isNetworkError(e)) console.warn('rascunho no servidor falhou', e);
      }
    },
    finalize: async () => {
      const { imageId, analysisId, marks, observation, activeVersion } = get();
      if (!imageId) return false;
      set({ saveStatus: 'saving' });
      if (real) {
        if (!analysisId) return false;
        return networkAware(async () => {
          const ok = await afterServerResult(await repo.finalizeVersion(analysisId, activeVersion, marks, observation), true);
          if (ok) await useAppStore.getState().refresh();
          return ok;
        });
      }
      const result = await useAppStore.getState().finalizeAnalysis(imageId, marks, observation);
      if (!result.ok) {
        set({ saveStatus: 'unsaved' });
        useAppStore.getState().showToast(result.error);
        return false;
      }
      set({ activeVersion: result.version, saveStatus: 'saved', dirty: false, readOnly: true });
      return true;
    },
    restore: async (versionNumber) => {
      const { imageId, analysisId, activeVersion } = get();
      if (!imageId) return false;
      if (real) {
        if (!analysisId) return false;
        return networkAware(async () => {
          const res = await repo.restoreVersion(analysisId, versionNumber, activeVersion);
          if (isFailure(res)) {
            useAppStore.getState().showToast(res.error === 'VERSION_CONFLICT' ? 'Outro aparelho salvou antes. Recarregue a análise.' : 'Versão não encontrada.');
            return false;
          }
          await clearDraft(userId(), imageId);
          await get().load(imageId);
          return true;
        });
      }
      const result = await useAppStore.getState().restoreVersion(imageId, versionNumber);
      if (!result.ok) {
        useAppStore.getState().showToast(result.error);
        return false;
      }
      set({ marks: result.marks, observation: result.observation, activeVersion: result.version, undoStack: [], redoStack: [], saveStatus: 'saved', dirty: false });
      return true;
    },
    resolveConflict: async (keep) => {
      const { conflict, imageId } = get();
      if (!conflict || !imageId) return;
      if (keep === 'mine') {
        // Salva as minhas marcações como nova versão por cima da versão do outro aparelho (nada é perdido: ela fica no histórico).
        set({ conflict: null, activeVersion: conflict.serverVersion });
        await get().save();
      } else {
        await clearDraft(userId(), imageId);
        const { analysisId } = get();
        if (real && analysisId) await repo.discardDraft(analysisId).catch(() => undefined);
        await get().load(imageId);
      }
    },
  };
});
