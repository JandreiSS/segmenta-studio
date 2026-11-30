/**
 * api/client.js — cliente HTTP do Supabase sem dependências.
 *
 * Fala com quatro superfícies do back end:
 *   /auth/v1/*       Supabase Auth (renovar token, recuperar senha, sair)
 *   /rest/v1/*       PostgREST (leituras, filtradas pelo RLS do usuário)
 *   /rest/v1/rpc/*   funções do banco (escritas e regras de negócio)
 *   /functions/v1/*  Edge Functions (login, upload, criação de usuário)
 *
 * A sessão fica em sessionStorage: fechar a aba encerra o acesso.
 */
(function (global) {
  "use strict";

  var cfg = global.SEGMENTA_CONFIG || {};
  var KEY = "segmenta.session";

  /** Erro com mensagem amigável e código (SQLSTATE, status HTTP ou código da RPC). */
  function ApiError(message, code, details) {
    this.name = "ApiError";
    this.message = message;
    this.code = code;
    this.details = details;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function configured() {
    return Boolean(cfg.supabaseUrl && cfg.supabaseKey && !/SEU-PROJETO|xxxxxxxx/.test(cfg.supabaseUrl + cfg.supabaseKey));
  }

  // --- sessão ---------------------------------------------------------------

  function readSession() {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) || "null");
    } catch (e) {
      return null;
    }
  }
  function writeSession(data) {
    try {
      if (data) sessionStorage.setItem(KEY, JSON.stringify(data));
      else sessionStorage.removeItem(KEY);
    } catch (e) { /* armazenamento bloqueado: a sessão vale só nesta página */ }
  }

  var memory = null;
  function getSession() { return memory || (memory = readSession()); }
  function setSession(data) { memory = data; writeSession(data); }
  function clearSession() { memory = null; writeSession(null); }

  function decodeJwt(token) {
    try {
      var part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(decodeURIComponent(escape(atob(part))));
    } catch (e) { return {}; }
  }

  function device() {
    var p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "navegador";
    return ("web · " + p + " · Segmenta Studio").slice(0, 300);
  }

  // --- HTTP -----------------------------------------------------------------

  function url(path) { return String(cfg.supabaseUrl).replace(/\/$/, "") + path; }

  function headers(token, extra) {
    var h = { apikey: cfg.supabaseKey, Authorization: "Bearer " + (token || cfg.supabaseKey) };
    for (var k in extra) h[k] = extra[k];
    return h;
  }

  function parse(response) {
    return response.text().then(function (text) {
      if (!text) return null;
      try { return JSON.parse(text); } catch (e) { return text; }
    });
  }

  function failure(response, body) {
    var msg = body && (body.error_description || body.message || body.msg || body.error);
    if (typeof msg !== "string") msg = "Erro " + response.status + ".";
    var code = (body && (body.code || body.error_code)) || String(response.status);
    return new ApiError(msg, String(code), body && body.details);
  }

  var refreshing = null;
  /** Troca o refresh token por um novo par. Chamadas simultâneas compartilham a mesma requisição. */
  function refresh() {
    var s = getSession();
    if (!s || !s.refresh_token) return Promise.reject(new ApiError("Sessão expirada.", "401"));
    if (!refreshing) {
      refreshing = fetch(url("/auth/v1/token?grant_type=refresh_token"), {
        method: "POST",
        headers: headers(null, { "Content-Type": "application/json" }),
        body: JSON.stringify({ refresh_token: s.refresh_token })
      })
        .then(function (r) {
          return parse(r).then(function (b) {
            if (!r.ok) { clearSession(); throw new ApiError("Sessão expirada.", "401"); }
            var next = getSession() || {};
            next.access_token = b.access_token;
            next.refresh_token = b.refresh_token;
            setSession(next);
            return next;
          });
        })
        .then(function (v) { refreshing = null; return v; }, function (e) { refreshing = null; throw e; });
    }
    return refreshing;
  }

  function validToken() {
    var s = getSession();
    if (!s || !s.access_token) return Promise.resolve(null);
    var exp = decodeJwt(s.access_token).exp || 0;
    if (exp * 1000 - Date.now() > 30000) return Promise.resolve(s.access_token);
    return refresh().then(function (n) { return n.access_token; });
  }

  /**
   * request(path, { method, body, headers, auth }) → JSON.
   * Em 401 com sessão, renova o token uma vez e repete.
   */
  function request(path, opts, retried) {
    if (!configured()) {
      return Promise.reject(new ApiError("O front end ainda não foi configurado. Preencha assets/js/config.js.", "CONFIG"));
    }
    opts = opts || {};
    var tokenPromise = opts.auth === false ? Promise.resolve(null) : validToken();
    return tokenPromise.then(function (token) {
      var extra = opts.headers || {};
      var init = { method: opts.method || "GET", headers: headers(token, extra) };
      if (opts.body !== undefined) {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(opts.body);
      }
      return fetch(url(path), init).then(function (r) {
        return parse(r).then(function (b) {
          if (r.status === 401 && !retried && getSession() && opts.auth !== false) {
            return refresh().then(function () { return request(path, opts, true); });
          }
          if (!r.ok) throw failure(r, b);
          return opts.withHeaders ? { data: b, headers: r.headers } : b;
        });
      }, function () {
        throw new ApiError("Sem conexão com o servidor. Verifique sua internet e tente de novo.", "NETWORK");
      });
    });
  }

  // --- superfícies ----------------------------------------------------------

  /** Chama uma Edge Function. */
  function fn(name, body, opts) {
    var o = opts || {};
    o.method = "POST";
    o.body = body || {};
    return request("/functions/v1/" + name, o);
  }

  /** Chama uma função do banco. Respostas { ok:false, error } voltam como dado. */
  function rpc(name, args) {
    return request("/rest/v1/rpc/" + name, { method: "POST", body: args || {} });
  }

  /**
   * Lê uma tabela ou view pelo PostgREST.
   * rest("profiles", { select:"*", filters:{ id:"eq.123" }, order:"name.asc", limit:50, offset:0 })
   */
  function rest(table, q) {
    q = q || {};
    var params = [];
    params.push("select=" + encodeURIComponent(q.select || "*"));
    var f = q.filters || {};
    Object.keys(f).forEach(function (k) { params.push(encodeURIComponent(k) + "=" + encodeURIComponent(f[k])); });
    if (q.order) params.push("order=" + encodeURIComponent(q.order));
    if (q.limit != null) params.push("limit=" + q.limit);
    if (q.offset != null) params.push("offset=" + q.offset);
    return request("/rest/v1/" + table + "?" + params.join("&"), {
      withHeaders: Boolean(q.count),
      headers: q.count ? { Prefer: "count=exact" } : {}
    }).then(function (res) {
      if (!q.count) return res || [];
      var range = res.headers.get("Content-Range") || "";
      var total = parseInt(range.split("/")[1], 10);
      return { rows: res.data || [], total: isNaN(total) ? (res.data || []).length : total };
    });
  }

  /** Insere com idempotência: repetir o mesmo request_id não cria outra linha. */
  function insertOnce(table, row) {
    return request("/rest/v1/" + table + "?on_conflict=request_id", {
      method: "POST",
      body: row,
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }
    });
  }

  global.Segmenta = global.Segmenta || {};
  global.Segmenta.api = {
    ApiError: ApiError,
    configured: configured,
    getSession: getSession,
    setSession: setSession,
    clearSession: clearSession,
    decodeJwt: decodeJwt,
    device: device,
    request: request,
    refresh: refresh,
    validToken: validToken,
    fn: fn,
    rpc: rpc,
    rest: rest,
    insertOnce: insertOnce,
    url: url,
    headers: headers
  };
})(window);
