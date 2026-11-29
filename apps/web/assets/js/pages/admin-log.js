/**
 * admin-log.js — log de auditoria com filtros e paginação no servidor.
 * Lê public.audit_logs (o RLS libera tudo ao administrador) e confere a cadeia
 * de hashes pela RPC verify_audit_chain.
 */
(function () {
  "use strict";

  var PAGE_SIZE = 25;
  var CATEGORIES = {
    auth: "Acesso", annotation: "Anotação e versões", validation: "Validação", batch: "Lotes e atribuição",
    user_management: "Usuários", security: "Segurança", export: "Exportação"
  };

  var els = {
    form: document.getElementById("log-filters"),
    user: document.getElementById("f-usuario"),
    project: document.getElementById("f-projeto"),
    categoria: document.getElementById("f-categoria"),
    inicio: document.getElementById("f-inicio"),
    fim: document.getElementById("f-fim"),
    busca: document.getElementById("f-busca"),
    body: document.getElementById("log-body"),
    empty: document.getElementById("log-empty"),
    error: document.getElementById("log-error"),
    info: document.getElementById("pagination-info"),
    controls: document.getElementById("pagination-controls"),
    verify: document.getElementById("verify-chain")
  };
  if (!els.body) return;

  var repo = Segmenta.repo;
  var page = 0;
  var total = 0;
  var token = 0; // descarta respostas de consultas antigas

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function fillSelect(select, firstLabel, options) {
    select.innerHTML = "";
    var first = el("option", null, firstLabel);
    first.value = "";
    select.appendChild(first);
    options.forEach(function (o) {
      var opt = el("option", null, o.label);
      opt.value = o.value;
      select.appendChild(opt);
    });
  }

  function cell(primary, secondary, extraClass) {
    var td = el("td", extraClass);
    td.appendChild(el("span", "table__primary", primary));
    if (secondary) td.appendChild(el("span", "table__secondary", secondary));
    return td;
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function when(iso) {
    var d = new Date(iso);
    return [pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear(),
      pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())];
  }

  /** Resumo curto dos detalhes (jsonb) do registro. */
  function detail(d) {
    if (!d || typeof d !== "object") return "";
    return Object.keys(d).slice(0, 3).map(function (k) {
      var v = d[k];
      return k + ": " + (typeof v === "object" ? JSON.stringify(v) : v);
    }).join(" · ");
  }

  function filters() {
    var f = {
      userId: els.user.value, projectId: els.project.value, category: els.categoria.value,
      search: els.busca.value.trim()
    };
    if (els.inicio.value) f.from = new Date(els.inicio.value + "T00:00:00").toISOString();
    if (els.fim.value) f.to = new Date(els.fim.value + "T23:59:59.999").toISOString();
    return f;
  }

  function showError(message) {
    els.error.hidden = !message;
    els.error.textContent = message || "";
  }

  function load() {
    var mine = ++token;
    showError("");
    repo.listAudit(filters(), page, PAGE_SIZE).then(function (res) {
      if (mine !== token) return;
      total = res.total;
      renderRows(res.rows);
      renderPagination();
    }, function (e) {
      if (mine !== token) return;
      els.body.innerHTML = "";
      els.empty.hidden = true;
      showError(e.message);
    });
  }

  function renderRows(rows) {
    els.body.innerHTML = "";
    rows.forEach(function (r) {
      var tr = document.createElement("tr");
      var t = when(r.occurred_at);
      tr.appendChild(cell(t[0], t[1]));
      var userTd = el("td");
      userTd.appendChild(el("span", "table__primary", r.user_name || "Sistema"));
      tr.appendChild(userTd);
      tr.appendChild(cell(r.action, detail(r.details), "log-action"));
      tr.appendChild(el("td", null, CATEGORIES[r.category] || r.category));
      tr.appendChild(cell(r.ip_address || "—", r.device || ""));
      var hashTd = el("td");
      var hash = el("span", "log-hash", String(r.hash).slice(0, 12) + "…");
      hash.title = r.hash;
      hashTd.appendChild(hash);
      tr.appendChild(hashTd);
      els.body.appendChild(tr);
    });
    els.empty.hidden = rows.length > 0;
  }

  function pageCount() { return Math.max(1, Math.ceil(total / PAGE_SIZE)); }

  function pageButton(label, target, opts) {
    var b = el("button", "pagination__btn" + (opts.cls ? " " + opts.cls : ""), label);
    b.type = "button";
    if (opts.disabled) b.disabled = true;
    if (opts.current) b.setAttribute("aria-current", "page");
    if (opts.aria) b.setAttribute("aria-label", opts.aria);
    b.addEventListener("click", function () { page = target; load(); });
    return b;
  }

  function pageList(count) {
    var set = {};
    [0, 1, 2, count - 1, page - 1, page, page + 1].forEach(function (n) {
      if (n >= 0 && n < count) set[n] = true;
    });
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }

  function renderPagination() {
    var count = pageCount();
    els.info.textContent = "Página " + (page + 1) + " de " + count + " · " + total + " registro(s)";
    els.controls.innerHTML = "";
    els.controls.appendChild(pageButton("Anterior", page - 1,
      { cls: "pagination__btn--wide pagination__btn--prev", disabled: page <= 0 }));
    var prev = -1;
    pageList(count).forEach(function (n) {
      if (n - prev > 1) els.controls.appendChild(el("span", "pagination__gap", "…"));
      els.controls.appendChild(pageButton(String(n + 1), n, { current: n === page, aria: "Página " + (n + 1) }));
      prev = n;
    });
    els.controls.appendChild(pageButton("Próxima", page + 1,
      { cls: "pagination__btn--wide pagination__btn--next", disabled: page >= count - 1 }));
  }

  function refilter() { page = 0; load(); }

  var searchTimer = null;
  els.form.addEventListener("submit", function (e) { e.preventDefault(); });
  els.form.addEventListener("change", refilter);
  els.busca.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refilter, 350);
  });

  els.verify.addEventListener("click", function () {
    els.verify.disabled = true;
    repo.verifyAuditChain().then(function (r) {
      if (r.ok) Toast.show({ title: "Log íntegro", message: r.checked + " registro(s) conferidos." });
      else Toast.show({ title: "Cadeia quebrada", message: "Primeiro registro com problema: #" + r.first_broken_id + "." });
    }, function (e) {
      Toast.show({ title: "Não foi possível verificar", message: e.message });
    }).then(function () { els.verify.disabled = false; });
  });

  Segmenta.session.require("admin").then(function () {
    fillSelect(els.categoria, "Todas as categorias",
      Object.keys(CATEGORIES).map(function (k) { return { value: k, label: CATEGORIES[k] }; }));
    Promise.all([repo.listUsers(), repo.listProjects()]).then(function (r) {
      fillSelect(els.user, "Todos os usuários", r[0].map(function (u) { return { value: u.id, label: u.name + " · " + u.email }; }));
      fillSelect(els.project, "Todos os projetos", r[1].map(function (p) { return { value: p.id, label: p.name }; }));
    }).catch(function () {
      fillSelect(els.user, "Todos os usuários", []);
      fillSelect(els.project, "Todos os projetos", []);
    });
    load();
  });
})();
