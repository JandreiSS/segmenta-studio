// R-27 (parte 3): a comparação mostra quem saiu da equipe e se a análise conta; o gestor
// decide pela RPC, com justificativa.
import { removedMemberAnalyses, setAnalysisInclusion } from '@/data/repo';

import { adoptable, blindFromServer } from '../comparison';

const mockRpc = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: (...a: unknown[]) => mockRpc(...a),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

const analise = (codigo: string, extra: object) => ({
  blind_code: codigo, version_number: 1, finalized_at: '', marks: [], observation: '',
  reagents: 1, non_reagents: 1, ki67_index: 50, content_sha256: 'x', ...extra,
});

beforeEach(() => mockRpc.mockReset().mockResolvedValue({ ok: true }));

it('a comparação traz a marcação de quem saiu e se a análise conta', () => {
  const blind = blindFromServer({
    analyses: [analise('A', { evaluator_removed: true, counts: false }), analise('B', { evaluator_removed: false, counts: true })],
  } as never);
  expect(blind.map((b) => [b.code, b.removed, b.counts])).toEqual([['A', true, false], ['B', false, true]]);
});

it('sem os campos novos (servidor antigo), a análise conta e não aparece como removida', () => {
  const [a] = blindFromServer({ analyses: [analise('A', {})] } as never);
  expect([a.removed, a.counts]).toEqual([false, true]);
});

it('o validador só pode adotar análises que contam', () => {
  const blind = blindFromServer({
    analyses: [analise('A', { evaluator_removed: true, counts: false }), analise('B', {})],
  } as never);
  expect(adoptable(blind).map((b) => b.code)).toEqual(['B']);
});

it('a decisão do gestor vai para a RPC com a justificativa', async () => {
  await setAnalysisInclusion('an1', false, 'Saiu do estudo antes do fim');
  expect(mockRpc).toHaveBeenCalledWith('set_analysis_inclusion', {
    p_analysis_id: 'an1', p_include: false, p_justification: 'Saiu do estudo antes do fim', p_device: 'teste',
  });
  mockRpc.mockResolvedValue([]);
  await removedMemberAnalyses('p1');
  expect(mockRpc).toHaveBeenCalledWith('removed_member_analyses', { p_project_id: 'p1' });
});
