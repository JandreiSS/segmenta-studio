// R-28: o salvamento automático guarda só o rascunho (no aparelho e no servidor).
// Versão oficial, que entra no histórico e no log, só no "Salvar" de propósito.
import { useEditorStore } from '../editorStore';

const mockRepo = {
  openAnalysis: jest.fn(),
  loadHistory: jest.fn(),
  loadPreAnnotation: jest.fn(),
  saveVersion: jest.fn(),
  finalizeVersion: jest.fn(),
  restoreVersion: jest.fn(),
  saveDraft: jest.fn(),
  getDraft: jest.fn(),
  discardDraft: jest.fn(),
};
const mockLocal = new Map<string, unknown>();
const mockApp = {
  currentUser: { id: 'u1' },
  analyses: [{ id: 'an1', imageId: 'img1', evaluatorId: 'u1', history: [] }],
  images: [],
  showToast: jest.fn(),
  refresh: jest.fn(),
};

jest.mock('@/data/mode', () => ({ DATA_MODE: 'supabase', isDemo: false }));
// Acesso tardio: o editorStore é importado antes de mockRepo existir.
jest.mock('@/data/repo', () =>
  Object.fromEntries(
    ['openAnalysis', 'loadHistory', 'loadPreAnnotation', 'saveVersion', 'finalizeVersion', 'restoreVersion', 'saveDraft', 'getDraft', 'discardDraft']
      .map((nome) => [nome, (...args: unknown[]) => (mockRepo as Record<string, jest.Mock>)[nome](...args)]),
  ),
);
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrl: jest.fn(async () => 'https://img') }));
jest.mock('@/services/supabase', () => ({ isNetworkError: (e: unknown) => e instanceof TypeError }));
jest.mock('@/state/appStore', () => ({
  useAppStore: { getState: () => mockApp, setState: jest.fn() },
}));
jest.mock('@/storage/drafts', () => ({
  readDraft: jest.fn(async (u: string, i: string) => mockLocal.get(`${u}.${i}`) ?? null),
  writeDraft: jest.fn(async (u: string, i: string, d: object) => { mockLocal.set(`${u}.${i}`, { ...d, updatedAt: new Date().toISOString() }); }),
  clearDraft: jest.fn(async (u: string, i: string) => { mockLocal.delete(`${u}.${i}`); }),
}));

const MARCA = { x: 10, y: 20, type: 'point' as const, label: 'reagente' as const };
const versao = (n: number, marks: unknown[] = []) => ({
  ok: true,
  analysis: { id: 'an1', current_version: n, read_only: false },
  image: { image_version_id: 'iv1' },
  latest_version: n ? { marks, observation: 'salva' } : null,
  pre_annotation: n ? null : [],
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockLocal.clear();
  mockRepo.openAnalysis.mockResolvedValue(versao(2, [{ id: 'v', ...MARCA }]));
  mockRepo.loadHistory.mockResolvedValue([]);
  mockRepo.loadPreAnnotation.mockResolvedValue([]);
  mockRepo.getDraft.mockResolvedValue({ ok: true, draft: null });
  mockRepo.saveDraft.mockResolvedValue({ ok: true, saved_at: '2026-11-30T12:00:00Z' });
  mockRepo.saveVersion.mockResolvedValue({ ok: true, version_number: 3 });
  mockRepo.discardDraft.mockResolvedValue({ ok: true });
  await useEditorStore.getState().load('img1');
});

it('o rascunho vai para o servidor sem criar versão', async () => {
  useEditorStore.getState().addMark(MARCA);
  await useEditorStore.getState().syncDraft();

  expect(mockRepo.saveDraft).toHaveBeenCalledWith('an1', 2, expect.arrayContaining([expect.objectContaining({ x: 10, y: 20 })]), 'salva');
  expect(mockRepo.saveVersion).not.toHaveBeenCalled();
  expect(useEditorStore.getState().activeVersion).toBe(2);
  expect(useEditorStore.getState().saveStatus).toBe('unsaved'); // continua faltando o "Salvar"
});

it('sem mudança desde o último envio, não manda o rascunho de novo', async () => {
  useEditorStore.getState().addMark(MARCA);
  await useEditorStore.getState().syncDraft();
  await useEditorStore.getState().syncDraft();
  expect(mockRepo.saveDraft).toHaveBeenCalledTimes(1);
});

it('sem rede, o rascunho fica pendente para a próxima tentativa', async () => {
  mockRepo.saveDraft.mockRejectedValueOnce(new TypeError('Network request failed'));
  useEditorStore.getState().addMark(MARCA);
  await useEditorStore.getState().syncDraft();
  expect(useEditorStore.getState().draftPending).toBe(true);
  await useEditorStore.getState().syncDraft();
  expect(mockRepo.saveDraft).toHaveBeenCalledTimes(2);
  expect(useEditorStore.getState().draftPending).toBe(false);
});

it('"Salvar" cria a versão oficial e limpa o rascunho do aparelho', async () => {
  useEditorStore.getState().addMark(MARCA);
  await new Promise((r) => setTimeout(r, 450)); // o rascunho local é gravado 0,4 s depois da mudança
  expect(mockLocal.size).toBe(1);

  expect(await useEditorStore.getState().save()).toBe(true);
  expect(mockRepo.saveVersion).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState()).toMatchObject({ activeVersion: 3, saveStatus: 'saved', draftPending: false });
  expect(mockLocal.size).toBe(0);
});

it('ao abrir, recupera o rascunho do servidor (outro aparelho) quando ele é o mais recente', async () => {
  mockRepo.getDraft.mockResolvedValue({
    ok: true, draft: true, base_version: 2, observation: 'do servidor', updated_at: new Date().toISOString(),
    marks: [{ id: 's1', ...MARCA }, { id: 's2', ...MARCA, x: 30 }],
  });
  await useEditorStore.getState().load('img1');
  expect(useEditorStore.getState()).toMatchObject({ observation: 'do servidor', restoredDraft: true, saveStatus: 'unsaved' });
  expect(useEditorStore.getState().marks).toHaveLength(2);
});

it('o rascunho do aparelho vence quando é mais novo que o do servidor', async () => {
  mockLocal.set('u1.img1', { baseVersion: 2, marks: [{ id: 'l1', ...MARCA }], observation: 'do aparelho', updatedAt: new Date().toISOString() });
  mockRepo.getDraft.mockResolvedValue({
    ok: true, draft: true, base_version: 2, observation: 'antigo', updated_at: '2026-01-01T00:00:00Z', marks: [],
  });
  await useEditorStore.getState().load('img1');
  expect(useEditorStore.getState().observation).toBe('do aparelho');
});

it('rascunho feito sobre uma versão antiga é ignorado', async () => {
  mockRepo.getDraft.mockResolvedValue({
    ok: true, draft: true, base_version: 1, observation: 'velho', updated_at: new Date().toISOString(), marks: [],
  });
  await useEditorStore.getState().load('img1');
  expect(useEditorStore.getState()).toMatchObject({ observation: 'salva', restoredDraft: false });
});
