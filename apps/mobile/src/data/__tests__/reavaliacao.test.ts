// R-30: o avaliador pede a reavaliação, o gestor decide, e o gestor compara a finalizada
// de antes com a de depois (usando o R-29).
import type { AnalysisVersion } from '@/types';

import { toVersion } from '../mappers';
import { decideReevaluation, lastTwoFinalizations, requestReevaluation } from '../repo';

const mockRpc = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: (...a: unknown[]) => mockRpc(...a),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => mockRpc.mockReset().mockResolvedValue({ ok: true }));

it('pedir e decidir usam as RPCs com motivo e justificativa', async () => {
  await requestReevaluation('an1', 'Errei a classe de dois núcleos');
  expect(mockRpc).toHaveBeenCalledWith('request_reevaluation', { p_analysis_id: 'an1', p_reason: 'Errei a classe de dois núcleos', p_device: 'teste' });
  await decideReevaluation('req1', false, 'A contagem está correta');
  expect(mockRpc).toHaveBeenCalledWith('decide_reevaluation', { p_request_id: 'req1', p_approve: false, p_note: 'A contagem está correta', p_device: 'teste' });
});

it('o histórico traz o tipo de cada versão', () => {
  const v = toVersion({ version_number: 3, kind: 'reabertura', created_at: '', device: 'x', marks: [], observation: '', class_counts: {} } as never);
  expect(v.kind).toBe('reabertura');
});

it('as duas últimas finalizações: a de antes e a de depois da reavaliação', () => {
  const versao = (versionNumber: number, kind: AnalysisVersion['kind']) =>
    ({ versionNumber, kind, createdAt: '', savedBy: '', classCounts: {}, marks: [], observation: '' }) as AnalysisVersion;
  const historico = [versao(5, 'finalizacao'), versao(4, 'manual'), versao(3, 'reabertura'), versao(2, 'finalizacao'), versao(1, 'manual')];
  expect(lastTwoFinalizations(historico)?.map((v) => v.versionNumber)).toEqual([2, 5]);
  expect(lastTwoFinalizations(historico.slice(1))).toBeNull();
});
