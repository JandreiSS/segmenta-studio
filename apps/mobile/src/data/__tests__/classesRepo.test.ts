// R-24 (parte 4): criar e editar classes pelo app, e o registro de atividades destacando
// as mudanças de classe com o antes e o depois.
import { toAuditLog } from '../mappers';
import { createLabel, updateLabel } from '../repo';
import { keyFromName } from '@/utils/classes';

const mockInsert = jest.fn();
const mockUpdate = jest.fn();
const mockFrom = jest.fn();
const chain = (result: unknown) => {
  const q: Record<string, jest.Mock> = {};
  q.eq = jest.fn(() => q);
  q.select = jest.fn(async () => result);
  return q;
};

jest.mock('@/services/supabase', () => ({
  supabase: { from: (...a: unknown[]) => mockFrom(...a) },
  rpc: jest.fn(),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => {
  jest.clearAllMocks();
  mockFrom.mockImplementation(() => ({ insert: mockInsert, update: mockUpdate }));
  mockInsert.mockResolvedValue({ error: null });
});

it('a chave nasce do nome: minúsculas, sem acento, única no projeto', () => {
  expect(keyFromName('Mitose atípica', [])).toBe('mitose_atipica');
  expect(keyFromName('Mitose', ['mitose'])).toBe('mitose_2');
  expect(keyFromName('2ª camada', [])).toBe('c_2_camada');
});

it('criar envia a classe com a chave gerada e a próxima posição', async () => {
  await createLabel('p1', { name: 'Mitose', color: '#22aa55', symbol: 'triangulo' }, [
    { key: 'reagente', sortOrder: 1 }, { key: 'nao_reagente', sortOrder: 2 },
  ]);
  expect(mockFrom).toHaveBeenCalledWith('labels');
  expect(mockInsert).toHaveBeenCalledWith({ project_id: 'p1', key: 'mitose', name: 'Mitose', color: '#22aa55', symbol: 'triangulo', sort_order: 3 });
});

it('editar muda só os campos pedidos e falha se o RLS não deixou mudar nada', async () => {
  const ok = chain({ data: [{ key: 'reagente' }], error: null });
  mockUpdate.mockReturnValue(ok);
  await updateLabel('p1', 'reagente', { name: 'Positivo', isActive: false });
  expect(mockUpdate).toHaveBeenCalledWith({ name: 'Positivo', is_active: false });
  expect(ok.eq).toHaveBeenCalledWith('project_id', 'p1');
  expect(ok.eq).toHaveBeenCalledWith('key', 'reagente');

  mockUpdate.mockReturnValue(chain({ data: [], error: null }));
  await expect(updateLabel('p1', 'reagente', { name: 'X' })).rejects.toThrow('Só o administrador e o gestor');
});

it('o registro de atividades destaca a mudança de classe, com antes e depois e o projeto', () => {
  const log = toAuditLog({
    id: 9, occurred_at: '2026-12-01T10:00:00Z', user_id: 'u', user_name: 'Gestor', action: 'CLASSE_ALTERADA',
    category: 'batch', entity: 'label', entity_id: 'l1', project_id: 'p1', batch_id: null, image_id: null,
    details: { classe: 'reagente', destaque: true,
               antes: { name: 'Reagente (DAB)', color: '#8e4d2d', symbol: 'circulo' },
               depois: { name: 'Positivo', color: '#aa0000', symbol: 'circulo' } },
    ip_address: null, device: null, prev_hash: '', hash: 'h',
  } as never);
  expect(log).toMatchObject({ highlight: true, projectId: 'p1' });
  expect(log.details).toBe('Classe reagente · Nome: Reagente (DAB) → Positivo · Cor: #8e4d2d → #aa0000');
});
