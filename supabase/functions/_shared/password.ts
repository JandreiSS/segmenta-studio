// Senha provisória (RF-04): gerada pelo servidor e mostrada uma única vez ao admin.
// Sem caracteres confundíveis (l, I, 1, O, 0) para ditar ou copiar sem erro.

const LOWER = 'abcdefghijkmnopqrstuvwxyz'; // sem l
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // sem I e O
const DIGITS = '23456789'; // sem 0 e 1
const ALL = LOWER + UPPER + DIGITS;

function pick(alphabet: string, random: number): string {
  return alphabet[random % alphabet.length];
}

/** 12 caracteres aleatórios (crypto), com ao menos uma minúscula, uma maiúscula e um número. */
export function generateTempPassword(length = 12): string {
  const bytes = crypto.getRandomValues(new Uint32Array(length));
  const chars = [pick(LOWER, bytes[0]), pick(UPPER, bytes[1]), pick(DIGITS, bytes[2])];
  for (let i = 3; i < length; i++) chars.push(pick(ALL, bytes[i]));
  // Embaralha (Fisher-Yates) para as três obrigatórias não ficarem sempre no começo.
  const order = crypto.getRandomValues(new Uint32Array(length));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = order[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** Regras mínimas da senha escolhida pela pessoa; null = aceita. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'A senha precisa ter ao menos 10 caracteres.';
  if (password.length > 128) return 'A senha pode ter no máximo 128 caracteres.';
  if (!/\p{L}/u.test(password) || !/[0-9]/.test(password)) return 'A senha precisa ter letras e números.';
  return null;
}
