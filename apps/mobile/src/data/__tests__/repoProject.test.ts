// R-25: o admin edita o projeto e troca o gestor. Quem confere as regras é o banco
// (só admin, gestor ativo com o papel, RN-07); o app envia a mudança e mostra a recusa.
import { updateProject } from '../repo';

const mockSelect = jest.fn();
const mockEq = jest.fn(() => ({ select: mockSelect }));
const mockUpdate = jest.fn(() => ({ eq: mockEq }));
const mockFrom = jest.fn(() => ({ update: mockUpdate }));

jest.mock('@/services/supabase', () => ({
  supabase: { from: (...a: unknown[]) => (mockFrom as jest.Mock)(...a) },
  rpc: jest.fn(),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => {
  jest.clearAllMocks();
  mockSelect.mockResolvedValue({ data: [{ id: 'p1' }], error: null });
});

it('envia só os campos editáveis, com os nomes do banco', async () => {
  await updateProject('p1', { name: ' Estudo ', description: ' Piloto ', status: 'concluido', managerId: 'g2' });
  expect(mockFrom).toHaveBeenCalledWith('projects');
  expect(mockUpdate).toHaveBeenCalledWith({ name: 'Estudo', description: 'Piloto', status: 'concluido', manager_id: 'g2' });
  expect(mockEq).toHaveBeenCalledWith('id', 'p1');
});

it('a recusa do banco (RN-07) chega ao app com a mensagem do banco', async () => {
  mockSelect.mockResolvedValue({
    data: null,
    error: { code: '23514', message: 'RN-07: este usuário já é avaliador no projeto e não pode ser o gestor dele.' },
  });
  await expect(updateProject('p1', { managerId: 'g8' })).rejects.toThrow('RN-07');
});

it('nenhuma linha alterada (sem permissão pelo RLS) vira erro, não sucesso silencioso', async () => {
  mockSelect.mockResolvedValue({ data: [], error: null });
  await expect(updateProject('p1', { name: 'Outro' })).rejects.toThrow('Só o administrador');
});
