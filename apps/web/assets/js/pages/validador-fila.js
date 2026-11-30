/**
 * validador-fila.js — imagens com as N análises finalizadas (RPC validation_queue).
 * A fila já exclui imagens que o próprio usuário anotou (RN-08).
 * Só os índices finais aparecem, sem dizer de quem é cada um.
 */
(function () {
  "use strict";

  var input = document.getElementById("fila-busca");
  var list = document.getElementById("fila-lista");
  var empty = document.getElementById("fila-vazio");
  var errorBox = document.getElementById("fila-erro");
  var count = document.getElementById("fila-count");
  if (!input || !list) return;

  var M = Segmenta.metrics;
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function pct(v) { return Number(v).toFixed(1).replace(".", ",") + "%"; }

  function metric(label, value, note) {
    var d = el("div", "metrics__item");
    d.appendChild(el("dt", null, label));
    var dd = el("dd", null, value);
    if (note) dd.appendChild(el("span", "metrics__note", " · " + note));
    d.appendChild(dd);
    return d;
  }

  function build(q) {
    var li = el("li", "slide-list__item");
    li.setAttribute("data-codigo", q.image_code);
    var card = el("article", "slide-card");
    var thumb = el("div", "slide-card__thumb");
    var img = el("img");
    img.src = "../assets/img/slide-sample.svg";
    img.alt = "Miniatura da lâmina " + q.image_code;
    thumb.appendChild(img);
    card.appendChild(thumb);

    var info = el("div", "slide-card__info");
    info.appendChild(el("h2", "slide-card__code", q.image_code));
    info.appendChild(el("p", "slide-card__lot", q.batch_name));
    info.appendChild(el("p", "slide-card__progress", q.finalized_count + " de " + q.evaluators_per_image + " finalizadas"));
    card.appendChild(info);

    var idx = (q.ki67_indices || []).map(Number);
    var m = M.interObserver(idx);
    var dl = el("dl", "metrics");
    dl.appendChild(metric("Ki-67 mediano", idx.length ? pct(m.median) : "—"));
    dl.appendChild(metric("Divergência máxima", idx.length ? "Δ " + String(m.deltaPP).replace(".", ",") + " p.p." : "—"));
    dl.appendChild(metric("ICC estimado", idx.length ? String(m.icc).replace(".", ",") : "—", idx.length ? M.iccLabel(m.icc) : ""));
    card.appendChild(dl);

    var validated = q.status === "validada";
    var a = el("a", "btn " + (validated ? "btn--outline" : "btn--primary"), validated ? "Ver resultado" : "Comparar análises");
    a.href = "comparacao.html?id=" + encodeURIComponent(q.image_id);
    card.appendChild(a);
    li.appendChild(card);
    return { li: li, img: img };
  }

  input.addEventListener("input", function () {
    var term = input.value.trim().toLowerCase();
    var visible = 0;
    Array.prototype.forEach.call(list.children, function (item) {
      var match = (item.getAttribute("data-codigo") || "").toLowerCase().indexOf(term) !== -1;
      item.hidden = !match;
      if (match) visible += 1;
    });
    empty.hidden = visible !== 0;
  });

  Segmenta.session.require("validador").then(function () {
    return Segmenta.repo.validationQueue(true);
  }).then(function (rows) {
    var built = rows.map(build);
    built.forEach(function (b) { list.appendChild(b.li); });
    var waiting = rows.filter(function (q) { return q.status !== "validada"; }).length;
    count.textContent = waiting + (waiting === 1 ? " aguardando" : " aguardando");
    empty.hidden = rows.length > 0;
    var ids = rows.map(function (q) { return q.image_version_id; }).filter(Boolean);
    Segmenta.repo.imageUrls(ids).then(function (urls) {
      rows.forEach(function (q, i) { if (urls[q.image_version_id]) built[i].img.src = urls[q.image_version_id]; });
    }).catch(function () { /* mantém a imagem padrão */ });
  }).catch(function (e) {
    errorBox.hidden = false;
    errorBox.textContent = e.message;
  });
})();
