/**
 * login.js — etapa 1 do acesso: e-mail e senha.
 * A senha é conferida pela Edge Function auth-login, que também envia o código 2FA.
 */
(function () {
  "use strict";

  var form = document.getElementById("login-form");
  if (!form) return;
  var api = Segmenta.api;
  var session = Segmenta.session;

  var notice = document.getElementById("login-notice");
  var formError = document.getElementById("form-error");
  var submit = document.getElementById("submit");

  // Aviso vindo do logout automático ou de sessão encerrada
  var reason = new URLSearchParams(location.search).get("motivo");
  var NOTICES = {
    inatividade: "Sua sessão foi encerrada por inatividade. Entre novamente.",
    sessao: "Sua sessão expirou. Entre novamente.",
    senha: "Senha alterada. Entre com a nova senha."
  };
  if (reason && NOTICES[reason]) { notice.textContent = NOTICES[reason]; notice.hidden = false; }

  function setError(input, message) {
    var error = document.getElementById(input.id + "-error");
    input.classList.toggle("input--error", Boolean(message));
    input.setAttribute("aria-invalid", message ? "true" : "false");
    if (!error) return;
    error.hidden = !message;
    error.textContent = message || "";
  }

  function showFormError(message) {
    formError.hidden = !message;
    formError.textContent = message || "";
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    showFormError("");

    var email = form.elements.email;
    var senha = form.elements.senha;
    var valid = true;

    if (!email.value.trim() || !email.validity.valid) {
      setError(email, "Informe um e-mail institucional válido.");
      valid = false;
    } else { setError(email, ""); }

    if (!senha.value) {
      setError(senha, "Informe sua senha.");
      valid = false;
    } else { setError(senha, ""); }

    if (!valid) return;
    if (!api.configured()) {
      showFormError("O front end ainda não foi configurado. Preencha assets/js/config.js.");
      return;
    }

    submit.disabled = true;
    submit.textContent = "Entrando…";
    session.login(email.value.trim(), senha.value).then(function (res) {
      if (res.ok && res.twoFactorRequired) { session.go("verificacao.html"); return; }
      if (res.ok) { session.go(res.home); return; }
      showFormError(res.error);
      senha.value = "";
      submit.disabled = false;
      submit.textContent = "Continuar";
    });
  });
})();
