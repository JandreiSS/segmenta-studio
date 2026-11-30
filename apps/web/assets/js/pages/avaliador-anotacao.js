/**
 * avaliador-anotacao.js — anotação de núcleos Ki-67 de uma análise.
 *
 * Ciclo: open_analysis → marcar (pontos) → salvar (autosave / manual) → finalizar.
 * Cada salvamento cria uma versão nova no banco (nada é sobrescrito) e informa a
 * versão em que se baseia; se outro aparelho salvou antes, o banco devolve
 * VERSION_CONFLICT e a tela pede para recarregar. Contagens e índice Ki-67 são
 * recalculados no servidor; os números da tela são só uma prévia.
 * Ferramentas de retângulo e polígono ainda não existem nesta versão web, mas
 * marcações dessas formas já gravadas são preservadas e contadas.
 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $("canvas");
  if (!canvas) return;

  var repo = Segmenta.repo;
  var AUTOSAVE_MS = 30000;
  var analysisId = new URLSearchParams(location.search).get("id");
  if (!analysisId) { Segmenta.session.go("avaliador/fila.html"); return; }

  var layer = $("markers");
  var stateBadge = $("save-state");
  var undoBtn = $("btn-undo");
  var redoBtn = $("btn-redo");
  var errorBox = $("annot-error");

  var data = null;         // resposta de open_analysis
  var labels = [];
  var marks = [];
  var undoStack = [];
  var redoStack = [];
  var tool = "select";
  var current = null;      // chave do rótulo ativo
  var base = 0;            // versão em que as marcações atuais se baseiam
  var dirty = false;
  var saving = false;
  var blocked = false;     // conflito de versão ou somente leitura
  var timer = null;

  function showError(message) { errorBox.hidden = !message; errorBox.textContent = message || ""; }
  function labelBy(key) { return labels.filter(function (l) { return l.key === key; })[0]; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmt(iso) {
    var d = new Date(iso);
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function pct(v) { return v === null || v === undefined ? "—" : Number(v).toFixed(1).replace(".", ",") + "%"; }

  // --- contagem (prévia; o banco recalcula) -----------------------------------

  function counts() {
    var r = 0, n = 0, per = {};
    marks.forEach(function (m) {
      var l = labelBy(m.label);
      per[m.label] = (per[m.label] || 0) + 1;
      if (l && l.index_role === "positivo") r++;
      else if (l && l.index_role === "negativo") n++;
    });
    var total = r + n;
    return { r: r, n: n, t: total, ki: total ? Math.round(r / total * 1000) / 10 : null, per: per };
  }

  // --- estado de salvamento ---------------------------------------------------

  function setState(kind) {
    var map = { saved: ["Salvo", "badge--saved"], dirty: ["Não salvo", "badge--dirty"], saving: ["Salvando…", "badge--dirty"],
      ro: ["Somente leitura", "badge--saved"], conflict: ["Conflito", "badge--dirty"] };
    stateBadge.textContent = map[kind][0];
    stateBadge.classList.remove("badge--saved", "badge--dirty");
    stateBadge.classList.add(map[kind][1]);
  }

  function markDirty() {
    if (blocked) return;
    dirty = true;
    setState("dirty");
    clearTimeout(timer);
    timer = setTimeout(function () { save("autosave", true); }, AUTOSAVE_MS);
  }

  /** Salva a versão atual. Resolve true se gravou (ou não havia nada a gravar). */
  function save(kind, quiet) {
    clearTimeout(timer);
    if (blocked || saving) return Promise.resolve(false);
    if (!dirty && quiet) return Promise.resolve(true);
    saving = true;
    setState("saving");
    return repo.saveVersion(analysisId, base, marks, $("obs").value, kind === "manual" ? "manual" : "autosave").then(function (res) {
      saving = false;
      if (res && res.ok) {
        base = res.version_number;
        dirty = false;
        setState("saved");
        if (!quiet) Toast.show({ title: "Versão salva", message: "Versão " + res.version_number + " adicionada ao histórico." });
        loadHistory();
        return true;
      }
      return failed(res);
    }, function (e) {
      saving = false;
      setState("dirty");
      showError(e.code === "NETWORK" ? "Sem conexão: suas marcações continuam na tela. Tentaremos salvar de novo." : e.message);
      timer = setTimeout(function () { save(kind, true); }, AUTOSAVE_MS);
      return false;
    });
  }

  function failed(res) {
    if (res && res.error === "VERSION_CONFLICT") {
      blocked = true;
      setState("conflict");
      showError("Outro dispositivo salvou uma versão mais nova (versão " + res.current_version + "). Recarregue a página para continuar de lá.");
    } else {
      setState("dirty");
      showError("Não foi possível salvar: " + ((res && res.error) || "erro desconhecido") + ".");
    }
    return false;
  }

  // --- desenho ----------------------------------------------------------------

  function renderLabels() {
    var box = $("labels");
    box.textContent = "";
    var c = counts();
    labels.forEach(function (l) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "label-option";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", l.key === current ? "true" : "false");
      b.setAttribute("data-label", l.key);
      var dot = document.createElement("span");
      dot.className = "label-option__dot";
      dot.setAttribute("aria-hidden", "true");
      dot.style.background = l.color;
      var name = document.createElement("span");
      name.className = "label-option__name";
      name.textContent = l.name;
      var count = document.createElement("span");
      count.className = "label-option__count";
      count.textContent = c.per[l.key] || 0;
      b.appendChild(dot); b.appendChild(name); b.appendChild(count);
      b.addEventListener("click", function () { current = l.key; renderLabels(); });
      box.appendChild(b);
    });
  }

  function render() {
    var c = counts();
    $("count-total").textContent = c.t;
    undoBtn.disabled = blocked || !undoStack.length;
    redoBtn.disabled = blocked || !redoStack.length;
    renderLabels();

    layer.textContent = "";
    marks.forEach(function (m) {
      var l = labelBy(m.label);
      var el = document.createElement("span");
      el.className = "marker";
      el.style.background = l ? l.color : "#999";
      el.style.left = m.x + "%";
      el.style.top = m.y + "%";
      if (m.type === "box") {
        el.style.width = (m.width || 1) + "%";
        el.style.height = (m.height || 1) + "%";
        el.style.background = "transparent";
        el.style.border = "2px " + (m.isAutoSuggested ? "dashed " : "solid ") + (l ? l.color : "#999");
        el.style.borderRadius = "2px";
        el.style.transform = "none";
      } else if (m.type === "polygon") {
        return; // polígonos são preservados e contados, mas ainda não desenhados
      } else if (m.isAutoSuggested) {
        el.style.outline = "2px dashed #fff";
      }
      layer.appendChild(el);
    });
  }

  function apply(op) {
    if (op.type === "add") op.marks.forEach(function (m) { marks.push(m); });
    else marks = marks.filter(function (m) { return op.marks.indexOf(m) < 0; });
  }
  function revert(op) {
    if (op.type === "add") marks = marks.filter(function (m) { return op.marks.indexOf(m) < 0; });
    else op.marks.forEach(function (m) { marks.push(m); });
  }
  function run(op) {
    apply(op);
    undoStack.push(op);
    redoStack = [];
    markDirty();
    render();
  }

  // --- interação ----------------------------------------------------------------

  var toolBtns = document.querySelectorAll("[data-tool]");
  Array.prototype.forEach.call(toolBtns, function (b) {
    b.addEventListener("click", function () {
      tool = b.getAttribute("data-tool");
      Array.prototype.forEach.call(toolBtns, function (o) { o.setAttribute("aria-pressed", o === b ? "true" : "false"); });
      canvas.classList.toggle("viewer__canvas--point", tool === "point");
    });
  });

  canvas.addEventListener("click", function (e) {
    if (blocked || !data) return;
    var box = canvas.getBoundingClientRect();
    var x = ((e.clientX - box.left) / box.width) * 100;
    var y = ((e.clientY - box.top) / box.height) * 100;
    if (tool === "point") {
      if (!current) return;
      run({ type: "add", marks: [{
        id: repo.uuid(), type: "point", label: current, isAutoSuggested: false, origin: "manual",
        x: +x.toFixed(2), y: +y.toFixed(2), createdAt: new Date().toISOString()
      }] });
    } else if (tool === "select") {
      // Selecionar = remover a marcação mais próxima (até 1,5% da imagem); dá para desfazer.
      var best = null, dist = 1.5;
      marks.forEach(function (m) {
        if (m.type === "polygon") return;
        var d = Math.hypot(m.x - x, m.y - y);
        if (d < dist) { dist = d; best = m; }
      });
      if (best) run({ type: "del", marks: [best] });
    }
  });

  undoBtn.addEventListener("click", function () {
    var op = undoStack.pop();
    if (!op) return;
    revert(op); redoStack.push(op); markDirty(); render();
  });
  redoBtn.addEventListener("click", function () {
    var op = redoStack.pop();
    if (!op) return;
    apply(op); undoStack.push(op); markDirty(); render();
  });

  function toggle(btn, fn) {
    btn.addEventListener("click", function () {
      var on = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      fn(on);
    });
  }
  toggle($("btn-grid"), function (on) { $("grid").hidden = !on; });
  toggle($("btn-bg"), function (on) { $("stage").classList.toggle("viewer__stage--light", on); });

  $("obs").addEventListener("input", markDirty);
  $("btn-save").addEventListener("click", function () { showError(""); save("manual", false); });

  // --- finalizar ----------------------------------------------------------------

  $("btn-finish").addEventListener("click", function () {
    var c = counts();
    $("finalizar-sub").textContent = data.image.code + " · versão final " + (base + 1);
    $("sum-ki").textContent = pct(c.ki);
    $("sum-r").textContent = c.r;
    $("sum-n").textContent = c.n;
    $("sum-t").textContent = c.t;
    Modal.open("modal-finalizar");
  });

  $("btn-confirm-finish").addEventListener("click", function () {
    var btn = $("btn-confirm-finish");
    btn.disabled = true;
    clearTimeout(timer);
    repo.finalizeAnalysis(analysisId, base, marks, $("obs").value).then(function (res) {
      if (res && res.ok) {
        dirty = false;
        Modal.close("modal-finalizar");
        Toast.show({ title: "Análise enviada", message: "A análise de " + data.image.code + " foi finalizada." });
        setTimeout(function () { Segmenta.session.go("avaliador/fila.html"); }, 1200);
        return;
      }
      Modal.close("modal-finalizar");
      failed(res);
    }, function (e) { Modal.close("modal-finalizar"); showError(e.message); }).then(function () { btn.disabled = false; });
  });

  // --- histórico ----------------------------------------------------------------

  var versions = [];

  function renderVersions() {
    var mini = $("mini-history"), full = $("version-list");
    mini.textContent = "";
    full.textContent = "";
    versions.forEach(function (v, i) {
      var ki = pct(v.ki67_index);
      var li = document.createElement("li");
      li.className = "mini-history__item";
      var left = document.createElement("span");
      var strong = document.createElement("strong");
      strong.textContent = "Versão " + v.version_number;
      left.appendChild(strong);
      left.appendChild(document.createTextNode(" · " + ki));
      var right = document.createElement("span");
      right.className = "text-muted";
      right.textContent = fmt(v.created_at);
      li.appendChild(left); li.appendChild(right);
      if (i < 3) mini.appendChild(li);

      var item = document.createElement("li");
      item.className = "version";
      item.innerHTML =
        '<div class="version__head"><h3 class="version__title"></h3>' + (i === 0 ? '<span class="badge badge--current">Atual</span>' : "") +
        '<span class="version__date"></span></div>' +
        '<dl class="version__stats"><div><dt>Ki-67</dt><dd></dd></div><div><dt>Reagentes</dt><dd></dd></div><div><dt>Não reagentes</dt><dd></dd></div></dl>' +
        '<div class="version__actions"></div>';
      item.querySelector(".version__title").textContent = "Versão " + v.version_number + (v.kind ? " · " + v.kind : "");
      item.querySelector(".version__date").textContent = fmt(v.created_at);
      var dds = item.querySelectorAll("dd");
      dds[0].textContent = ki;
      dds[1].textContent = v.reagents_count === null ? "—" : v.reagents_count;
      dds[2].textContent = v.non_reagents_count === null ? "—" : v.non_reagents_count;
      if (i !== 0 && !data.analysis.read_only) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn--outline btn--sm";
        b.textContent = "Restaurar";
        b.setAttribute("data-restore", v.version_number);
        item.querySelector(".version__actions").appendChild(b);
      }
      full.appendChild(item);
    });
  }

  function loadHistory() {
    return repo.history(analysisId).then(function (list) { versions = list; renderVersions(); }, function () {});
  }

  $("version-list").addEventListener("click", function (e) {
    var b = e.target.closest("[data-restore]");
    if (!b || blocked) return;
    b.disabled = true;
    var number = Number(b.getAttribute("data-restore"));
    repo.restoreVersion(analysisId, number, base).then(function (res) {
      if (res && res.ok) {
        Modal.close("modal-historico");
        Toast.show({ title: "Versão " + number + " restaurada", message: "Criada a versão " + res.version_number + " com o mesmo conteúdo." });
        return load();
      }
      b.disabled = false;
      Modal.close("modal-historico");
      failed(res);
    }, function (err) { b.disabled = false; showError(err.message); });
  });

  // --- carga --------------------------------------------------------------------

  function load() {
    showError("");
    return repo.openAnalysis(analysisId).then(function (res) {
      data = res;
      labels = res.labels || [];
      if (!current || !labelBy(current)) current = labels.length ? labels[0].key : null;
      var latest = res.latest_version;
      base = res.analysis.current_version;
      marks = latest && latest.marks ? latest.marks.slice() : [];
      if (!latest && res.pre_annotation && res.pre_annotation.length) {
        marks = res.pre_annotation.map(function (m) {
          m.isAutoSuggested = true;
          m.origin = m.origin || "pre_anotacao";
          return m;
        });
        dirty = false;
      }
      $("obs").value = latest ? latest.observation || "" : "";
      undoStack = []; redoStack = []; dirty = false; blocked = res.analysis.read_only;

      $("viewer-label").textContent = "Amostra " + res.image.code + " · Modo cego";
      $("historico-sub").textContent = "Amostra " + res.image.code + " · cada versão preserva as marcações salvas.";
      document.title = "Anotação " + res.image.code + " · Segmenta Studio";
      setState(blocked ? "ro" : "saved");
      if (blocked) {
        $("obs").disabled = true;
        $("btn-save").disabled = true;
        $("btn-finish").disabled = true;
        showError(res.analysis.status === "finalizada" ? "Esta análise já foi finalizada e não pode ser editada." : "O projeto não está ativo.");
      }
      render();

      var img = canvas.querySelector(".viewer__image");
      if (res.image.image_version_id) {
        repo.imageUrls([res.image.image_version_id]).then(function (urls) {
          if (urls[res.image.image_version_id]) img.src = urls[res.image.image_version_id];
        }).catch(function () { showError("Não foi possível carregar a imagem. Recarregue a página."); });
      }
      return loadHistory();
    }).catch(function (e) {
      setState("conflict");
      stateBadge.textContent = "Erro";
      blocked = true;
      showError(e.message);
    });
  }

  window.addEventListener("beforeunload", function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  Segmenta.session.require("avaliador").then(load);
})();
