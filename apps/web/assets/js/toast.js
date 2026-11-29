/**
 * toast.js — avisos temporários no topo da tela.
 *
 * API: Toast.show({ title: "Usuário cadastrado", message: "Convite enviado…", duration: 5000 })
 */
(function () {
  "use strict";

  var ICON_CHECK =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="10"/><path d="m8 12.5 2.8 2.8L16 9.5"/></svg>';

  var ICON_CLOSE =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" ' +
    'stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

  var region = null;

  function getRegion() {
    if (region && document.body.contains(region)) return region;
    region = document.createElement("div");
    region.className = "toast-region";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.appendChild(region);
    return region;
  }

  function dismiss(toast) {
    if (toast && toast.parentNode) toast.parentNode.removeChild(toast);
  }

  function show(options) {
    var opts = options || {};
    var toast = document.createElement("div");
    toast.className = "toast";

    var icon = document.createElement("span");
    icon.className = "toast__icon";
    icon.innerHTML = ICON_CHECK;

    var content = document.createElement("div");
    content.className = "toast__content";

    var title = document.createElement("p");
    title.className = "toast__title";
    title.textContent = opts.title || "";
    content.appendChild(title);

    if (opts.message) {
      var message = document.createElement("p");
      message.className = "toast__message";
      message.textContent = opts.message;
      content.appendChild(message);
    }

    var closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "toast__close";
    closeButton.setAttribute("aria-label", "Fechar aviso");
    closeButton.innerHTML = ICON_CLOSE;
    closeButton.addEventListener("click", function () { dismiss(toast); });

    toast.appendChild(icon);
    toast.appendChild(content);
    toast.appendChild(closeButton);
    getRegion().appendChild(toast);

    var duration = typeof opts.duration === "number" ? opts.duration : 5000;
    if (duration > 0) setTimeout(function () { dismiss(toast); }, duration);

    return toast;
  }

  window.Toast = { show: show, dismiss: dismiss };
})();
