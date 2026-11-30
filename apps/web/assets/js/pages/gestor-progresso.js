/**
 * gestor-progresso.js — painel do gestor por lote e por avaliador
 * (views v_batch_progress e v_evaluator_progress, filtradas pelo RLS).
 */
(function () {
  "use strict";

  var select = document.getElementById("f-projeto");
  if (!select) return;
  var g = Segmenta.gestor;
  var repo = Segmenta.repo;
  var el = g.el;
  var errorBox = document.getElementById("gestor-error");

  function num(v) { return Number(v) || 0; }
  function setText(id, v) { document.getElementById(id).textContent = v; }
  function showError(m) { errorBox.hidden = !m; errorBox.textContent = m || ""; }

  function batchRow(b) {
    var total = num(b.images_count);
    var done = num(b.completed_images);
    var value = g.pct(done, total);
    var tr = document.createElement("tr");
    var first = el("td");
    first.appendChild(el("span", "table__primary", b.code + " · " + b.name));
    tr.appendChild(first);
    [total, num(b.pending_analyses), num(b.in_progress_analyses), num(b.ready_images)].forEach(function (n) {
      tr.appendChild(el("td", "num", String(n)));
    });
    var td = el("td");
    var wrap = el("div", "table__cell-progress");
    var bar = el("div", "progress progress--sm");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "Progresso do lote " + b.name);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.appendChild(el("span", "progress__bar"));
    g.setBar(bar, value);
    wrap.appendChild(bar);
    wrap.appendChild(el("span", null, value + "%"));
    td.appendChild(wrap);
    tr.appendChild(td);
    return tr;
  }

  function evaluatorRows(rows) {
    var by = {};
    rows.forEach(function (r) {
      var e = by[r.evaluator_id] || (by[r.evaluator_id] = { name: r.evaluator_name || "—", total: 0, finalized: 0, in_progress: 0 });
      e.total += num(r.total);
      e.finalized += num(r.finalized);
      e.in_progress += num(r.in_progress);
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  function load(project) {
    showError("");
    return Promise.all([repo.batchProgress(project.id), repo.evaluatorProgress(project.id)]).then(function (r) {
      var batches = r[0];
      var images = 0, done = 0, pending = 0, progress = 0, ready = 0;
      batches.forEach(function (b) {
        images += num(b.images_count); done += num(b.completed_images);
        pending += num(b.pending_analyses); progress += num(b.in_progress_analyses); ready += num(b.ready_images);
      });
      var value = g.pct(done, images);
      setText("overall-count", done + " de " + images + (images === 1 ? " imagem" : " imagens"));
      setText("overall-percent", value + "%");
      g.setBar(document.getElementById("overall-bar"), value);
      setText("stat-pending", pending);
      setText("stat-progress", progress);
      setText("stat-ready", ready);
      setText("stat-done", done);

      var body = document.getElementById("batches-body");
      body.innerHTML = "";
      batches.forEach(function (b) { body.appendChild(batchRow(b)); });

      var eb = document.getElementById("evaluators-body");
      eb.innerHTML = "";
      evaluatorRows(r[1]).forEach(function (e) {
        var tr = document.createElement("tr");
        var td = el("td");
        td.appendChild(el("span", "table__primary", e.name));
        tr.appendChild(td);
        [e.total, e.finalized, e.in_progress].forEach(function (n) { tr.appendChild(el("td", "num", String(n))); });
        eb.appendChild(tr);
      });
    }).catch(function (e) { showError(e.message); });
  }

  Segmenta.session.require("gestor").then(function (me) {
    return g.pickProject(select, me.id, load).then(function (project) {
      if (!project) { showError("Você ainda não gerencia nenhum projeto. Peça ao administrador para criar um."); return; }
      return load(project);
    });
  }).catch(function (e) { showError(e.message); });
})();
