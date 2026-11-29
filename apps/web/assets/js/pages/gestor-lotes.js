/**
 * gestor-lotes.js — lotes do projeto, criação de lote e upload de imagens.
 * O upload sanitiza os arquivos no navegador, envia ao R2 por URL pré-assinada
 * e o servidor confere e registra cada imagem (ver api/upload.js).
 */
(function () {
  "use strict";

  var form = document.getElementById("form-upload");
  if (!form) return;

  var g = Segmenta.gestor;
  var repo = Segmenta.repo;
  var el = g.el;

  var select = document.getElementById("f-projeto");
  var list = document.getElementById("lot-list");
  var status = document.getElementById("lots-status");
  var listError = document.getElementById("lots-error");

  var modal = document.getElementById("modal-upload");
  var input = document.getElementById("upload-input");
  var zone = document.getElementById("dropzone");
  var fileList = document.getElementById("upload-files");
  var error = document.getElementById("upload-error");
  var lote = document.getElementById("upload-lote");
  var body = document.getElementById("upload-form-body");
  var result = document.getElementById("upload-result");
  var resultText = document.getElementById("upload-result-text");
  var submit = document.getElementById("upload-submit");
  var closeBtn = document.getElementById("upload-close");

  var batchForm = document.getElementById("form-lote");
  var batchModal = document.getElementById("modal-lote");
  var batchError = document.getElementById("lote-error");

  var files = [];
  var project = null;
  var batches = [];
  var batchRequestId = repo.uuid();

  function formatSize(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1).replace(".", ",") + " MB";
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
  }
  function brDate(iso) {
    var d = new Date(iso);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear();
  }
  function setErr(box, m) { box.hidden = !m; box.textContent = m || ""; }

  // --- lista de lotes -------------------------------------------------------

  function card(b, authors) {
    var li = document.createElement("li");
    var art = el("article", "lot-card");
    var main = el("div", "lot-card__main");
    main.appendChild(el("h2", "lot-card__name", b.code + " · " + b.name));
    art.appendChild(main);
    [["Avaliadores por imagem", b.evaluators_per_image], ["Imagens", b.images_count],
     ["Criado em", brDate(b.created_at)], ["Criado por", authors[b.created_by] || "—"]].forEach(function (m) {
      var dl = el("dl", "lot-card__meta");
      dl.appendChild(el("dt", null, m[0]));
      dl.appendChild(el("dd", null, String(m[1])));
      art.appendChild(dl);
    });
    var add = el("button", "btn btn--outline btn--sm", "Adicionar lâminas");
    add.type = "button";
    add.setAttribute("data-modal-open", "modal-upload");
    add.setAttribute("data-lote", b.batch_id);
    art.appendChild(add);
    li.appendChild(art);
    return li;
  }

  function loadBatches() {
    setErr(listError, "");
    status.hidden = false;
    status.textContent = "Carregando lotes…";
    return Promise.all([
      repo.batchProgress(project.id),
      Segmenta.api.rest("batches", { select: "id,created_by", filters: { project_id: "eq." + project.id } }),
      Segmenta.api.rest("profiles", { select: "id,name" })
    ]).then(function (r) {
      var authors = {};
      r[2].forEach(function (p) { authors[p.id] = p.name; });
      var creators = {};
      r[1].forEach(function (b) { creators[b.id] = b.created_by; });
      batches = r[0];
      list.innerHTML = "";
      batches.forEach(function (b) {
        b.created_by = creators[b.batch_id];
        list.appendChild(card(b, authors));
      });
      lote.innerHTML = "";
      batches.forEach(function (b) {
        var o = el("option", null, b.code + " · " + b.name);
        o.value = b.batch_id;
        lote.appendChild(o);
      });
      status.hidden = batches.length > 0;
      status.textContent = "Este projeto ainda não tem lotes. Crie o primeiro em “Novo lote”.";
    }).catch(function (e) { status.hidden = true; setErr(listError, e.message); });
  }

  // --- novo lote ------------------------------------------------------------

  batchForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = batchForm.elements.nome.value.trim();
    if (!name) return setErr(batchError, "Informe o nome do lote.");
    setErr(batchError, "");
    var btn = batchForm.querySelector('[type="submit"]');
    btn.disabled = true;
    repo.createBatch(project.id, {
      name: name, description: batchForm.elements.descricao.value.trim(),
      evaluatorsPerImage: Number(batchForm.elements.n.value), requestId: batchRequestId
    }).then(function (code) {
      Modal.close(batchModal);
      batchForm.reset();
      batchRequestId = repo.uuid();
      Toast.show({ title: "Lote criado", message: code + " · " + name });
      return loadBatches();
    }, function (err) { setErr(batchError, err.message); }).then(function () { btn.disabled = false; });
  });

  // --- upload ---------------------------------------------------------------

  function render() {
    fileList.innerHTML = "";
    files.forEach(function (file) {
      var li = el("li", "file-list__item");
      li.appendChild(el("span", null, file.name));
      li.appendChild(el("span", "file-list__size", formatSize(file.size)));
      fileList.appendChild(li);
    });
    error.hidden = true;
  }

  function addFiles(fl) {
    Array.prototype.forEach.call(fl, function (f) {
      if (!files.some(function (x) { return x.name === f.name && x.size === f.size; })) files.push(f);
    });
    render();
  }

  function reset() {
    files = [];
    input.value = "";
    render();
    body.hidden = false;
    result.hidden = true;
    submit.hidden = false;
    submit.disabled = false;
    submit.textContent = "Enviar imagens";
    closeBtn.textContent = "Fechar";
  }

  input.addEventListener("change", function () { addFiles(input.files); input.value = ""; });
  ["dragenter", "dragover"].forEach(function (t) {
    zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.add("is-dragover"); });
  });
  ["dragleave", "drop"].forEach(function (t) {
    zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.remove("is-dragover"); });
  });
  zone.addEventListener("drop", function (e) { if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });

  document.addEventListener("click", function (e) {
    var opener = e.target.closest("[data-modal-open='modal-upload'][data-lote]");
    if (opener) lote.value = opener.getAttribute("data-lote");
  });
  modal.addEventListener("modal:open", function () { if (!result.hidden || files.length) reset(); });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!batches.length) return;
    if (!files.length) { error.textContent = "Selecione ao menos uma imagem."; error.hidden = false; return; }
    var batch = batches.filter(function (b) { return b.batch_id === lote.value; })[0];
    submit.disabled = true;
    Segmenta.upload.uploadFiles(files, {
      batchId: lote.value,
      onProgress: function (done, total) { submit.textContent = "Enviando " + done + " de " + total + "…"; }
    }).then(function (r) {
      document.getElementById("res-ok").textContent = r.uploaded;
      document.getElementById("res-dup").textContent = r.duplicates;
      document.getElementById("res-rej").textContent = r.rejected.length;
      var msg = r.uploaded + (r.uploaded === 1 ? " enviada" : " enviadas") + ", " + r.duplicates +
        (r.duplicates === 1 ? " duplicada" : " duplicadas") + ", " + r.rejected.length +
        (r.rejected.length === 1 ? " recusada." : " recusadas.");
      if (r.sanitized) msg += " Metadados removidos de " + r.sanitized + " arquivo(s).";
      resultText.textContent = "Upload no lote " + (batch ? batch.code : "") + ". " + msg +
        r.rejected.map(function (x) { return " " + x.filename + ": " + x.reason; }).join("");
      body.hidden = true;
      result.hidden = false;
      submit.hidden = true;
      Toast.show({ title: "Upload concluído", message: msg });
      return loadBatches();
    });
  });

  Segmenta.session.require("gestor").then(function (me) {
    return g.pickProject(select, me.id, function (p) { project = p; loadBatches(); }).then(function (p) {
      if (!p) { status.textContent = "Você ainda não gerencia nenhum projeto."; return; }
      project = p;
      return loadBatches();
    });
  }).catch(function (e) { status.hidden = true; setErr(listError, e.message); });
})();
