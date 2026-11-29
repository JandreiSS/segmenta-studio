/**
 * modal.js — abertura/fechamento de diálogos acessíveis.
 *
 * Marcação esperada:
 *   <button data-modal-open="meu-modal">Abrir</button>
 *   <div class="modal" id="meu-modal" role="dialog" aria-modal="true"
 *        aria-labelledby="meu-modal-title" hidden>
 *     <div class="modal__dialog"> ... <button data-modal-close>Fechar</button> </div>
 *   </div>
 *
 * API: Modal.open(id), Modal.close(idOuElemento)
 * Eventos: "modal:open" e "modal:close" (bubbling) disparados no elemento .modal.
 */
(function () {
  "use strict";

  var FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  var stack = [];

  function resolve(target) {
    return typeof target === "string" ? document.getElementById(target) : target;
  }

  function open(target) {
    var modal = resolve(target);
    if (!modal || !modal.hidden) return;

    modal._returnFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add("has-modal");
    stack.push(modal);

    var first = modal.querySelector("[autofocus]") || modal.querySelector(FOCUSABLE);
    if (first) first.focus();

    modal.dispatchEvent(new CustomEvent("modal:open", { bubbles: true }));
  }

  function close(target) {
    var modal = resolve(target) || stack[stack.length - 1];
    if (!modal || modal.hidden) return;

    modal.hidden = true;
    stack = stack.filter(function (m) { return m !== modal; });
    if (!stack.length) document.body.classList.remove("has-modal");

    if (modal._returnFocus && typeof modal._returnFocus.focus === "function") {
      modal._returnFocus.focus();
    }
    modal.dispatchEvent(new CustomEvent("modal:close", { bubbles: true }));
  }

  document.addEventListener("click", function (event) {
    var opener = event.target.closest("[data-modal-open]");
    if (opener) {
      event.preventDefault();
      open(opener.getAttribute("data-modal-open"));
      return;
    }

    var closer = event.target.closest("[data-modal-close]");
    if (closer) {
      event.preventDefault();
      close(closer.closest(".modal"));
      return;
    }

    // Clique no fundo escurecido (fora do diálogo)
    if (event.target.classList && event.target.classList.contains("modal")) {
      close(event.target);
    }
  });

  document.addEventListener("keydown", function (event) {
    var top = stack[stack.length - 1];
    if (!top) return;

    if (event.key === "Escape") {
      close(top);
      return;
    }

    if (event.key === "Tab") {
      var items = Array.prototype.filter.call(top.querySelectorAll(FOCUSABLE), function (el) {
        return el.offsetParent !== null;
      });
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  window.Modal = { open: open, close: close };
})();
