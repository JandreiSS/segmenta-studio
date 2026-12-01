// R-27: equipe do projeto. O app chama as RPCs do banco (que conferem se quem pede é o
// gestor do projeto) e a atribuição só oferece avaliadores da equipe.
import { addProjectMember, removeProjectMember, teamOf } from '../repo';

const mockRpc = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: (...a: unknown[]) => mockRpc(...a),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => mockRpc.mockReset().mockResolvedValue({ ok: true }));

it('incluir e retirar usam as RPCs com o papel no formato do banco', async () => {
  await addProjectMember('p1', 'u4', 'Avaliador');
  expect(mockRpc).toHaveBeenCalledWith('add_project_member', { p_project_id: 'p1', p_profile_id: 'u4', p_role: 'avaliador', p_device: 'teste' });
  await removeProjectMember('p1', 'u7', 'Validador');
  expect(mockRpc).toHaveBeenCalledWith('remove_project_member', { p_project_id: 'p1', p_profile_id: 'u7', p_role: 'validador', p_device: 'teste' });
});

it('teamOf devolve só quem está na equipe agora, no projeto e no papel pedidos', () => {
  const membros = [
    { projectId: 'p1', profileId: 'u4', role: 'Avaliador' as const, addedAt: '', removedAt: null },
    { projectId: 'p1', profileId: 'u5', role: 'Avaliador' as const, addedAt: '', removedAt: '2026-11-30' },
    { projectId: 'p2', profileId: 'u6', role: 'Avaliador' as const, addedAt: '', removedAt: null },
    { projectId: 'p1', profileId: 'u7', role: 'Validador' as const, addedAt: '', removedAt: null },
  ];
  expect(teamOf(membros, 'p1', 'Avaliador')).toEqual(['u4']);
  expect(teamOf(membros, 'p1', 'Validador')).toEqual(['u7']);
  expect(teamOf(membros, null, 'Avaliador')).toEqual([]);
});
