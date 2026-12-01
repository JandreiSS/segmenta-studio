-- RF-02 revisado (30/11/2026): a pedido do professor, o login deixa de exigir o código
-- enviado por e-mail. Só a opção muda; o mecanismo inteiro continua no banco e testado
-- (50-sem-2fa religa e confere). Com a opção desligada:
--   - private.two_factor_ok() vale true, então o RLS de cada papel funciona logo após a senha;
--   - a Edge Function auth-login não emite nem envia código e devolve two_factor_required = false;
--   - o app registra o login por register_login (LOGIN_OK no log) e vai direto para a tela inicial.
-- Para religar: update private.app_settings set require_two_factor = true;

update private.app_settings set require_two_factor = false;
alter table private.app_settings alter column require_two_factor set default false;
