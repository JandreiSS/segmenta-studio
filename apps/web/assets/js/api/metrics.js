/**
 * api/metrics.js — métricas de concordância (porte de apps/mobile/src/utils/ki67.ts).
 * O banco recalcula contagens, índice e Δ p.p.; ICC e concordância espacial vêm daqui.
 */
(function (global) {
  "use strict";

  /** Coincidência espacial entre dois conjuntos de marcações (% da imagem). */
  function spatialCoincidence(a, b, tolerance) {
    tolerance = tolerance === undefined ? 3.5 : tolerance;
    if (!a.length || !b.length) return 0;
    var matches = 0;
    a.forEach(function (m) {
      var found = b.some(function (o) {
        return m.label === o.label && Math.hypot(m.x - o.x, m.y - o.y) <= tolerance;
      });
      if (found) matches++;
    });
    return Math.round(matches / Math.max(a.length, b.length) * 1000) / 10;
  }

  /** Mín., máx., Δ p.p., mediana e ICC estimado a partir dos índices Ki-67. */
  function interObserver(indices) {
    if (!indices.length) return { min: 0, max: 0, deltaPP: 0, median: 0, icc: 1 };
    var s = indices.slice().sort(function (x, y) { return x - y; });
    var min = s[0], max = s[s.length - 1];
    var delta = Math.round((max - min) * 10) / 10;
    var mid = Math.floor(s.length / 2);
    var median = s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2 * 10) / 10;
    var penalty = Math.min(delta * 0.04, 0.45);
    return { min: min, max: max, deltaPP: delta, median: median, icc: Math.max(0.5, Math.round((0.98 - penalty) * 100) / 100) };
  }

  function iccLabel(icc) {
    return icc >= 0.9 ? "Excelente" : icc >= 0.75 ? "Bom" : icc >= 0.5 ? "Moderado" : "Baixo";
  }

  global.Segmenta = global.Segmenta || {};
  global.Segmenta.metrics = { spatialCoincidence: spatialCoincidence, interObserver: interObserver, iccLabel: iccLabel };
})(window);
