import { isSupabaseConfigured } from '@/config/env';

/**
 * 'supabase':   dados reais, quando apps/mobile/.env tem a URL e a chave publicável.
 * 'sem-config': sem Supabase, o app mostra o erro de configuração (src/app/_layout.tsx)
 *               e o build de produção falha (scripts/checar-ambiente.mjs).
 */
export type DataMode = 'supabase' | 'sem-config';

export function resolveDataMode(supabaseConfigured: boolean): DataMode {
  return supabaseConfigured ? 'supabase' : 'sem-config';
}

export const DATA_MODE: DataMode = resolveDataMode(isSupabaseConfigured);
