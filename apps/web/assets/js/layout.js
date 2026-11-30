/**
 * layout.js — monta cabeçalho e rodapé a partir dos atributos do <body>.
 *
 * Uso:
 *   <body data-role="admin" data-page="usuarios">
 *   <body data-role="avaliador" data-page="anotacao" data-footer="false">
 *
 * Itens de navegação sem tela no protótipo ficam desabilitados (href nulo).
 */
(function () {
  "use strict";

  var ROLES = {
    admin: {
      label: "Administrador",
      initials: "AD",
      nav: [
        { id: "usuarios", label: "Usuários", href: "usuarios.html" },
        { id: "projetos", label: "Projetos", href: "projetos.html" },
        { id: "log", label: "Log", href: "log.html" }
      ]
    },
    gestor: {
      label: "Gestor",
      initials: "GE",
      nav: [
        { id: "progresso", label: "Progresso", href: "progresso.html" },
        { id: "lotes", label: "Lotes", href: "lotes.html" },
        { id: "atribuicao", label: "Atribuição", href: "atribuicao.html" },
        { id: "analises", label: "Análises", href: "analises.html" },
        { id: "auditoria", label: "Auditoria", href: null }
      ]
    },
    validador: {
      label: "Validador",
      initials: "VA",
      nav: [
        { id: "fila", label: "Fila de validação", href: "fila.html" },
        { id: "comparacao", label: "Comparação", href: "comparacao.html" }
      ]
    },
    avaliador: {
      label: "Avaliador",
      initials: "AV",
      nav: [
        { id: "fila", label: "Minha fila", href: "fila.html" },
        { id: "anotacao", label: "Anotação", href: "anotacao.html" },
        { id: "historico", label: "Histórico", href: null }
      ]
    }
  };

  var LOGO_MARK =
    '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">' +
    '<circle cx="7" cy="7" r="4.5" stroke="#fff" stroke-width="2"/></svg>';

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function initialsOf(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "";
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function renderHeader(role, activePage, profile) {
    var links = role.nav
      .map(function (item) {
        if (!item.href) {
          return (
            '<a class="app-nav__link" href="#" aria-disabled="true" title="Tela fora do escopo do protótipo">' +
            escapeHtml(item.label) +
            "</a>"
          );
        }
        var current = item.id === activePage ? ' aria-current="page"' : "";
        return (
          '<a class="app-nav__link" href="' + item.href + '"' + current + ">" +
          escapeHtml(item.label) +
          "</a>"
        );
      })
      .join("");

    var home = role.nav[0].href;

    var header = document.createElement("header");
    header.className = "app-header";
    header.innerHTML =
      '<div class="app-header__left">' +
      '<a class="brand" href="' + home + '">' +
      '<span class="brand__mark">' + LOGO_MARK + "</span>" +
      '<span class="brand__name">Segmenta Studio</span></a>' +
      '<nav class="app-nav" aria-label="Navegação principal">' + links + "</nav>" +
      "</div>" +
      '<div class="app-header__user">' +
      '<span class="avatar" aria-hidden="true">' + escapeHtml(profile ? initialsOf(profile.name) : role.initials) + "</span>" +
      '<span class="app-header__name" title="' + escapeHtml(role.label) + '">' +
      escapeHtml(profile && profile.name ? profile.name : role.label) + "</span>" +
      roleSwitch(profile) +
      '<button class="btn btn--ghost btn--sm" type="button" data-logout>Sair</button>' +
      "</div>";
    return header;
  }

  /** Seletor de perfil, só para quem tem mais de um papel. */
  function roleSwitch(profile) {
    if (!profile || !profile.roles || profile.roles.length < 2) return "";
    var options = profile.roles.map(function (r) {
      return '<option value="' + r + '"' + (r === profile.active ? " selected" : "") + ">" + escapeHtml(ROLES[r].label) + "</option>";
    }).join("");
    return '<select class="select select--sm" data-role-switch aria-label="Perfil ativo">' + options + "</select>";
  }

  function renderFooter() {
    var footer = document.createElement("footer");
    footer.className = "app-footer";
    footer.textContent = "Utfpr";
    return footer;
  }

  function init() {
    var body = document.body;
    var role = ROLES[body.dataset.role];
    if (!role) return;

    var profile = window.Segmenta && Segmenta.session ? Segmenta.session.profile() : null;
    var header = renderHeader(role, body.dataset.page, profile);
    body.insertBefore(header, body.firstChild);

    var logout = header.querySelector("[data-logout]");
    if (logout) {
      logout.addEventListener("click", function () {
        logout.disabled = true;
        Segmenta.session.logout().then(function () { Segmenta.session.go("index.html"); });
      });
    }
    var switcher = header.querySelector("[data-role-switch]");
    if (switcher) {
      switcher.addEventListener("change", function () { Segmenta.session.switchRole(switcher.value); });
    }

    if (body.dataset.footer !== "false") {
      body.appendChild(renderFooter());
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
