/**
 * verificacao.js — etapa 2 do acesso: código de 6 dígitos enviado por e-mail.
 */
(function () {
  "use strict";

  var form = document.getElementById("code-form");
  if (!form) return;
  var session = Segmenta.session;

  if (!session.pending()) { session.go("index.html"); return; }

  var input = form.elements.codigo;
  var error = document.getElementById("codigo-error");
  var info = document.getElementById("info");
  var submit = document.getElementById("submit");
  var resend = document.getElementById("resend");

  function setError(message) {
    input.classList.toggle("input--error", Boolean(message));
    error.hidden = !message;
    error.textContent = message || "";
  }
  function setInfo(message) { info.hidden = !message; info.textContent = message || ""; }

  input.addEventListener("input", function () { input.value = input.value.replace(/\D/g, "").slice(0, 6); });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    setError(""); setInfo("");
    if (!/^\d{6}$/.test(input.value)) { setError("Digite os 6 dígitos do código."); return; }
    submit.disabled = true;
    session.verify2FA(input.value).then(function (res) {
      if (res.ok) { session.go(res.home); return; }
      if (res.fatal) { session.logout(true).then(function () { session.go("index.html"); }); return; }
      setError(res.error);
      input.select();
      submit.disabled = false;
    });
  });

  var cooldown = null;
  resend.addEventListener("click", function () {
    setError(""); setInfo("");
    resend.disabled = true;
    session.resend2FA().then(function (res) {
      if (!res.ok) { setError(res.error); resend.disabled = false; return; }
      setInfo("Enviamos um novo código para o seu e-mail.");
      var left = 30;
      resend.textContent = "Reenviar código (" + left + "s)";
      clearInterval(cooldown);
      cooldown = setInterval(function () {
        left -= 1;
        if (left <= 0) { clearInterval(cooldown); resend.disabled = false; resend.textContent = "Reenviar código"; }
        else resend.textContent = "Reenviar código (" + left + "s)";
      }, 1000);
    });
  });

  document.getElementById("back").addEventListener("click", function (e) {
    e.preventDefault();
    session.logout(true).then(function () { session.go("index.html"); });
  });
})();
