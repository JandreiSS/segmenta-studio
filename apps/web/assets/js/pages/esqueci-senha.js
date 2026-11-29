/**
 * esqueci-senha.js — pede o link de redefinição de senha.
 * A resposta é a mesma com ou sem conta, para não revelar quais e-mails existem.
 */
(function () {
  "use strict";

  var form = document.getElementById("reset-request-form");
  if (!form) return;

  var email = form.elements.email;
  var emailError = document.getElementById("email-error");
  var formError = document.getElementById("form-error");
  var info = document.getElementById("info");
  var submit = document.getElementById("submit");

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    formError.hidden = true; info.hidden = true;

    if (!email.value.trim() || !email.validity.valid) {
      emailError.hidden = false;
      emailError.textContent = "Informe um e-mail institucional válido.";
      email.classList.add("input--error");
      return;
    }
    emailError.hidden = true;
    email.classList.remove("input--error");

    if (!Segmenta.api.configured()) {
      formError.hidden = false;
      formError.textContent = "O front end ainda não foi configurado. Preencha assets/js/config.js.";
      return;
    }

    submit.disabled = true;
    Segmenta.session.requestReset(email.value).then(function (res) {
      if (!res.ok) {
        formError.hidden = false; formError.textContent = res.error;
        submit.disabled = false;
        return;
      }
      info.hidden = false;
      info.textContent = "Se houver uma conta com esse e-mail, enviamos um link de redefinição válido por 30 minutos.";
      submit.disabled = false;
    });
  });
})();
