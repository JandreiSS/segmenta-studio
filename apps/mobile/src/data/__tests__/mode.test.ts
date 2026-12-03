/// <reference types="node" />
// R-13 (S3): sem o .env, o app mostra erro de configuração e o build de produção falha.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { resolveDataMode } from '../mode';

describe('resolveDataMode', () => {
  it('sem .env: erro de configuração', () => {
    expect(resolveDataMode(false)).toBe('sem-config');
  });

  it('com o Supabase configurado: dados reais', () => {
    expect(resolveDataMode(true)).toBe('supabase');
  });
});

describe('checagem antes do build de produção', () => {
  const script = join(__dirname, '../../../scripts/checar-ambiente.mjs');
  const rodar = (extra: Record<string, string>) => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', EXPO_NO_DOTENV: '1', ...extra };
    return spawnSync(process.execPath, [script], { env: env as unknown as NodeJS.ProcessEnv, encoding: 'utf8' });
  };

  it('sem configuração: o build falha com a explicação', () => {
    const r = rodar({});
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('EXPO_PUBLIC_SUPABASE_URL');
  });

  it('com o Supabase configurado: o build segue', () => {
    expect(rodar({
      EXPO_PUBLIC_SUPABASE_URL: 'https://exemplo.supabase.co',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + 'x'.repeat(24),
    }).status).toBe(0);
  });
});
