// Senha provisória (RF-04): o app chama as funções do servidor, mostra a marca de troca
// pendente e confere as mesmas regras de senha antes de enviar.
import { passwordProblem } from '@/utils/password';

import { toUser } from '../mappers';
import { changeMyPassword, createUserAccount, resetUserPassword } from '../repo';

const mockInvoke = jest.fn();
jest.mock('@/services/supabase', () => ({
  supabase: { from: jest.fn() },
  rpc: jest.fn(),
  invokeFunction: (...a: unknown[]) => mockInvoke(...a),
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/services/cloudflare', () => ({ getSignedImageUrls: jest.fn() }));
jest.mock('@/services/device', () => ({ deviceLabel: () => 'teste' }));

beforeEach(() => mockInvoke.mockReset().mockResolvedValue({ ok: true, temp_password: 'Abc23defGh45' }));

it('cadastrar escolhe o modo: senha provisória ou convite por e-mail', async () => {
  const dados = { name: 'Nova', email: 'nova@x', roles: ['avaliador'] };
  expect(await createUserAccount(dados, 'senha')).toEqual({ ok: true, temp_password: 'Abc23defGh45' });
  expect(mockInvoke).toHaveBeenCalledWith('admin-create-user', { ...dados, modo: 'senha' });
  await createUserAccount(dados, 'convite');
  expect(mockInvoke).toHaveBeenLastCalledWith('admin-create-user', { ...dados, modo: 'convite' });
});

it('nova senha provisória e troca no primeiro login usam as funções próprias', async () => {
  await resetUserPassword('u9');
  expect(mockInvoke).toHaveBeenCalledWith('admin-reset-password', { user_id: 'u9' });
  await changeMyPassword('Provisoria23', 'minha-senha-2026');
  expect(mockInvoke).toHaveBeenCalledWith('auth-change-password', { current_password: 'Provisoria23', new_password: 'minha-senha-2026' });
});

it('o perfil traz a marca de troca pendente', () => {
  const p = { id: 'u', name: 'N', email: 'e', roles: ['avaliador'], is_active: true, created_at: '', must_change_password: true };
  expect(toUser(p as never).mustChangePassword).toBe(true);
});

it('as regras da senha nova são as mesmas do servidor', () => {
  expect(passwordProblem('curta1')).toBe('A senha precisa ter ao menos 10 caracteres.');
  expect(passwordProblem('sóletrasaqui')).toBe('A senha precisa ter letras e números.');
  expect(passwordProblem('boa-senha-2026')).toBeNull();
});
