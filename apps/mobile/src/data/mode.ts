import { env, isSupabaseConfigured } from '@/config/env';

/**
 * 'supabase':   dados reais, quando apps/mobile/.env tem a URL e a chave publicável.
 * 'demo':       dados de demonstração em memória (src/data/mockData.ts). R-13: só com
 *               EXPO_PUBLIC_DEMO=true, escrito assim. Nunca liga sozinho.
 * 'sem-config': nem Supabase nem demonstração: o app mostra o erro de configuração
 *               (src/app/_layout.tsx) e o build de produção falha (scripts/checar-ambiente.mjs).
 */
export type DataMode = 'supabase' | 'demo' | 'sem-config';

export function resolveDataMode(supabaseConfigured: boolean, demoFlag: string | undefined): DataMode {
  if (demoFlag === 'true') return 'demo';
  return supabaseConfigured ? 'supabase' : 'sem-config';
}

export const DATA_MODE: DataMode = resolveDataMode(isSupabaseConfigured, env.demo);
export const isDemo = DATA_MODE === 'demo';
