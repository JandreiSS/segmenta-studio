// R-28: o "Salvar" pede uma versão manual; o rascunho usa as RPCs próprias, que não
// criam versão nem entram no log.
import { discardDraft, getDraft, saveDraft, saveVersion } from '../repo';

const mockRpc = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: (...a: unknown[]) => mockRpc(...a),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => mockRpc.mockReset().mockResolvedValue({ ok: true }));

it('salvar de propósito pede uma versão "manual", nunca "autosave"', async () => {
  await saveVersion('an1', 2, [], 'obs');
  expect(mockRpc).toHaveBeenCalledWith('save_analysis_version', expect.objectContaining({ p_kind: 'manual', p_base_version: 2 }));
});

it('o rascunho usa as RPCs de rascunho', async () => {
  await saveDraft('an1', 2, [{ x: 1 }], 'obs');
  expect(mockRpc).toHaveBeenCalledWith('save_analysis_draft', {
    p_analysis_id: 'an1', p_base_version: 2, p_marks: [{ x: 1 }], p_observation: 'obs', p_device: 'teste',
  });
  await getDraft('an1');
  expect(mockRpc).toHaveBeenCalledWith('get_analysis_draft', { p_analysis_id: 'an1' });
  await discardDraft('an1');
  expect(mockRpc).toHaveBeenCalledWith('discard_analysis_draft', { p_analysis_id: 'an1' });
});
