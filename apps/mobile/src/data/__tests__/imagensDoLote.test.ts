// Imagens do lote: o gestor edita os dados e retira imagens (as RPCs do banco conferem
// as regras), e o app mostra quais foram retiradas e por quê.
import { toImage } from '../mappers';
import { updateImageMetadata, withdrawImage } from '../repo';

const mockRpc = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: (...a: unknown[]) => mockRpc(...a),
  invokeFunction: jest.fn(),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => mockRpc.mockReset().mockResolvedValue({ ok: true }));

it('editar e retirar chamam as RPCs com os campos certos', async () => {
  await updateImageMetadata('img1', ' Mama ', '');
  expect(mockRpc).toHaveBeenCalledWith('update_image_metadata', { p_image_id: 'img1', p_organ: 'Mama', p_optical_magnification: null, p_device: 'teste' });
  await withdrawImage('img1', 'Imagem fora de foco');
  expect(mockRpc).toHaveBeenCalledWith('withdraw_image', { p_image_id: 'img1', p_reason: 'Imagem fora de foco', p_device: 'teste' });
});

it('a imagem retirada traz a data e o motivo', () => {
  const img = toImage({
    id: 'img1', code: 'LT01-0001', batch_id: 'b1', status: 'aguardando_analises', organ: null, optical_magnification: null,
    created_at: '', withdrawn_at: '2026-12-01T10:00:00Z', withdraw_reason: 'Fora de foco',
  } as never, { evaluatorIds: [], anyStarted: false });
  expect([img.withdrawnAt, img.withdrawReason]).toEqual(['2026-12-01T10:00:00Z', 'Fora de foco']);
});
