// R-21 (parte 1): o usuário baixa os próprios dados. Modo real: a RPC do banco. Modo
// demonstração: montado da memória, também só com os dados da própria pessoa.
import { demoMyData, exportMyData, myDataFileName } from '../repo';

const mockRpc = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: (...a: unknown[]) => mockRpc(...a),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

it('chama a RPC que exporta só os dados de quem está logado', async () => {
  mockRpc.mockResolvedValue({ perfil: { email: 'a@b.c' } });
  expect(await exportMyData()).toEqual({ perfil: { email: 'a@b.c' } });
  expect(mockRpc).toHaveBeenCalledWith('export_my_data', { p_device: 'teste' });
});

it('o arquivo leva a data no nome', () => {
  expect(myDataFileName(new Date('2026-12-01T15:00:00Z'))).toBe('meus-dados-2026-12-01.json');
});

it('na demonstração, só entram as análises e os registros da própria pessoa', () => {
  const user = { id: 'u1', name: 'Ana', email: 'ana@x', roles: ['Avaliador' as const], isActive: true, createdAt: '' };
  const dados = demoMyData({
    user,
    analyses: [{ id: 'a1', evaluatorId: 'u1' }, { id: 'a2', evaluatorId: 'u2' }] as never,
    auditLogs: [{ id: 'l1', userId: 'u1', action: 'LOGIN_OK' }, { id: 'l2', userId: 'u2', action: 'LOGIN_OK' }] as never,
  });
  expect(dados.perfil.email).toBe('ana@x');
  expect(dados.analises.map((a) => a.id)).toEqual(['a1']);
  expect(dados.atividades.feitas_por_mim.map((l) => l.id)).toEqual(['l1']);
});
