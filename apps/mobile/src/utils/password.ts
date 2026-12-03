// Regras da senha escolhida pela pessoa (RF-04). As mesmas do servidor
// (supabase/functions/_shared/password.ts): o servidor confere de novo.
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'A senha precisa ter ao menos 10 caracteres.';
  if (password.length > 128) return 'A senha pode ter no máximo 128 caracteres.';
  if (!/\p{L}/u.test(password) || !/[0-9]/.test(password)) return 'A senha precisa ter letras e números.';
  return null;
}

