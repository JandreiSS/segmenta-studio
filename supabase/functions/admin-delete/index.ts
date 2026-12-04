// POST /functions/v1/admin-delete  { kind, image_id | user_id }
// A regra está em handler.ts, que os testes importam sem subir um servidor.
import { handler } from './handler.ts';

Deno.serve(handler);
