/**
 * gestor-common.js — seletor de projeto compartilhado pelas telas do gestor.
 * O projeto escolhido fica em sessionStorage e vale para todas as telas.
 */
(function (global) {
  "use strict";

  var KEY = "segmenta.projeto";

  function stored() { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } }
  function store(id) { try { sessionStorage.setItem(KEY, id); } catch (e) { /* ignora */ } }

  /**
   * Preenche o <select> com os projetos do gestor e resolve o projeto ativo
   * (ou null se ele ainda não gerencia nenhum). onChange(project) roda a cada troca.
   */
  function pickProject(select, userId, onChange) {
    return Segmenta.repo.myProjects(userId).then(function (projects) {
      select.innerHTML = "";
      projects.forEach(function (p) {
        var o = document.createElement("option");
        o.value = p.id;
        o.textContent = p.name;
        select.appendChild(o);
      });
      if (!projects.length) return null;
      var current = projects.filter(function (p) { return p.id === stored(); })[0] || projects[0];
      select.value = current.id;
      store(current.id);
      select.addEventListener("change", function () {
        var chosen = projects.filter(function (p) { return p.id === select.value; })[0];
        store(chosen.id);
        onChange(chosen);
      });
      return current;
    });
  }

  function pct(done, total) { return total ? Math.round((done / total) * 100) : 0; }

  /** Atualiza barra de progresso (largura, aria e classe de 100%). */
  function setBar(progress, value) {
    progress.setAttribute("aria-valuenow", String(value));
    var bar = progress.querySelector(".progress__bar");
    bar.style.width = value + "%";
    bar.classList.toggle("progress__bar--full", value >= 100);
  }

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  global.Segmenta.gestor = { pickProject: pickProject, pct: pct, setBar: setBar, el: el };
})(window);
