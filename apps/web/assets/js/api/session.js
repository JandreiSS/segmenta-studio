/**
 * api/session.js — login em duas etapas, guarda de páginas e logout.
 *
 * Fluxo (igual ao do app móvel):
 *   1. login(email, senha)  → Edge Function auth-login (confere a senha, envia o código por e-mail)
 *   2. verify2FA(código)    → RPC verify_two_factor_code (libera a sessão para os dados)
 *   3. finish()             → RPC my_session + perfil → papel ativo → página inicial
 * Páginas internas chamam Segmenta.session.require("admin") antes de carregar dados.
 */
(function (global) {
  "use strict";

  var api = global.Segmenta.api;
  var PROFILE_KEY = "segmenta.profile";
  var ROLE_ORDER = ["admin", "gestor", "avaliador", "validador"];
  var HOME = {
    admin: "admin/usuarios.html",
    gestor: "gestor/progresso.html",
    avaliador: "avaliador/fila.html",
    validador: "validador/fila.html"
  };
  var TWO_FACTOR_ERRORS = {
    INVALID_CODE: "Código incorreto.",
    EXPIRED: "O código expirou. Use “Reenviar código”.",
    TOO_MANY_ATTEMPTS: "Muitas tentativas com este código. Peça um novo.",
    NO_CHALLENGE: "Nenhum código ativo para esta sessão. Use “Reenviar código”.",
    INACTIVE: "Usuário desativado."
  };

  /** Raiz do site, deduzida do endereço deste script (assets/js/api/session.js). */
  var root = (function () {
    var scripts = document.getElementsByTagName("script");
    for (var i = scripts.length - 1; i >= 0; i--) {
      var m = /^(.*)assets\/js\/api\/session\.js/.exec(scripts[i].src || "");
      if (m) return m[1];
    }
    return "/";
  })();

  function go(path) { global.location.replace(root + path); }

  function readProfile() {
    try { return JSON.parse(sessionStorage.getItem(PROFILE_KEY) || "null"); } catch (e) { return null; }
  }
  function writeProfile(p) {
    try {
      if (p) sessionStorage.setItem(PROFILE_KEY, JSON.stringify(p));
      else sessionStorage.removeItem(PROFILE_KEY);
    } catch (e) { /* ignora */ }
  }

  function message(e) {
    return e && e.message ? e.message : "Não foi possível concluir a operação.";
  }

  function sortRoles(roles) {
    return ROLE_ORDER.filter(function (r) { return (roles || []).indexOf(r) >= 0; });
  }

  // --- login ----------------------------------------------------------------

  /** Etapa 1. Resolve { ok, twoFactorRequired } ou { ok:false, error }. */
  function login(email, password) {
    return api
      .fn("auth-login", { email: email, password: password, device: api.device() }, { auth: false })
      .then(function (res) {
        api.setSession({ access_token: res.access_token, refresh_token: res.refresh_token, verified: false });
        if (res.two_factor_required) return { ok: true, twoFactorRequired: true };
        return api.rpc("register_login", { p_device: api.device() }).then(finish);
      })
      .catch(function (e) { return { ok: false, error: message(e), code: e && e.code }; });
  }

  /** Etapa 2. Resolve { ok, home } ou { ok:false, error }. */
  function verify2FA(code) {
    return api
      .rpc("verify_two_factor_code", { p_code: code, p_device: api.device() })
      .then(function (res) {
        if (!res.ok) {
          var base = TWO_FACTOR_ERRORS[res.error] || "Código de verificação incorreto ou expirado.";
          if (res.attempts_left !== undefined) base += " Restam " + res.attempts_left + " tentativa(s).";
          return { ok: false, error: base, fatal: res.error === "INACTIVE" };
        }
        return finish();
      })
      .catch(function (e) { return { ok: false, error: message(e) }; });
  }

  function resend2FA() {
    return api.fn("auth-resend-2fa", {})
      .then(function () { return { ok: true }; })
      .catch(function (e) { return { ok: false, error: message(e) }; });
  }

  /** Etapa 3: confere a sessão no banco e guarda o perfil. */
  function finish() {
    return api.rpc("my_session").then(function (s) {
      if (!s.authenticated || !s.has_profile || !s.is_active) {
        return abort("Usuário sem acesso ao sistema.");
      }
      if (s.two_factor_required && !s.two_factor_verified) {
        return { ok: false, error: "Confirme o código enviado por e-mail." };
      }
      var roles = sortRoles(s.roles);
      if (!roles.length) return abort("Usuário sem papel atribuído. Fale com o administrador.");
      var profile = {
        id: s.user_id, name: s.name, email: s.email, institution: s.institution,
        roles: roles, active: roles[0], lastLoginAt: s.last_login_at
      };
      writeProfile(profile);
      var sess = api.getSession() || {};
      sess.verified = true;
      api.setSession(sess);
      touch();
      return { ok: true, home: HOME[profile.active], role: profile.active };
    }).catch(function (e) { return { ok: false, error: message(e) }; });
  }

  function abort(text) {
    return logout(true).then(function () { return { ok: false, error: text }; });
  }

  /** Sessão aguardando o código 2FA (para a página de verificação). */
  function pending() {
    var s = api.getSession();
    return Boolean(s && s.access_token && !s.verified);
  }

  // --- guarda ---------------------------------------------------------------

  /**
   * Garante usuário autenticado, com 2FA e com o papel exigido.
   * Resolve o perfil ({ id, name, roles, active... }) ou redireciona.
   */
  function requireRole(role) {
    document.body.hidden = true;
    var s = api.getSession();
    var p = readProfile();
    if (!s || !s.verified || !p) { go("index.html"); return new Promise(function () {}); }
    if (p.roles.indexOf(role) < 0) { go(HOME[p.active] || "index.html"); return new Promise(function () {}); }
    if (p.active !== role) { p.active = role; writeProfile(p); }
    return api.rpc("my_session").then(function (cur) {
      if (!cur.authenticated || !cur.is_active || (cur.two_factor_required && !cur.two_factor_verified)) {
        return expire(false);
      }
      p.roles = sortRoles(cur.roles);
      p.name = cur.name;
      if (p.roles.indexOf(role) < 0) { go(HOME[p.roles[0]] || "index.html"); return new Promise(function () {}); }
      writeProfile(p);
      document.body.hidden = false;
      watchIdle();
      return p;
    }, function (e) {
      if (e && (e.code === "401" || e.code === "403")) return expire(false);
      document.body.hidden = false; // falha de rede: a página mostra o erro dela
      watchIdle();
      return p;
    });
  }

  function expire(idle) {
    var done = function () { clearLocal(); go("index.html?motivo=" + (idle ? "inatividade" : "sessao")); };
    if (idle) {
      return api.rpc("log_event", { p_action: "SESSAO_EXPIRADA", p_category: "security", p_device: api.device() })
        .catch(function () {}).then(done).then(function () { return new Promise(function () {}); });
    }
    done();
    return new Promise(function () {});
  }

  // --- logout e inatividade -------------------------------------------------

  function clearLocal() { api.clearSession(); writeProfile(null); }

  /** Encerra a sessão no servidor (best effort) e limpa o navegador. */
  function logout(silent) {
    var start = api.getSession()
      ? (silent ? Promise.resolve() : api.rpc("log_event", { p_action: "LOGOUT", p_category: "auth", p_device: api.device() }).catch(function () {}))
      : Promise.resolve();
    return start
      .then(function () { return api.request("/auth/v1/logout", { method: "POST" }).catch(function () {}); })
      .then(clearLocal);
  }

  var lastActivity = Date.now();
  var idleStarted = false;
  function touch() { lastActivity = Date.now(); }

  function watchIdle() {
    if (idleStarted) return;
    idleStarted = true;
    var limit = ((global.SEGMENTA_CONFIG || {}).idleMinutes || 30) * 60000;
    ["pointerdown", "keydown", "scroll", "touchstart"].forEach(function (ev) {
      global.addEventListener(ev, touch, { passive: true });
    });
    setInterval(function () {
      if (Date.now() - lastActivity >= limit) expire(true);
    }, 15000);
  }

  // --- recuperação de senha -------------------------------------------------

  function requestReset(email) {
    var redirectTo = global.location.origin + "/redefinir-senha";
    return api.request("/auth/v1/recover?redirect_to=" + encodeURIComponent(redirectTo), {
      method: "POST", auth: false, body: { email: String(email).trim().toLowerCase() }
    }).then(function () { return { ok: true }; })
      // Resposta igual com ou sem conta: não revela se o e-mail existe.
      .catch(function (e) { return e && e.code === "NETWORK" ? { ok: false, error: message(e) } : { ok: true }; });
  }

  /** Lê os tokens do link de recuperação (#access_token=...&type=recovery). */
  function recoveryToken() {
    var hash = String(global.location.hash || "").replace(/^#/, "");
    var params = {};
    hash.split("&").forEach(function (kv) {
      var i = kv.indexOf("=");
      if (i > 0) params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
    });
    if (params.access_token && params.type === "recovery") {
      try { history.replaceState(null, "", global.location.pathname); } catch (e) { /* ignora */ }
      return params.access_token;
    }
    return null;
  }

  function resetPassword(token, password) {
    return fetch(api.url("/auth/v1/user"), {
      method: "PUT",
      headers: api.headers(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ password: password })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok) {
          return { ok: false, error: b.msg || b.message || b.error_description || "Link inválido ou expirado. Peça um novo." };
        }
        // encerra todas as sessões abertas (RF-03)
        return fetch(api.url("/auth/v1/logout?scope=global"), { method: "POST", headers: api.headers(token) })
          .catch(function () {}).then(function () { clearLocal(); return { ok: true }; });
      });
    }, function () { return { ok: false, error: "Sem conexão com o servidor." }; });
  }

  global.Segmenta.session = {
    root: root,
    home: HOME,
    login: login,
    verify2FA: verify2FA,
    resend2FA: resend2FA,
    pending: pending,
    require: requireRole,
    logout: logout,
    profile: readProfile,
    switchRole: function (role) {
      var p = readProfile();
      if (!p || p.roles.indexOf(role) < 0) return;
      p.active = role;
      writeProfile(p);
      go(HOME[role]);
    },
    requestReset: requestReset,
    recoveryToken: recoveryToken,
    resetPassword: resetPassword,
    go: go
  };
})(window);
