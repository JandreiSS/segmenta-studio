// R-21 (parte 1): o usuário baixa os próprios dados pela RPC do banco.
import { exportMyData, myDataFileName } from '../repo';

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
