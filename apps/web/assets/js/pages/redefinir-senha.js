/**
 * redefinir-senha.js — define a nova senha a partir do link enviado por e-mail.
 * O link traz o token na âncora da URL (#access_token=...&type=recovery).
 * Também é a tela em que um usuário recém-cadastrado cria a própria senha.
 */
(function () {
  "use strict";

  var form = document.getElementById("reset-form");
  if (!form) return;
  var session = Segmenta.session;

  var token = session.recoveryToken();
  var formError = document.getElementById("form-error");
  var submit = document.getElementById("submit");

  function setFieldError(id, message) {
    var input = document.getElementById(id);
    var error = document.getElementById(id + "-error");
    input.classList.toggle("input--error", Boolean(message));
    error.hidden = !message;
    error.textContent = message || "";
  }

  if (!token) {
    formError.hidden = false;
    formError.textContent = "Link inválido ou expirado. Peça um novo em “Esqueci a senha”.";
    submit.disabled = true;
    return;
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    formError.hidden = true;
    var senha = form.elements.senha.value;
    var confirma = form.elements.confirma.value;
    var ok = true;

    if (senha.length < 8) { setFieldError("senha", "Use no mínimo 8 caracteres."); ok = false; }
    else setFieldError("senha", "");
    if (confirma !== senha) { setFieldError("confirma", "As senhas não coincidem."); ok = false; }
    else setFieldError("confirma", "");
    if (!ok) return;

    submit.disabled = true;
    session.resetPassword(token, senha).then(function (res) {
      if (res.ok) { session.go("index.html?motivo=senha"); return; }
      formError.hidden = false;
      formError.textContent = res.error;
      submit.disabled = false;
    });
  });
})();
