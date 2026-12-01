// POST /functions/v1/auth-change-password  { current_password, new_password }
// A regra está em handler.ts, que os testes importam sem subir um servidor.
import { handler } from './handler.ts';

Deno.serve(handler);
