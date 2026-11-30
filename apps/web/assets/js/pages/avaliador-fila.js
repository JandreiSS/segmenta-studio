/**
 * avaliador-fila.js — fila do avaliador (view v_my_analyses).
 * Pendentes = pendente ou em andamento; Avaliadas = finalizada.
 */
(function () {
  "use strict";

  var list = document.getElementById("queue-list");
  if (!list) return;

  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  var search = document.getElementById("queue-search");
  var lot = document.getElementById("queue-lot");
  var empty = document.getElementById("queue-empty");
  var errorBox = document.getElementById("queue-error");
  var panel = document.getElementById("queue-panel");
  var filter = "pendente";
  var items = [];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ago(iso) {
    if (!iso) return "—";
    var min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 1) return "agora há pouco";
    if (min < 60) return "há " + min + " min";
    if (min < 1440) return "há " + Math.round(min / 60) + " h";
    var d = new Date(iso);
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  function build(a) {
    var done = a.status === "finalizada";
    var li = el("li");
    li.setAttribute("data-status", done ? "avaliada" : "pendente");
    li.setAttribute("data-lot", a.batch_code);
    li.setAttribute("data-code", a.image_code + " " + a.batch_name);
    var card = el("article", "slide-card");

    var thumb = el("div", "slide-card__thumb");
    thumb.setAttribute("aria-hidden", "true");
    var img = el("img");
    img.src = "../assets/img/slide-sample.svg";
    img.alt = "";
    thumb.appendChild(img);
    card.appendChild(thumb);

    var main = el("div", "slide-card__main");
    main.appendChild(el("h2", "slide-card__code", a.image_code));
    main.appendChild(el("p", "slide-card__project", a.batch_name));
    card.appendChild(main);

    var started = a.current_version > 0;
    card.appendChild(el("span", "badge " + (done ? "badge--done" : started ? "badge--progress" : "badge--pending"),
      done ? "Finalizada" : started ? "Em andamento" : "Pendente"));

    var nuclei = (a.reagents_count || 0) + (a.non_reagents_count || 0);
    [["Núcleos anotados", started ? nuclei : "—"], ["Último salvamento", ago(a.last_saved_at)]].forEach(function (m) {
      var dl = el("dl", "slide-card__meta");
      dl.appendChild(el("dt", null, m[0]));
      dl.appendChild(el("dd", null, String(m[1])));
      card.appendChild(dl);
    });

    var link = el("a", "btn slide-card__action " + (done ? "btn--outline" : "btn--primary"),
      done ? "Ver análise" : started ? "Continuar anotação" : "Iniciar anotação");
    link.href = "anotacao.html?id=" + encodeURIComponent(a.analysis_id);
    card.appendChild(link);
    li.appendChild(card);
    return li;
  }

  function apply() {
    var term = search.value.trim().toLowerCase();
    var visible = 0;
    Array.prototype.forEach.call(list.children, function (li) {
      var ok = li.getAttribute("data-status") === filter &&
        (!lot.value || li.getAttribute("data-lot") === lot.value) &&
        (!term || (li.getAttribute("data-code") + " " + li.getAttribute("data-lot")).toLowerCase().indexOf(term) !== -1);
      li.hidden = !ok;
      if (ok) visible++;
    });
    empty.hidden = visible !== 0;
  }

  function select(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
    });
    filter = tab.getAttribute("data-filter");
    panel.setAttribute("aria-labelledby", tab.id);
    apply();
  }

  tabs.forEach(function (tab, i) {
    tab.addEventListener("click", function () { select(tab); });
    tab.addEventListener("keydown", function (e) {
      var next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      if (next) { e.preventDefault(); next.focus(); select(next); }
    });
  });
  search.addEventListener("input", apply);
  lot.addEventListener("change", apply);

  Segmenta.session.require("avaliador").then(function () {
    return Segmenta.repo.myAnalyses();
  }).then(function (rows) {
    items = rows.sort(function (a, b) { return a.image_code.localeCompare(b.image_code); });
    var lots = {};
    var pend = 0, aval = 0;
    items.forEach(function (a) {
      lots[a.batch_code] = true;
      if (a.status === "finalizada") aval++; else pend++;
      list.appendChild(build(a));
    });
    Object.keys(lots).sort().forEach(function (code) {
      var o = el("option", null, code);
      o.value = code;
      lot.appendChild(o);
    });
    document.getElementById("count-pendentes").textContent = pend;
    document.getElementById("count-avaliadas").textContent = aval;
    apply();

    // Miniaturas (URL assinada de 5 min) das imagens visíveis
    var ids = {};
    Segmenta.repo.imageVersions(items.map(function (a) { return a.image_id; })).then(function (versions) {
      var byImage = {};
      versions.forEach(function (v) {
        if (!byImage[v.image_id] || byImage[v.image_id].version_number < v.version_number) byImage[v.image_id] = v;
      });
      return Segmenta.repo.imageUrls(Object.keys(byImage).map(function (k) { return byImage[k].id; })).then(function (urls) {
        Array.prototype.forEach.call(list.children, function (li, idx) {
          var v = byImage[items[idx].image_id];
          var img = li.querySelector("img");
          if (v && urls[v.id] && img) img.src = urls[v.id];
        });
      });
    }).catch(function () { /* mantém a imagem padrão */ });
  }).catch(function (e) {
    errorBox.hidden = false;
    errorBox.textContent = e.message;
  });
})();
