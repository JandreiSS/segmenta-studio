/**
 * gestor-atribuicao.js — atribui as imagens de um lote a avaliadores
 * (RPC assign_evaluators_to_batch). Só imagens ainda não atribuídas ou aguardando
 * análises entram; o banco recusa ultrapassar N avaliadores por imagem e a
 * autoatribuição do gestor (RN-07).
 */
(function () {
  "use strict";

  var form = document.getElementById("form-atribuicao");
  if (!form) return;

  var g = Segmenta.gestor;
  var repo = Segmenta.repo;
  var projectSelect = document.getElementById("f-projeto");
  var batchSelect = document.getElementById("f-lote");
  var hint = document.getElementById("lote-hint");
  var box = document.getElementById("evaluators");
  var errorBox = document.getElementById("atrib-error");
  var info = document.getElementById("atrib-info");
  var submit = document.getElementById("atrib-submit");

  var me = null;
  var project = null;
  var batches = [];

  function setError(m) { errorBox.hidden = !m; errorBox.textContent = m || ""; }

  function updateHint() {
    var b = batches.filter(function (x) { return x.batch_id === batchSelect.value; })[0];
    if (!b) { hint.textContent = ""; return; }
    hint.textContent = b.images_count + " imagem(ns), " + b.unassigned_images + " sem atribuição. Cada imagem recebe até " +
      b.evaluators_per_image + " avaliador(es).";
  }

  function loadBatches() {
    setError("");
    return repo.batchProgress(project.id).then(function (list) {
      batches = list;
      batchSelect.innerHTML = "";
      list.forEach(function (b) {
        var o = document.createElement("option");
        o.value = b.batch_id;
        o.textContent = b.code + " · " + b.name;
        batchSelect.appendChild(o);
      });
      updateHint();
    }).catch(function (e) { setError(e.message); });
  }

  function loadEvaluators() {
    return repo.evaluators().then(function (list) {
      box.innerHTML = "";
      list.filter(function (u) { return u.id !== me.id; }).forEach(function (u) {
        var label = g.el("label", "check-card");
        var input = document.createElement("input");
        input.type = "checkbox";
        input.name = "avaliadores";
        input.value = u.id;
        label.appendChild(input);
        label.appendChild(document.createTextNode(" " + u.name));
        box.appendChild(label);
      });
      if (!box.children.length) box.appendChild(g.el("p", "text-muted", "Nenhum avaliador ativo. Peça ao administrador para cadastrar."));
    }).catch(function (e) { setError(e.message); });
  }

  batchSelect.addEventListener("change", updateHint);

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    info.hidden = true;
    var ids = Array.prototype.map.call(form.querySelectorAll('input[name="avaliadores"]:checked'), function (i) { return i.value; });
    if (!batchSelect.value) return setError("Crie um lote antes de atribuir.");
    if (!ids.length) return setError("Escolha ao menos um avaliador.");
    setError("");
    submit.disabled = true;
    repo.assignBatch(batchSelect.value, ids).then(function (r) {
      var msg = r.created + " análise(s) criada(s), " + r.skipped + " já existiam.";
      info.hidden = false;
      info.textContent = msg;
      Toast.show({ title: "Atribuição concluída", message: msg });
      return loadBatches();
    }, function (err) { setError(err.message); }).then(function () { submit.disabled = false; });
  });

  Segmenta.session.require("gestor").then(function (profile) {
    me = profile;
    return g.pickProject(projectSelect, me.id, function (p) { project = p; loadBatches(); }).then(function (p) {
      if (!p) { setError("Você ainda não gerencia nenhum projeto."); return; }
      project = p;
      return Promise.all([loadBatches(), loadEvaluators()]);
    });
  }).catch(function (e) { setError(e.message); });
})();
