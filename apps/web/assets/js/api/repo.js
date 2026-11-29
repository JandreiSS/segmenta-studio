/**
 * api/repo.js — acesso aos dados, por papel.
 *
 * Leituras passam pelo RLS com o token do usuário (PostgREST). Escritas sensíveis
 * passam pelas funções do banco (RPC), que também gravam o log de auditoria com
 * hash encadeado. Nada aqui toca em DOM.
 */
(function (global) {
  "use strict";

  var api = global.Segmenta.api;

  // --- utilitários ----------------------------------------------------------

  var ROLE_LABEL = { admin: "Admin", gestor: "Gestor", avaliador: "Avaliador", validador: "Validador" };

  function uuid() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
  }

  function unique(list) { return Array.from(new Set(list)); }
  function inList(ids) { return "in.(" + ids.join(",") + ")"; }

  /** Respostas { ok:false, error } das RPCs viram exceção com texto em português. */
  var RPC_ERRORS = {
    NOT_FOUND: "Item não encontrado ou sem permissão de acesso.",
    FORBIDDEN: "Você não tem acesso a este item.",
    VERSION_CONFLICT: "Outro dispositivo salvou uma versão mais nova desta análise."
  };
  function unwrap(res) {
    if (res && res.ok === false) {
      throw new api.ApiError(RPC_ERRORS[res.error] || "Operação não permitida.", res.error || "RPC", res);
    }
    return res;
  }

  function call(name, args) { return api.rpc(name, args).then(unwrap); }
  function device() { return api.device(); }

  // --- imagens (R2) ---------------------------------------------------------

  /** URLs assinadas de 5 minutos para versões de imagem que o usuário pode ver. */
  function imageUrls(versionIds) {
    var ids = unique((versionIds || []).filter(Boolean));
    if (!ids.length) return Promise.resolve({});
    return api.fn("r2-download-url", { image_version_ids: ids }).then(function (r) { return r.urls || {}; });
  }

  // --- administrador --------------------------------------------------------

  function listUsers() {
    return api.rest("profiles", { select: "*", order: "name.asc" });
  }

  function createUser(input) {
    return api.fn("admin-create-user", {
      name: input.name, email: input.email, institution: input.institution || undefined, roles: input.roles
    });
  }

  function updateUser(userId, patch) {
    return call("admin_update_user", {
      p_user_id: userId,
      p_name: patch.name === undefined ? null : patch.name,
      p_institution: patch.institution === undefined ? null : patch.institution,
      p_roles: patch.roles === undefined ? null : patch.roles,
      p_is_active: patch.isActive === undefined ? null : patch.isActive
    });
  }

  /** Projetos com contagem de lotes; o nome do gestor vem de "profiles". */
  function listProjects() {
    return Promise.all([
      api.rest("projects", { select: "*", order: "created_at.asc" }),
      api.rest("batches", { select: "id,project_id" }),
      api.rest("profiles", { select: "id,name" })
    ]).then(function (r) {
      var names = {};
      r[2].forEach(function (p) { names[p.id] = p.name; });
      return r[0].map(function (p) {
        p.manager_name = names[p.manager_id] || "—";
        p.batches_count = r[1].filter(function (b) { return b.project_id === p.id; }).length;
        return p;
      });
    });
  }

  /** Código do projeto: sigla do nome + ano + sufixo aleatório (a coluna é única). */
  function createProject(input) {
    var abbr = String(input.name).normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 8) || "ESTUDO";
    var code = abbr + "-" + new Date().getFullYear() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
    return api.insertOnce("projects", {
      code: code, name: input.name, description: input.description || "",
      manager_id: input.managerId, request_id: input.requestId || uuid()
    }).then(function () { return code; });
  }

  /**
   * Log de auditoria, mais recente primeiro.
   * filters: { projectId, category, action, from (ISO), to (ISO), search }
   */
  function listAudit(filters, page, pageSize) {
    var f = {};
    filters = filters || {};
    if (filters.userId) f.user_id = "eq." + filters.userId;
    if (filters.projectId) f.project_id = "eq." + filters.projectId;
    if (filters.category) f.category = "eq." + filters.category;
    if (filters.action) f.action = "eq." + filters.action;
    var range = [];
    if (filters.from) range.push("occurred_at.gte." + filters.from);
    if (filters.to) range.push("occurred_at.lte." + filters.to);
    if (range.length) f.and = "(" + range.join(",") + ")";
    if (filters.search) {
      var term = filters.search.replace(/[*,()]/g, "");
      f.or = "(action.ilike.*" + term + "*,user_name.ilike.*" + term + "*)";
    }
    pageSize = pageSize || 25;
    return api.rest("audit_logs", {
      select: "*", filters: f, order: "id.desc", limit: pageSize, offset: (page || 0) * pageSize, count: true
    });
  }

  function verifyAuditChain() { return call("verify_audit_chain"); }

  // --- gestor ---------------------------------------------------------------

  function myProjects(userId) {
    return api.rest("projects", { select: "*", filters: { manager_id: "eq." + userId }, order: "created_at.asc" });
  }

  function batchProgress(projectId) {
    return api.rest("v_batch_progress", {
      select: "*", filters: { project_id: "eq." + projectId }, order: "created_at.desc"
    });
  }

  function evaluatorProgress(projectId) {
    return api.rest("v_evaluator_progress", { select: "*", filters: { project_id: "eq." + projectId } });
  }

  /** Cria o lote com o próximo código LTxx livre; repetir o envio não duplica (request_id). */
  function createBatch(projectId, input) {
    var requestId = input.requestId || uuid();
    return api.rest("batches", { select: "code", filters: { project_id: "eq." + projectId } }).then(function (list) {
      var taken = list.map(function (b) { return b.code; });
      var seq = list.length + 1;
      function attempt(n) {
        while (taken.indexOf(code(seq)) >= 0) seq += 1;
        var c = code(seq);
        return api.insertOnce("batches", {
          project_id: projectId, code: c, name: input.name, description: input.description || "",
          evaluators_per_image: input.evaluatorsPerImage, request_id: requestId
        }).then(function () { return c; }, function (e) {
          if (e.code === "23505" && n < 5) { taken.push(c); seq += 1; return attempt(n + 1); }
          throw e;
        });
      }
      return attempt(0);
    });
    function code(n) { return "LT" + String(n).padStart(2, "0"); }
  }

  function batchImages(batchId) {
    return api.rest("images", { select: "*", filters: { batch_id: "eq." + batchId }, order: "sequence_number.asc" });
  }

  function projectImages(projectId) {
    return api.rest("images", { select: "*", filters: { project_id: "eq." + projectId }, order: "code.asc" });
  }

  function evaluators() {
    return api.rest("profiles", {
      select: "id,name,email,roles,is_active",
      filters: { roles: "cs.{avaliador}", is_active: "eq.true" }, order: "name.asc"
    });
  }

  function assign(imageIds, evaluatorIds) {
    return call("assign_evaluators", { p_image_ids: imageIds, p_evaluator_ids: evaluatorIds, p_device: device() });
  }

  function assignBatch(batchId, evaluatorIds) {
    return call("assign_evaluators_to_batch", { p_batch_id: batchId, p_evaluator_ids: evaluatorIds, p_device: device() });
  }

  function projectAnalyses(projectId) {
    return api.rest("v_project_analyses", { select: "*", filters: { project_id: "eq." + projectId } });
  }

  function projectLabels(projectId) {
    return api.rest("labels", {
      select: "*", filters: { project_id: "eq." + projectId }, order: "sort_order.asc"
    });
  }

  function setPreAnnotation(versionId, marks) {
    return call("set_pre_annotation", { p_image_version_id: versionId, p_marks: marks, p_device: device() });
  }

  function imageVersions(imageIds) {
    if (!imageIds.length) return Promise.resolve([]);
    return api.rest("image_versions", {
      select: "id,image_id,version_number,width_px,height_px,mime_type",
      filters: { image_id: inList(imageIds) }
    });
  }

  /** Registra no log uma ação feita só no navegador (ex.: exportação). */
  function logEvent(action, category, details, refs) {
    refs = refs || {};
    return api.rpc("log_event", {
      p_action: action, p_category: category, p_details: details || {},
      p_image_id: refs.imageId || null, p_batch_id: refs.batchId || null,
      p_project_id: refs.projectId || null, p_device: device()
    }).catch(function () { /* o log do app é complementar */ });
  }

  // --- avaliador ------------------------------------------------------------

  function myAnalyses() {
    return api.rest("v_my_analyses", { select: "*", order: "assigned_at.desc" });
  }

  function openAnalysis(analysisId) {
    return call("open_analysis", { p_analysis_id: analysisId, p_device: device() });
  }

  function saveVersion(analysisId, base, marks, observation, kind) {
    return api.rpc("save_analysis_version", {
      p_analysis_id: analysisId, p_base_version: base, p_marks: marks,
      p_observation: observation || "", p_device: device(), p_kind: kind || "autosave"
    });
  }

  function finalizeAnalysis(analysisId, base, marks, observation) {
    return api.rpc("finalize_analysis", {
      p_analysis_id: analysisId, p_base_version: base, p_marks: marks,
      p_observation: observation || "", p_device: device()
    });
  }

  function restoreVersion(analysisId, versionNumber, base) {
    return api.rpc("restore_analysis_version", {
      p_analysis_id: analysisId, p_version_number: versionNumber, p_base_version: base, p_device: device()
    });
  }

  function history(analysisId) {
    return api.rest("analysis_versions", {
      select: "version_number,kind,observation,reagents_count,non_reagents_count,ki67_index,created_at,device,restored_from_version",
      filters: { analysis_id: "eq." + analysisId }, order: "version_number.desc"
    });
  }

  // --- validador ------------------------------------------------------------

  function validationQueue(includeValidated) {
    return call("validation_queue", { p_include_validated: Boolean(includeValidated) });
  }

  function comparison(imageId) {
    return call("get_comparison", { p_image_id: imageId, p_device: device() });
  }

  function submitValidation(input) {
    return call("submit_validation", {
      p_image_id: input.imageId,
      p_kind: input.adoptedBlindCode ? "escolha" : "consenso",
      p_justification: input.justification,
      p_adopted_blind_code: input.adoptedBlindCode || null,
      p_consensus_marks: null,
      p_consensus_ki67: input.adoptedBlindCode ? null : input.consensusKi67,
      p_metrics: input.metrics || {},
      p_device: device()
    });
  }

  global.Segmenta.repo = {
    ROLE_LABEL: ROLE_LABEL, uuid: uuid, unique: unique, imageUrls: imageUrls,
    listUsers: listUsers, createUser: createUser, updateUser: updateUser,
    listProjects: listProjects, createProject: createProject,
    listAudit: listAudit, verifyAuditChain: verifyAuditChain,
    myProjects: myProjects, batchProgress: batchProgress, evaluatorProgress: evaluatorProgress,
    createBatch: createBatch, batchImages: batchImages, projectImages: projectImages,
    evaluators: evaluators, assign: assign, assignBatch: assignBatch,
    projectAnalyses: projectAnalyses, projectLabels: projectLabels,
    setPreAnnotation: setPreAnnotation, imageVersions: imageVersions, logEvent: logEvent,
    myAnalyses: myAnalyses, openAnalysis: openAnalysis, saveVersion: saveVersion,
    finalizeAnalysis: finalizeAnalysis, restoreVersion: restoreVersion, history: history,
    validationQueue: validationQueue, comparison: comparison, submitValidation: submitValidation
  };
})(window);
