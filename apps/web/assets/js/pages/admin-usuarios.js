/**
 * admin-usuarios.js — lista, cadastro (Edge Function admin-create-user),
 * edição de papéis e ativação/desativação (RPC admin_update_user).
 * O administrador nunca vê nem escolhe a senha: o convite chega por e-mail.
 */
(function () {
  "use strict";

  var form = document.getElementById("form-novo-usuario");
  var body = document.getElementById("users-body");
  var modal = document.getElementById("modal-novo-usuario");
  var errorBox = document.getElementById("nu-error");
  var listError = document.getElementById("users-error");
  var loading = document.getElementById("users-loading");
  var rolesModal = document.getElementById("modal-papeis");
  var rolesForm = document.getElementById("form-papeis");
  var rolesError = document.getElementById("papeis-error");
  if (!form || !body || !modal) return;

  var repo = Segmenta.repo;
  var me = null;
  var users = [];
  var editing = null;

  function setText(box, message) { box.hidden = !message; box.textContent = message || ""; }

  function cell(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function actionButton(label, className, action) {
    var button = cell("button", "btn btn--sm " + className, label);
    button.type = "button";
    button.setAttribute("data-action", action);
    return button;
  }

  function buildRow(user) {
    var isMe = me && user.id === me.id;
    var row = document.createElement("tr");
    row.setAttribute("data-id", user.id);

    var identity = cell("td");
    var name = cell("span", "table__primary", user.name);
    if (isMe) name.appendChild(cell("span", "table__primary-note", " (você)"));
    identity.appendChild(name);
    identity.appendChild(cell("span", "table__secondary", user.email));

    var institution = cell("td", user.institution ? "" : "text-muted", user.institution || "—");
    var roles = cell("td", "", (user.roles || []).map(function (r) { return repo.ROLE_LABEL[r] || r; }).join(", "));

    var status = cell("td");
    status.appendChild(cell("span", "status" + (user.is_active ? "" : " status--inactive"), user.is_active ? "Ativo" : "Inativo"));

    var actions = cell("td");
    var wrap = cell("div", "table__actions");
    if (!isMe) {
      wrap.appendChild(user.is_active
        ? actionButton("Desativar", "btn--danger-text", "deactivate")
        : actionButton("Reativar", "btn--outline", "activate"));
    }
    wrap.appendChild(actionButton("Editar papéis", "btn--outline", "roles"));
    actions.appendChild(wrap);

    [identity, institution, roles, status, actions].forEach(function (td) { row.appendChild(td); });
    return row;
  }

  function render() {
    body.innerHTML = "";
    users.forEach(function (u) { body.appendChild(buildRow(u)); });
  }

  function load() {
    setText(listError, "");
    loading.hidden = false;
    return repo.listUsers().then(function (list) {
      users = list;
      render();
    }, function (e) { setText(listError, e.message); }).then(function () { loading.hidden = true; });
  }

  function checkedRoles(scope) {
    return Array.prototype.map.call(scope.querySelectorAll('input[name="papeis"]:checked'), function (i) { return i.value; });
  }

  // --- cadastro -------------------------------------------------------------

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var name = form.elements.nome.value.trim();
    var email = form.elements.email.value.trim();
    var institution = form.elements.instituicao.value.trim();
    var roles = checkedRoles(form);

    if (name.length < 2) return setText(errorBox, "Informe o nome completo.");
    if (!email || !form.elements.email.validity.valid) return setText(errorBox, "Informe um e-mail institucional válido.");
    if (!roles.length) return setText(errorBox, "Selecione ao menos um papel.");
    setText(errorBox, "");

    var submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    repo.createUser({ name: name, email: email, institution: institution, roles: roles }).then(function (res) {
      Modal.close(modal);
      Toast.show(res.invite_sent
        ? { title: "Usuário cadastrado", message: "Convite enviado para " + email + "." }
        : { title: "Usuário cadastrado", message: "O convite não pôde ser enviado. Use “Esqueci a senha” com " + email + "." });
      return load();
    }, function (e) { setText(errorBox, e.message); }).then(function () { submit.disabled = false; });
  });

  modal.addEventListener("modal:close", function () {
    form.reset();
    form.querySelector('input[value="avaliador"]').checked = true;
    setText(errorBox, "");
  });

  // --- ações na tabela ------------------------------------------------------

  function find(row) {
    var id = row.getAttribute("data-id");
    return users.filter(function (u) { return u.id === id; })[0];
  }

  body.addEventListener("click", function (event) {
    var button = event.target.closest("[data-action]");
    if (!button) return;
    var user = find(button.closest("tr"));
    if (!user) return;
    var action = button.getAttribute("data-action");

    if (action === "roles") {
      editing = user;
      document.getElementById("papeis-user").textContent = user.name + " · " + user.email;
      Array.prototype.forEach.call(rolesForm.querySelectorAll('input[name="papeis"]'), function (i) {
        i.checked = user.roles.indexOf(i.value) >= 0;
      });
      setText(rolesError, "");
      Modal.open("modal-papeis");
      return;
    }

    var activate = action === "activate";
    button.disabled = true;
    repo.updateUser(user.id, { isActive: activate }).then(function () {
      Toast.show({ title: activate ? "Usuário reativado" : "Usuário desativado", message: user.name });
      return load();
    }, function (e) {
      button.disabled = false;
      Toast.show({ title: "Não foi possível alterar", message: e.message });
    });
  });

  rolesForm.addEventListener("submit", function (event) {
    event.preventDefault();
    var roles = checkedRoles(rolesForm);
    if (!roles.length) return setText(rolesError, "Selecione ao menos um papel.");
    if (editing.id === me.id && roles.indexOf("admin") < 0) {
      return setText(rolesError, "Você não pode remover seu próprio papel de administrador.");
    }
    var submit = rolesForm.querySelector('[type="submit"]');
    submit.disabled = true;
    repo.updateUser(editing.id, { roles: roles }).then(function () {
      Modal.close(rolesModal);
      Toast.show({ title: "Papéis atualizados", message: editing.name });
      return load();
    }, function (e) { setText(rolesError, e.message); }).then(function () { submit.disabled = false; });
  });

  Segmenta.session.require("admin").then(function (profile) {
    me = profile;
    load();
  });
})();
