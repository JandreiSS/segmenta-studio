/**
 * gestor-analises.js — resultados por lâmina, filtros, paginação e exportação.
 * Lê v_project_analyses (versão atual de cada análise) e registra EXPORTACAO no log.
 * Os avaliadores aparecem só pela letra (A, B, C): o gestor não vê quem é quem.
 */
(function () {
  "use strict";

  var PAGE_SIZE = 10;
  var els = {
    form: document.getElementById("analises-filters"),
    busca: document.getElementById("f-busca"),
    projeto: document.getElementById("f-projeto"),
    lote: document.getElementById("f-lote"),
    body: document.getElementById("analises-body"),
    empty: document.getElementById("analises-empty"),
    error: document.getElementById("analises-error"),
    info: document.getElementById("pagination-info"),
    controls: document.getElementById("pagination-controls")
  };
  if (!els.body) return;

  var g = Segmenta.gestor;
  var repo = Segmenta.repo;
  var project = null;
  var DATA = [];
  var filtered = [];
  var page = 1;
  var STATUS = { pendente: "Pendente", em_andamento: "Em andamento", finalizada: "Finalizada" };

  function norm(s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function when(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function pct(v) { return v === null || v === undefined ? "—" : Number(v).toFixed(1).replace(".", ",") + "%"; }
  function showError(m) { els.error.hidden = !m; els.error.textContent = m || ""; }

  // --- carga ---------------------------------------------------------------

  function load() {
    showError("");
    return Promise.all([
      repo.projectAnalyses(project.id), repo.projectImages(project.id),
      repo.batchProgress(project.id), repo.projectLabels(project.id)
    ]).then(function (r) {
      var images = {};
      r[1].forEach(function (i) { images[i.id] = i; });
      var batches = {};
      r[2].forEach(function (b) { batches[b.batch_id] = b; });
      var labels = {};
      r[3].forEach(function (l) { labels[l.key] = l; });
      var ids = repo.unique(r[1].map(function (i) { return i.id; }));
      return repo.imageVersions(ids).then(function (versions) {
        var latest = {};
        versions.forEach(function (v) {
          if (!latest[v.image_id] || latest[v.image_id].version_number < v.version_number) latest[v.image_id] = v;
        });
        DATA = r[0].map(function (a) {
          var img = images[a.image_id] || {};
          var batch = batches[a.batch_id] || {};
          var v = latest[a.image_id] || {};
          return {
            analysisId: a.analysis_id, imageId: a.image_id, imageCode: img.code || "—",
            batchId: a.batch_id, batchName: batch.code ? batch.code + " · " + batch.name : "—",
            blind: a.blind_code, status: a.status, ki: a.ki67_index,
            re: a.reagents_count, nr: a.non_reagents_count, saved: a.last_saved_at,
            marks: a.marks || [], observation: a.observation || "",
            versionId: v.id, width: v.width_px, height: v.height_px, labels: labels
          };
        }).sort(function (a, b) { return a.imageCode.localeCompare(b.imageCode) || String(a.blind).localeCompare(String(b.blind)); });
        fillBatches(r[2]);
        applyFilters();
      });
    }).catch(function (e) { showError(e.message); });
  }

  function fillBatches(batches) {
    els.lote.innerHTML = "";
    var first = document.createElement("option");
    first.value = "";
    first.textContent = "Todos os lotes";
    els.lote.appendChild(first);
    batches.forEach(function (b) {
      var o = document.createElement("option");
      o.value = b.batch_id;
      o.textContent = b.code + " · " + b.name;
      els.lote.appendChild(o);
    });
  }

  function applyFilters() {
    var q = norm(els.busca.value.trim());
    filtered = DATA.filter(function (d) {
      if (q && norm(d.imageCode + " " + d.blind).indexOf(q) === -1) return false;
      if (els.lote.value && d.batchId !== els.lote.value) return false;
      return true;
    });
    page = 1;
    render();
  }

  // --- exportação (formato de utils/ki67.ts) -----------------------------------

  function download(name, type, content) {
    var blob = new Blob([content], { type: type });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function csvCell(s) { return '"' + String(s).replace(/"/g, '""') + '"'; }

  function csv(rows) {
    var head = ["Lote", "Codigo_Imagem", "Avaliador_Anonimizado", "Reagentes_DAB", "Nao_Reagentes_HEM",
      "Total_Nucleos", "Indice_Ki67_Pct", "Status", "Data_Hora", "Observacoes"];
    var lines = rows.map(function (d) {
      var re = d.re || 0, nr = d.nr || 0;
      return [csvCell(d.batchName), csvCell(d.imageCode), csvCell("Avaliador " + d.blind), re, nr, re + nr,
        d.ki === null || d.ki === undefined ? "—" : Number(d.ki).toFixed(1),
        csvCell(STATUS[d.status] || d.status), csvCell(when(d.saved)), csvCell(d.observation)].join(";");
    });
    return [head.join(";")].concat(lines).join("\n");
  }

  /** Um arquivo LabelMe por análise. Coordenadas em pixels, a partir de % da imagem. */
  function labelme(d) {
    var w = d.width || 1, h = d.height || 1;
    var shapes = d.marks.map(function (m) {
      var role = d.labels[m.label] ? d.labels[m.label].index_role : "";
      var shape = "point", points = [];
      if (m.type === "box") {
        shape = "rectangle";
        var x1 = Math.round(m.x / 100 * w), y1 = Math.round(m.y / 100 * h);
        points = [[x1, y1], [x1 + Math.round((m.width || 5) / 100 * w), y1 + Math.round((m.height || 5) / 100 * h)]];
      } else if (m.type === "polygon" && m.points) {
        shape = "polygon";
        points = m.points.map(function (p) { return [Math.round(p.x / 100 * w), Math.round(p.y / 100 * h)]; });
      } else {
        points = [[Math.round(m.x / 100 * w), Math.round(m.y / 100 * h)]];
      }
      return {
        label: role === "positivo" ? "Ki67_Positive_DAB" : role === "negativo" ? "Ki67_Negative_Hematoxylin" : m.label,
        points: points, group_id: null, description: m.isAutoSuggested ? "auto_suggested" : "manual",
        shape_type: shape, flags: {}
      };
    });
    return { version: "5.2.1", flags: {}, shapes: shapes, imagePath: d.imageCode + ".jpg", imageData: null, imageHeight: h, imageWidth: w };
  }

  function logExport(kind, count) {
    repo.logEvent("EXPORTACAO", "export", { formato: kind, registros: count }, { projectId: project.id });
  }

  // --- tabela --------------------------------------------------------------

  function cell(text, cls) {
    var td = document.createElement("td");
    if (cls) td.className = cls;
    td.textContent = text;
    return td;
  }

  function render() {
    var pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    page = Math.min(page, pages);
    var slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    els.body.innerHTML = "";
    var thumbs = [];
    slice.forEach(function (d) {
      var tr = document.createElement("tr");
      var tdL = document.createElement("td");
      var wrap = g.el("div", "slide-cell");
      var img = g.el("img", "thumb");
      img.src = "../assets/img/slide-sample.svg";
      img.alt = "";
      wrap.appendChild(img);
      wrap.appendChild(g.el("span", "table__primary", d.imageCode));
      tdL.appendChild(wrap);
      tr.appendChild(tdL);
      if (d.versionId) thumbs.push({ id: d.versionId, img: img });

      tr.appendChild(cell("Análise " + d.blind));
      tr.appendChild(cell(pct(d.ki), "num"));
      tr.appendChild(cell(d.re === null || d.re === undefined ? "—" : d.re, "num"));
      tr.appendChild(cell(d.nr === null || d.nr === undefined ? "—" : d.nr, "num"));

      var tdS = document.createElement("td");
      tdS.appendChild(g.el("span", "status" + (d.status === "finalizada" ? "" : " status--inactive"), STATUS[d.status] || d.status));
      tr.appendChild(tdS);
      tr.appendChild(cell(when(d.saved)));
      var has = d.marks.length > 0;
      tr.appendChild(cell(has ? "Disponível" : "Indisponível"));

      var tdE = document.createElement("td");
      var b = g.el("button", "link-action", "Exportar");
      b.type = "button";
      b.disabled = !has;
      b.addEventListener("click", function () {
        download(d.imageCode + "-" + d.blind + ".json", "application/json", JSON.stringify(labelme(d), null, 2));
        logExport("labelme", 1);
      });
      tdE.appendChild(b);
      tr.appendChild(tdE);
      els.body.appendChild(tr);
    });

    // Miniaturas: URLs assinadas de 5 minutos, só das linhas visíveis.
    if (thumbs.length) {
      repo.imageUrls(thumbs.map(function (t) { return t.id; })).then(function (urls) {
        thumbs.forEach(function (t) { if (urls[t.id]) t.img.src = urls[t.id]; });
      }).catch(function () { /* mantém a imagem padrão */ });
    }

    els.empty.hidden = filtered.length > 0;
    els.info.textContent = "Página " + page + " de " + pages + " · " + filtered.length + " análise(s)";
    els.controls.innerHTML = "";
    function btn(label, target, opts) {
      var o = opts || {};
      var el = g.el("button", "pagination__btn" + (o.wide ? " pagination__btn--wide" : ""), label);
      el.type = "button";
      if (o.disabled) el.disabled = true;
      if (o.current) el.setAttribute("aria-current", "page");
      el.addEventListener("click", function () { page = target; render(); });
      els.controls.appendChild(el);
    }
    btn("Anterior", page - 1, { wide: true, disabled: page === 1 });
    for (var p = 1; p <= pages; p++) btn(String(p), p, { current: p === page });
    btn("Próxima", page + 1, { wide: true, disabled: page === pages });
  }

  els.form.addEventListener("submit", function (e) { e.preventDefault(); });
  els.form.addEventListener("input", applyFilters);
  els.form.addEventListener("change", applyFilters);

  document.getElementById("export-csv").addEventListener("click", function () {
    download("analises.csv", "text/csv;charset=utf-8", "﻿" + csv(filtered));
    logExport("csv", filtered.length);
    Toast.show({ title: "Exportação concluída", message: filtered.length + " análises exportadas em CSV." });
  });
  document.getElementById("export-json").addEventListener("click", function () {
    var withMarks = filtered.filter(function (d) { return d.marks.length; });
    download("analises-labelme.json", "application/json", JSON.stringify(withMarks.map(labelme), null, 2));
    logExport("labelme", withMarks.length);
    Toast.show({ title: "Exportação concluída", message: withMarks.length + " análise(s) em LabelMe JSON." });
  });

  Segmenta.session.require("gestor").then(function (me) {
    return g.pickProject(els.projeto, me.id, function (p) { project = p; load(); }).then(function (p) {
      if (!p) { showError("Você ainda não gerencia nenhum projeto."); return; }
      project = p;
      return load();
    });
  }).catch(function (e) { showError(e.message); });
})();
