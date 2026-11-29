/**
 * admin-projetos.js — lista de projetos e criação (upsert idempotente por request_id).
 * O gestor responsável vem dos perfis ativos com o papel "gestor".
 */
(function () {
  "use strict";

  var form = document.getElementById("form-novo-projeto");
  var list = document.getElementById("project-list");
  var status = document.getElementById("projects-status");
  var select = document.getElementById("projeto-gestor");
  var formError = document.getElementById("projeto-error");
  if (!form || !list) return;

  var repo = Segmenta.repo;
  var requestId = repo.uuid(); // um por abertura do formulário: reenviar não duplica

  var ICON =
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  function formatDate(iso) {
    var d = new Date(iso);
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function meta(modifier, label, value) {
    var dl = el("dl", "project-card__meta project-card__meta--" + modifier);
    dl.appendChild(el("dt", null, label));
    dl.appendChild(el("dd", null, value));
    return dl;
  }

  var STATUS = { ativo: "Ativo", arquivado: "Arquivado", concluido: "Concluído" };

  function buildCard(p) {
    var li = document.createElement("li");
    var card = el("article", "project-card");
    var main = el("div", "project-card__main");
    var icon = el("span", "project-card__icon");
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = ICON;
    var text = el("div", "project-card__text");
    text.appendChild(el("h2", "project-card__name", p.name));
    text.appendChild(el("p", "project-card__code", p.code));
    text.appendChild(el("p", "project-card__desc", p.description || "Sem descrição."));
    main.appendChild(icon);
    main.appendChild(text);
    card.appendChild(main);
    card.appendChild(meta("manager", "Gestor", p.manager_name));
    card.appendChild(meta("lots", "Lotes", String(p.batches_count)));
    card.appendChild(meta("date", "Criado em", formatDate(p.created_at)));
    card.appendChild(el("span", "status project-card__status" + (p.status === "ativo" ? "" : " status--inactive"), STATUS[p.status] || p.status));
    li.appendChild(card);
    return li;
  }

  function load() {
    return repo.listProjects().then(function (projects) {
      list.innerHTML = "";
      projects.slice().reverse().forEach(function (p) { list.appendChild(buildCard(p)); });
      status.hidden = projects.length > 0;
      status.textContent = "Nenhum projeto cadastrado.";
    }, function (e) { status.hidden = false; status.textContent = e.message; });
  }

  function loadManagers() {
    return repo.listUsers().then(function (users) {
      select.innerHTML = "";
      users.filter(function (u) { return u.is_active && u.roles.indexOf("gestor") >= 0; }).forEach(function (u) {
        var o = el("option", null, u.name + " · " + u.email);
        o.value = u.id;
        select.appendChild(o);
      });
    });
  }

  function setError(message) { formError.hidden = !message; formError.textContent = message || ""; }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var nameInput = form.elements.nome;
    var nome = nameInput.value.trim();
    if (!nome) { nameInput.classList.add("input--error"); nameInput.focus(); return; }
    if (!select.value) { setError("Cadastre um usuário com o papel Gestor antes de criar o projeto."); return; }
    nameInput.classList.remove("input--error");
    setError("");

    var submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    repo.createProject({
      name: nome, description: form.elements.descricao.value.trim(),
      managerId: select.value, requestId: requestId
    }).then(function () {
      Modal.close(document.getElementById("modal-novo-projeto"));
      form.reset();
      requestId = repo.uuid();
      Toast.show({ title: "Projeto criado", message: nome + " já está na lista." });
      return load();
    }, function (e) { setError(e.message); }).then(function () { submit.disabled = false; });
  });

  form.elements.nome.addEventListener("input", function () { this.classList.remove("input--error"); });

  Segmenta.session.require("admin").then(function () {
    load();
    loadManagers().catch(function (e) { setError(e.message); });
  });
})();
