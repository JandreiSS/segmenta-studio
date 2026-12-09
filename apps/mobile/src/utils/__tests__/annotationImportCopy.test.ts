/// <reference types="node" />
// O servidor (drive-sync) lê as anotações com uma cópia deste leitor: as duas não podem divergir.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const semImport = (s: string) =>
  s
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !l.startsWith('import type { AnnotationMark }') && !l.startsWith('// CÓPIA de'))
    .join('\n');

it('a cópia do leitor em supabase/functions/_shared é igual à do app', () => {
  const app = readFileSync(join(__dirname, '../annotationImport.ts'), 'utf8');
  const servidor = readFileSync(join(__dirname, '../../../../../supabase/functions/_shared/annotationImport.ts'), 'utf8');
  expect(semImport(servidor)).toBe(semImport(app));
});
