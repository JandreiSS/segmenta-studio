/**
 * config.example.js — copie para config.js e preencha.
 *
 * Use SOMENTE a chave pública (publishable / anon) do Supabase.
 * Nunca coloque service_role, chaves secretas ou credenciais do R2 aqui:
 * este arquivo é entregue ao navegador.
 */
window.SEGMENTA_CONFIG = {
  supabaseUrl: "https://SEU-PROJETO.supabase.co",
  supabaseKey: "sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx",
  // Minutos sem atividade até o logout automático (o back end define 30).
  idleMinutes: 30
};
