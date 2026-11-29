/**
 * validador-comparacao.js — comparação cega das análises de uma imagem e
 * registro do resultado (RPCs get_comparison e submit_validation).
 * As análises chegam só pela letra (A, B, C…). Contagens e Δ p.p. vêm do banco;
 * concordância espacial e ICC são calculados aqui e enviados junto ao resultado.
 */
(function () {
  "use strict";

  var content = document.getElementById("cmp-content");
  if (!content) return;

  var repo = Segmenta.repo;
  var M = Segmenta.metrics;
  var imageId = new URLSearchParams(location.search).get("id");
  if (!imageId) { Segmenta.session.go("validador/fila.html"); return; }

  var $ = function (id) { return document.getElementById(id); };
  var COLORS = ["#2563eb", "#ea580c", "#7c3aed", "#0d9488", "#db2777", "#ca8a04"];
  var TOLERANCE = 3.5;
  var state = null;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function pct(v) { return v === null || v === undefined ? "—" : Number(v).toFixed(1).replace(".", ",") + "%"; }
  function dec(v) { return String(v).replace(".", ","); }
  function showError(m) { $("cmp-error").hidden = !m; $("cmp-error").textContent = m || ""; }

  function spatialAverage(analyses) {
    var sum = 0, pairs = 0;
    for (var i = 0; i < analyses.length; i++) {
      for (var j = i + 1; j < analyses.length; j++) {
        sum += M.spatialCoincidence(analyses[i].marks || [], analyses[j].marks || [], TOLERANCE);
        pairs++;
      }
    }
    return pairs ? Math.round(sum / pairs * 10) / 10 : 0;
  }

  function renderSummary(d) {
    var idx = d.analyses.map(function (a) { return a.ki67_index; }).filter(function (v) { return v !== null; }).map(Number);
    var m = M.interObserver(idx);
    var spatial = spatialAverage(d.analyses);
    state = { idx: idx, m: m, spatial: spatial };
    $("sum-delta").textContent = "Δ " + dec(d.metrics && d.metrics.delta_pp !== null && d.metrics.delta_pp !== undefined ? Number(d.metrics.delta_pp).toFixed(1) : m.deltaPP) + " p.p.";
    $("sum-delta-note").textContent = m.deltaPP <= 5 ? "Dentro do limite" : "Acima de 5 p.p.";
    $("sum-spatial").textContent = d.analyses.length > 1 ? Math.round(spatial) + "%" : "—";
    $("sum-icc").textContent = dec(m.icc);
    $("sum-icc-note").textContent = M.iccLabel(m.icc);
  }

  function renderAnalyses(d, url) {
    var grid = $("analysis-grid");
    grid.textContent = "";
    d.analyses.forEach(function (a) {
      var art = el("article", "analysis");
      art.appendChild(el("h3", "analysis__title", "Análise " + a.blind_code));
      var thumb = el("div", "analysis__thumb");
      var img = el("img");
      img.src = url || "../assets/img/slide-sample.svg";
      img.alt = "Miniatura da lâmina na Análise " + a.blind_code;
      thumb.appendChild(img);
      art.appendChild(thumb);
      var dl = el("dl", "analysis__data");
      [["Ki-67", pct(a.ki67_index), "analysis__main"], ["Reagentes", a.reagents, ""], ["Não reagentes", a.non_reagents, ""],
       ["Núcleos marcados", (a.reagents || 0) + (a.non_reagents || 0), ""]].forEach(function (r) {
        var div = el("div");
        div.appendChild(el("dt", null, r[0]));
        div.appendChild(el("dd", r[2], String(r[1])));
        dl.appendChild(div);
      });
      art.appendChild(dl);
      if (a.observation) art.appendChild(el("p", "text-muted", a.observation));
      grid.appendChild(art);
    });
  }

  function dot(m, color, extra) {
    var s = el("span", "overlay__dot" + (extra ? " " + extra : ""));
    s.style.left = m.x + "%";
    s.style.top = m.y + "%";
    s.style.background = color;
    return s;
  }

  function renderOverlay(d, url) {
    var overlay = $("overlay");
    var img = $("overlay-img");
    if (d.image.width && d.image.height) {
      overlay.style.height = "auto";
      overlay.style.aspectRatio = d.image.width + " / " + d.image.height;
      img.style.objectFit = "fill";
    }
    if (url) img.src = url;
    Array.prototype.slice.call(overlay.querySelectorAll(".overlay__pts")).forEach(function (n) { n.remove(); });
    var toggles = $("layer-toggles");
    toggles.textContent = "";
    var layers = {};

    function addLayer(key, label, on) {
      var layer = el("div", "overlay__pts");
      layer.hidden = !on;
      layer.setAttribute("aria-hidden", "true");
      overlay.appendChild(layer);
      layers[key] = layer;
      var b = el("button", "toggle", label);
      b.type = "button";
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.addEventListener("click", function () {
        var now = b.getAttribute("aria-pressed") !== "true";
        b.setAttribute("aria-pressed", now ? "true" : "false");
        layer.hidden = !now;
      });
      toggles.appendChild(b);
    }

    d.analyses.forEach(function (a, i) {
      addLayer(a.blind_code, "Anotações " + a.blind_code, false);
      (a.marks || []).forEach(function (m) {
        if (m.type !== "polygon") layers[a.blind_code].appendChild(dot(m, COLORS[i % COLORS.length]));
      });
    });

    // Divergência: marcação sem par (mesmo rótulo, até 3,5%) em alguma das outras análises
    addLayer("mapa", "Mapa de divergência", true);
    var total = 0, unmatched = 0;
    d.analyses.forEach(function (a, i) {
      (a.marks || []).forEach(function (m) {
        if (m.type === "polygon") return;
        total++;
        var others = d.analyses.filter(function (_, j) { return j !== i; });
        var ok = others.every(function (o) {
          return (o.marks || []).some(function (x) { return x.label === m.label && Math.hypot(x.x - m.x, x.y - m.y) <= TOLERANCE; });
        });
        if (!ok && others.length) { unmatched++; layers.mapa.appendChild(dot(m, "transparent", "overlay__dot--diverge")); }
      });
    });
    $("legend-text").textContent = d.analyses.length > 1
      ? "Círculos vermelhos: marcações sem par nas outras análises (" + unmatched + " de " + total + "). Concordância média: " + Math.round(state.spatial) + "%."
      : "Só há uma análise finalizada; não há o que comparar.";
  }

  function renderResult(d) {
    var r = d.result;
    var frozen = $("result-frozen"), form = $("form-validar");
    if (r) {
      form.hidden = true;
      frozen.hidden = false;
      var grid = $("result-grid");
      grid.textContent = "";
      [["Ki-67 validado", pct(r.consensus_ki67)],
       ["Tipo", r.kind === "escolha" ? "Análise " + (r.adopted_blind_code || "") + " adotada" : "Consenso"],
       ["Divergência máxima", "Δ " + dec(r.divergence_delta_pp === null ? "—" : Number(r.divergence_delta_pp).toFixed(1)) + " p.p."],
       ["Concordância espacial", r.spatial_agreement_pct === null || r.spatial_agreement_pct === undefined ? "—" : Math.round(r.spatial_agreement_pct) + "%"],
       ["ICC estimado", r.icc_score === null || r.icc_score === undefined ? "—" : dec(r.icc_score)]].forEach(function (x) {
        var div = el("div");
        div.appendChild(el("dt", null, x[0]));
        div.appendChild(el("dd", null, x[1]));
        grid.appendChild(div);
      });
      $("result-justification").textContent = "Justificativa: " + (r.justification || "");
      $("result-title").textContent = "Resultado validado";
      return;
    }
    frozen.hidden = true;
    form.hidden = false;
    $("result-title").textContent = "Validação";
    var select = $("adopt");
    select.textContent = "";
    d.analyses.forEach(function (a) {
      var o = el("option", null, "Análise " + a.blind_code + " · " + pct(a.ki67_index));
      o.value = a.blind_code;
      select.appendChild(o);
    });
  }

  // --- formulário ---------------------------------------------------------------

  var form = $("form-validar");
  form.addEventListener("change", function (e) {
    if (e.target.name !== "kind") return;
    var consensus = form.elements.kind.value === "consenso";
    $("field-adopt").hidden = consensus;
    $("field-consensus").hidden = !consensus;
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var err = $("validar-error");
    err.hidden = true;
    var kind = form.elements.kind.value;
    var justification = form.elements.justification.value.trim();
    var ki = parseFloat(form.elements.consensus.value);
    if (justification.length < 10) { err.hidden = false; err.textContent = "A justificativa técnica precisa ter ao menos 10 caracteres."; return; }
    if (kind === "consenso" && !(ki >= 0 && ki <= 100)) { err.hidden = false; err.textContent = "Informe um Ki-67 entre 0 e 100."; return; }

    var btn = $("validar-submit");
    btn.disabled = true;
    repo.submitValidation({
      imageId: imageId, justification: justification,
      adoptedBlindCode: kind === "escolha" ? form.elements.adopt.value : null,
      consensusKi67: ki,
      metrics: { icc_score: state.m.icc, spatial_agreement_pct: state.spatial }
    }).then(function () {
      Toast.show({ title: "Validação registrada", message: "O resultado foi congelado e não pode mais ser alterado." });
      return load();
    }, function (ex) { err.hidden = false; err.textContent = ex.message; }).then(function () { btn.disabled = false; });
  });

  // --- carga --------------------------------------------------------------------

  function load() {
    showError("");
    return repo.comparison(imageId).then(function (d) {
      $("cmp-title").textContent = d.image.code;
      document.title = "Comparação " + d.image.code + " · Segmenta Studio";
      content.hidden = false;
      renderSummary(d);
      renderAnalyses(d, null);
      renderOverlay(d, null);
      renderResult(d);
      if (d.image.image_version_id) {
        repo.imageUrls([d.image.image_version_id]).then(function (urls) {
          var url = urls[d.image.image_version_id];
          if (url) { renderAnalyses(d, url); renderOverlay(d, url); }
        }).catch(function () { /* mantém a imagem padrão */ });
      }
    }, function (e) {
      $("cmp-title").textContent = "Comparação indisponível";
      content.hidden = true;
      showError(e.message);
    });
  }

  Segmenta.session.require("validador").then(load);
})();
