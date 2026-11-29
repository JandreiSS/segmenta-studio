/**
 * dev/mock-supabase.mjs — servidor de DESENVOLVIMENTO que imita o contrato do back end
 * (Supabase Auth, PostgREST, RPCs, Edge Functions e o PUT do R2) e serve o front end.
 * Serve apenas para rodar e testar as telas sem um projeto Supabase. Não valida RLS de
 * verdade nem guarda nada em disco. Nunca use em produção.
 *
 *   node dev/mock-supabase.mjs [porta]      → http://localhost:8787
 * Usuários (senha "senha123", código 2FA "123456"):
 *   admin@teste.com  gestor@teste.com  aval1@teste.com  aval2@teste.com  valid@teste.com
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import crypto from "node:crypto";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sanitizer = require(path.join(root, "assets/js/api/sanitizer.js"));
const PORT = Number(process.argv[2] || 8787);
const PASSWORD = "senha123";
const CODE = "123456";

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (payload) => `${b64({ alg: "none" })}.${b64(payload)}.sig`;
const decode = (t) => { try { return JSON.parse(Buffer.from(String(t).split(".")[1], "base64url").toString()); } catch { return {}; } };

// ---------------------------------------------------------------- dados
const U = {};
const profiles = [];
for (const [key, name, roles] of [["admin", "Ana Admin", ["admin"]], ["gestor", "Gil Gestor", ["gestor"]],
  ["aval1", "Avaliador Um", ["avaliador"]], ["aval2", "Avaliador Dois", ["avaliador"]], ["valid", "Vera Validadora", ["validador"]]]) {
  U[key] = { id: id(), name, email: `${key}@teste.com`, roles, is_active: true, institution: null, avatar_url: null,
    last_login_at: null, created_at: now(), updated_at: now() };
  profiles.push(U[key]);
}
const labels = [];
const projects = [{ id: id(), code: "TESTE-2026-AB12", name: "Estudo de teste", description: "Projeto de exemplo", manager_id: U.gestor.id, status: "ativo", request_id: null, created_at: now() }];
const batches = [{ id: id(), project_id: projects[0].id, code: "LT01", name: "Primeiro lote", description: "", evaluators_per_image: 2, request_id: null, created_by: U.gestor.id, created_at: now() }];
for (const [i, [key, name, color, role]] of [["reagente", "Reagente", "#8a4b1f", "positivo"], ["nao_reagente", "Não reagente", "#2f6bff", "negativo"]].entries()) {
  labels.push({ id: id(), project_id: projects[0].id, key, name, color, symbol: "circulo", index_role: role, is_active: true, sort_order: i });
}
const images = [], image_versions = [], analyses = [], analysis_versions = [], consensus_results = [], audit_logs = [];
function addImage(n, status, batchId = batches[0].id) {
  const img = { id: id(), batch_id: batchId, project_id: projects[0].id, code: `${batches.find((b) => b.id === batchId).code}-${String(n).padStart(4, "0")}`, sequence_number: n, status, organ: null, optical_magnification: null, uploaded_by: U.gestor.id, created_at: now(), status_changed_at: now() };
  images.push(img);
  image_versions.push({ id: id(), image_id: img.id, version_number: 1, sha256: crypto.randomUUID().replace(/-/g, "").repeat(2), storage_key: `projects/x/${img.code}.jpg`, preview_storage_key: null, mime_type: "image/jpeg", width_px: 1000, height_px: 800, pre_annotation: null });
  return img;
}
function addAnalysis(img, user, blind, status, marks) {
  const a = { id: id(), image_id: img.id, evaluator_id: user.id, assigned_by: U.gestor.id, status, blind_code: blind, current_version: 0, assigned_at: now(), started_at: null, last_saved_at: null, finalized_at: null };
  analyses.push(a);
  if (marks) pushVersion(a, status === "finalizada" ? "finalizacao" : "autosave", marks, "");
  return a;
}
function count(marks) {
  let r = 0, n = 0;
  for (const m of marks) { const l = labels.find((x) => x.key === m.label); if (l?.index_role === "positivo") r++; else if (l?.index_role === "negativo") n++; }
  return { r, n, ki: r + n ? Math.round((r / (r + n)) * 1000) / 10 : null };
}
function pushVersion(a, kind, marks, obs, restored = null) {
  const c = count(marks);
  a.current_version += 1;
  analysis_versions.push({ analysis_id: a.id, version_number: a.current_version, kind, marks, observation: obs, reagents_count: c.r, non_reagents_count: c.n, ki67_index: c.ki, created_at: now(), device: "mock", restored_from_version: restored, content_sha256: "" });
  a.status = kind === "finalizacao" ? "finalizada" : "em_andamento";
  a.started_at ||= now(); a.last_saved_at = now(); a.finalized_at = kind === "finalizacao" ? now() : null;
  return c;
}
const pt = (x, y, l) => ({ id: id(), type: "point", label: l, isAutoSuggested: false, origin: "manual", x, y, createdAt: now() });
const imgA = addImage(1, "aguardando_analises");
addAnalysis(imgA, U.aval1, "A", "pendente");
addAnalysis(imgA, U.aval2, "B", "pendente");
const imgB = addImage(2, "pronta_para_validacao");
addAnalysis(imgB, U.aval1, "A", "finalizada", [pt(20, 20, "reagente"), pt(40, 40, "nao_reagente"), pt(60, 60, "nao_reagente"), pt(70, 30, "nao_reagente")]);
addAnalysis(imgB, U.aval2, "B", "finalizada", [pt(21, 20, "reagente"), pt(41, 41, "nao_reagente"), pt(80, 80, "nao_reagente")]);
const imgC = addImage(3, "nao_atribuida");

function audit(user, action, category, extra = {}) {
  audit_logs.push({ id: audit_logs.length + 1, occurred_at: now(), user_id: user?.id ?? null, user_name: user?.name ?? null, action, category, entity: null, entity_id: null, project_id: extra.project_id ?? null, batch_id: null, image_id: null, details: extra.details ?? {}, ip_address: "127.0.0.1", device: "mock", prev_hash: "0".repeat(64), hash: crypto.randomBytes(32).toString("hex") });
}

// ---------------------------------------------------------------- sessões
const sessions = new Map(); // access_token -> { user, sid, verified }
const challenges = new Map(); // sid -> code
function issue(user, sid) {
  const access = jwt({ sub: user.id, session_id: sid, exp: Math.floor(Date.now() / 1000) + 3600 });
  const refresh = "r-" + id();
  sessions.set(access, { user, sid, verified: sessions.get(access)?.verified ?? false });
  return { access, refresh };
}
const refreshTokens = new Map();
function who(req) {
  const t = String(req.headers.authorization || "").replace(/^Bearer /, "");
  return sessions.get(t) || null;
}

// ---------------------------------------------------------------- PostgREST mínimo
function matchFilter(row, key, expr) {
  if (key === "or") {
    return expr.slice(1, -1).split(",").some((p) => { const [c, op, ...v] = p.split("."); return cmp(row[c], op, v.join(".")); });
  }
  if (key === "and") {
    return expr.slice(1, -1).split(",").every((p) => { const [c, op, ...v] = p.split("."); return cmp(row[c], op, v.join(".")); });
  }
  const [op, ...v] = expr.split(".");
  return cmp(row[key], op, v.join("."));
}
function cmp(val, op, arg) {
  switch (op) {
    case "eq": return String(val) === arg;
    case "in": return arg.slice(1, -1).split(",").includes(String(val));
    case "gte": return String(val) >= arg;
    case "lte": return String(val) <= arg;
    case "ilike": return new RegExp(arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*"), "i").test(String(val ?? ""));
    case "cs": return Array.isArray(val) && arg.slice(1, -1).split(",").every((x) => val.includes(x));
    default: return true;
  }
}
function view(name, me) {
  const aOf = (a) => { const i = images.find((x) => x.id === a.image_id); const v = analysis_versions.find((x) => x.analysis_id === a.id && x.version_number === a.current_version); return { i, v }; };
  if (name === "v_my_analyses") {
    return analyses.filter((a) => a.evaluator_id === me.id).map((a) => {
      const { i, v } = aOf(a); const b = batches.find((x) => x.id === i.batch_id); const p = projects.find((x) => x.id === i.project_id);
      return { analysis_id: a.id, image_id: a.image_id, status: a.status, blind_code: a.blind_code, current_version: a.current_version, assigned_at: a.assigned_at, started_at: a.started_at, last_saved_at: a.last_saved_at, finalized_at: a.finalized_at, image_code: i.code, organ: i.organ, optical_magnification: null, batch_id: b.id, batch_code: b.code, batch_name: b.name, project_id: p.id, project_name: p.name, reagents_count: v?.reagents_count ?? null, non_reagents_count: v?.non_reagents_count ?? null, ki67_index: v?.ki67_index ?? null };
    });
  }
  if (name === "v_project_analyses") {
    return analyses.map((a) => { const { i, v } = aOf(a); return { analysis_id: a.id, image_id: a.image_id, evaluator_id: a.evaluator_id, blind_code: a.blind_code, status: a.status, current_version: a.current_version, assigned_at: a.assigned_at, last_saved_at: a.last_saved_at, finalized_at: a.finalized_at, image_code: i.code, batch_id: i.batch_id, project_id: i.project_id, marks: v?.marks ?? null, observation: v?.observation ?? null, reagents_count: v?.reagents_count ?? null, non_reagents_count: v?.non_reagents_count ?? null, ki67_index: v?.ki67_index ?? null, content_sha256: "" }; });
  }
  if (name === "v_batch_progress") {
    return batches.map((b) => { const imgs = images.filter((i) => i.batch_id === b.id); const an = analyses.filter((a) => imgs.some((i) => i.id === a.image_id));
      const n = (s) => imgs.filter((i) => s.includes(i.status)).length;
      return { batch_id: b.id, project_id: b.project_id, code: b.code, name: b.name, description: b.description, evaluators_per_image: b.evaluators_per_image, created_at: b.created_at, images_count: imgs.length, unassigned_images: n(["nao_atribuida"]), awaiting_images: n(["aguardando_analises"]), ready_images: n(["pronta_para_validacao"]), completed_images: n(["validada", "concluida"]), pending_analyses: an.filter((a) => a.status === "pendente").length, in_progress_analyses: an.filter((a) => a.status === "em_andamento").length, finalized_analyses: an.filter((a) => a.status === "finalizada").length }; });
  }
  if (name === "v_evaluator_progress") {
    const out = {};
    for (const a of analyses) { const i = images.find((x) => x.id === a.image_id); const k = i.batch_id + a.evaluator_id; const e = out[k] ||= { project_id: i.project_id, batch_id: i.batch_id, evaluator_id: a.evaluator_id, evaluator_name: profiles.find((p) => p.id === a.evaluator_id)?.name, total: 0, pending: 0, in_progress: 0, finalized: 0, last_activity_at: null };
      e.total++; if (a.status === "pendente") e.pending++; if (a.status === "em_andamento") e.in_progress++; if (a.status === "finalizada") e.finalized++; }
    return Object.values(out);
  }
  return null;
}
const TABLES = { profiles, projects, batches, images, image_versions, analyses, analysis_versions, labels, consensus_results, audit_logs };

function restGet(url, me) {
  const name = url.pathname.split("/").pop();
  let rows = view(name, me) ?? TABLES[name];
  if (!rows) return { status: 404, body: { message: `Tabela ${name} desconhecida`, code: "42P01" } };
  rows = rows.slice();
  const p = url.searchParams;
  for (const [k, v] of p) { if (["select", "order", "limit", "offset"].includes(k)) continue; rows = rows.filter((r) => matchFilter(r, k, v)); }
  const total = rows.length;
  const order = p.get("order");
  if (order) { const [c, d] = order.split("."); rows.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (d === "desc" ? -1 : 1)); }
  const off = Number(p.get("offset") || 0), lim = p.get("limit");
  rows = rows.slice(off, lim ? off + Number(lim) : undefined);
  return { status: 200, body: rows, headers: { "Content-Range": `${off}-${off + rows.length - 1}/${total}` } };
}

// ---------------------------------------------------------------- RPCs
function bad(message, code = "22023") { return { error: { message, code } }; }
function needVerified(s) { return s?.verified; }
function manages(me, projectId) { return projects.find((p) => p.id === projectId)?.manager_id === me.id; }
function rpc(name, a, s) {
  const me = s?.user;
  if (!me) return bad("Sessão obrigatória.", "42501");
  if (name === "my_session") return { authenticated: true, has_profile: true, user_id: me.id, name: me.name, email: me.email, roles: me.roles, is_active: me.is_active, institution: me.institution, avatar_url: null, last_login_at: me.last_login_at, two_factor_required: true, two_factor_verified: !!s.verified };
  if (name === "verify_two_factor_code") {
    if (!challenges.has(s.sid)) return { ok: false, error: "NO_CHALLENGE" };
    if (String(a.p_code).trim() !== challenges.get(s.sid)) return { ok: false, error: "INVALID_CODE", attempts_left: 4 };
    s.verified = true; me.last_login_at = now(); audit(me, "LOGIN_OK", "auth"); return { ok: true };
  }
  if (!needVerified(s) && name !== "log_event") return bad("Sessão sem 2FA.", "42501");
  switch (name) {
    case "log_event": audit(me, a.p_action, a.p_category, { details: a.p_details }); return 1;
    case "verify_audit_chain": return { ok: true, checked: audit_logs.length, first_broken_id: null };
    case "admin_update_user": {
      if (!me.roles.includes("admin")) return bad("Somente o administrador edita usuários (RF-04).", "42501");
      const u = profiles.find((p) => p.id === a.p_user_id); if (!u) return bad("Usuário não encontrado.", "PT404");
      if (a.p_roles) u.roles = a.p_roles; if (a.p_is_active !== null && a.p_is_active !== undefined) u.is_active = a.p_is_active;
      if (a.p_name) u.name = a.p_name; return { ok: true };
    }
    case "assign_evaluators": case "assign_evaluators_to_batch": {
      const ids = name === "assign_evaluators" ? a.p_image_ids : images.filter((i) => i.batch_id === a.p_batch_id && ["nao_atribuida", "aguardando_analises"].includes(i.status)).map((i) => i.id);
      if (a.p_evaluator_ids.includes(me.id)) return bad("RN-07: gestores não podem se autoatribuir análises (protocolo duplo-cego).", "23514");
      let created = 0;
      for (const iid of ids) for (const e of a.p_evaluator_ids) {
        if (analyses.some((x) => x.image_id === iid && x.evaluator_id === e)) continue;
        const n = analyses.filter((x) => x.image_id === iid).length;
        addAnalysis(images.find((i) => i.id === iid), profiles.find((p) => p.id === e), String.fromCharCode(65 + n), "pendente"); created++;
        images.find((i) => i.id === iid).status = "aguardando_analises";
      }
      audit(me, "ATRIBUICAO", "batch"); return { ok: true, created, skipped: ids.length * a.p_evaluator_ids.length - created };
    }
    case "open_analysis": {
      const an = analyses.find((x) => x.id === a.p_analysis_id && x.evaluator_id === me.id);
      if (!an) return { ok: false, error: "NOT_FOUND" };
      const i = images.find((x) => x.id === an.image_id); const b = batches.find((x) => x.id === i.batch_id); const v = image_versions.find((x) => x.image_id === i.id);
      const lv = analysis_versions.find((x) => x.analysis_id === an.id && x.version_number === an.current_version);
      return { ok: true, analysis: { id: an.id, status: an.status, blind_code: an.blind_code, current_version: an.current_version, assigned_at: an.assigned_at, started_at: an.started_at, last_saved_at: an.last_saved_at, finalized_at: an.finalized_at, read_only: an.status === "finalizada" },
        image: { id: i.id, code: i.code, organ: null, optical_magnification: null, batch_name: b.name, batch_code: b.code, project_name: projects[0].name, image_version_id: v.id, width: v.width_px, height: v.height_px, mime_type: v.mime_type },
        labels: labels.map(({ key, name, color, symbol, index_role }) => ({ key, name, color, symbol, index_role })),
        latest_version: lv ? { version_number: lv.version_number, kind: lv.kind, marks: lv.marks, observation: lv.observation, reagents: lv.reagents_count, non_reagents: lv.non_reagents_count, ki67_index: lv.ki67_index, created_at: lv.created_at, content_sha256: "" } : null,
        pre_annotation: an.current_version === 0 ? (v.pre_annotation ?? []) : null };
    }
    case "save_analysis_version": case "finalize_analysis": case "restore_analysis_version": {
      const an = analyses.find((x) => x.id === a.p_analysis_id && x.evaluator_id === me.id);
      if (!an) return { ok: false, error: "NOT_FOUND" };
      if (an.status === "finalizada") return bad("Análise finalizada não aceita novas versões (RF-21).", "PT409");
      if (a.p_base_version !== an.current_version) return { ok: false, error: "VERSION_CONFLICT", current_version: an.current_version };
      let marks = a.p_marks, obs = a.p_observation, kind = name === "finalize_analysis" ? "finalizacao" : a.p_kind || "autosave", restored = null;
      if (name === "restore_analysis_version") { const src = analysis_versions.find((x) => x.analysis_id === an.id && x.version_number === a.p_version_number); if (!src) return { ok: false, error: "NOT_FOUND" }; marks = src.marks; obs = src.observation; kind = "restauracao"; restored = a.p_version_number; }
      const c = pushVersion(an, kind, marks, obs ?? "", restored);
      audit(me, kind === "finalizacao" ? "ANALISE_FINALIZADA" : "ANALISE_SALVA", "annotation");
      const img = images.find((i) => i.id === an.image_id); const n = batches.find((b) => b.id === img.batch_id).evaluators_per_image;
      if (kind === "finalizacao" && analyses.filter((x) => x.image_id === img.id && x.status === "finalizada").length >= n) img.status = n >= 2 ? "pronta_para_validacao" : "concluida";
      return { ok: true, version_number: an.current_version, reagents: c.r, non_reagents: c.n, ki67_index: c.ki, saved_at: now() };
    }
    case "validation_queue": return images.filter((i) => i.status === "pronta_para_validacao" || (a.p_include_validated && i.status === "validada")).filter((i) => !analyses.some((x) => x.image_id === i.id && x.evaluator_id === me.id)).map((i) => {
      const v = image_versions.find((x) => x.image_id === i.id); const done = analyses.filter((x) => x.image_id === i.id && x.status === "finalizada");
      const ki = done.map((x) => analysis_versions.find((y) => y.analysis_id === x.id && y.version_number === x.current_version)?.ki67_index).filter((x) => x != null).sort((p, q) => p - q);
      const c = consensus_results.find((x) => x.image_id === i.id);
      return { image_id: i.id, image_code: i.code, status: i.status, batch_id: i.batch_id, batch_name: batches[0].name, project_id: i.project_id, project_name: projects[0].name, organ: null, optical_magnification: null, evaluators_per_image: 2, finalized_count: done.length, ready_since: i.status_changed_at, image_version_id: v.id, width_px: v.width_px, height_px: v.height_px, ki67_indices: ki, consensus_ki67: c?.consensus_ki67 ?? null };
    });
    case "get_comparison": {
      const i = images.find((x) => x.id === a.p_image_id && ["pronta_para_validacao", "validada"].includes(x.status));
      if (!i || analyses.some((x) => x.image_id === i.id && x.evaluator_id === me.id)) return { ok: false, error: "FORBIDDEN" };
      const v = image_versions.find((x) => x.image_id === i.id);
      const list = analyses.filter((x) => x.image_id === i.id && x.status === "finalizada").sort((p, q) => p.blind_code.localeCompare(q.blind_code)).map((x) => { const av = analysis_versions.find((y) => y.analysis_id === x.id && y.version_number === x.current_version); return { blind_code: x.blind_code, version_number: av.version_number, finalized_at: x.finalized_at, marks: av.marks, observation: av.observation, reagents: av.reagents_count, non_reagents: av.non_reagents_count, ki67_index: av.ki67_index, content_sha256: "" }; });
      const ks = list.map((x) => x.ki67_index);
      return { ok: true, image: { id: i.id, code: i.code, status: i.status, organ: null, optical_magnification: null, batch_name: batches[0].name, n: 2, image_version_id: v.id, width: v.width_px, height: v.height_px, mime_type: v.mime_type }, labels, analyses: list, metrics: { min: Math.min(...ks), max: Math.max(...ks), delta_pp: Math.max(...ks) - Math.min(...ks), median: ks[0] }, result: consensus_results.find((c) => c.image_id === i.id) ?? null };
    }
    case "submit_validation": {
      const i = images.find((x) => x.id === a.p_image_id); if (!i) return { ok: false, error: "FORBIDDEN" };
      if (i.status === "validada") return bad("Esta imagem já tem resultado validado.", "PT409");
      if (String(a.p_justification || "").trim().length < 10) return bad("A justificativa técnica é obrigatória (mínimo de 10 caracteres).");
      let ki = a.p_consensus_ki67;
      if (a.p_kind === "escolha") { const an = analyses.find((x) => x.image_id === i.id && x.blind_code === a.p_adopted_blind_code); ki = analysis_versions.find((y) => y.analysis_id === an.id && y.version_number === an.current_version).ki67_index; }
      consensus_results.push({ id: id(), image_id: i.id, kind: a.p_kind, adopted_blind_code: a.p_adopted_blind_code, consensus_ki67: ki, justification: a.p_justification, icc_score: a.p_metrics?.icc_score, spatial_agreement_pct: a.p_metrics?.spatial_agreement_pct, divergence_delta_pp: 0.9, frozen_at: now() });
      i.status = "validada"; audit(me, "VALIDACAO_REGISTRADA", "validation"); return { ok: true };
    }
    case "set_pre_annotation": return { ok: true };
    default: return bad(`RPC ${name} não implementada no mock.`, "42883");
  }
}

// ---------------------------------------------------------------- Edge Functions
const uploads = new Map(); // storage_key -> bytes
const known = new Set();
async function fn(name, body, req, s) {
  const j = (status, data) => ({ status, body: data });
  switch (name) {
    case "auth-login": {
      const u = profiles.find((p) => p.email === String(body.email).toLowerCase());
      if (!u || body.password !== PASSWORD || !u.is_active) return j(401, { error: "E-mail ou senha inválidos" });
      const sid = id(); const { access, refresh } = issue(u, sid); refreshTokens.set(refresh, u);
      challenges.set(sid, CODE); audit(u, "LOGIN_SENHA_OK", "auth");
      return j(200, { access_token: access, refresh_token: refresh, two_factor_required: true });
    }
    case "auth-resend-2fa": return s ? j(200, { ok: true }) : j(401, { error: "Sessão obrigatória." });
    case "admin-create-user": {
      if (!s?.verified || !s.user.roles.includes("admin")) return j(403, { error: "Somente o administrador cadastra usuários." });
      if (profiles.some((p) => p.email === body.email)) return j(409, { error: "Já existe um usuário com este e-mail." });
      const u = { id: id(), name: body.name, email: body.email, roles: body.roles, is_active: true, institution: body.institution ?? null, created_at: now() };
      profiles.push(u); audit(s.user, "USUARIO_CRIADO", "user_management"); return j(200, { ok: true, user_id: u.id, invite_sent: true });
    }
    case "r2-upload-url": {
      if (!s?.verified || !manages(s.user, batches.find((b) => b.id === body.batch_id)?.project_id)) return j(403, { error: "Lote não encontrado." });
      if (!/^[0-9a-f]{64}$/.test(body.sha256)) return j(400, { error: "Hash SHA-256 inválido." });
      if (known.has(body.sha256) || image_versions.some((v) => v.sha256 === body.sha256)) return j(200, { duplicate: true, existing_code: "LT01-0001" });
      const key = `quarantine/${projects[0].id}/${body.batch_id}/${body.sha256}.${body.mime_type === "image/png" ? "png" : body.mime_type === "image/tiff" ? "tif" : "jpg"}`;
      return j(200, { duplicate: false, upload_url: `http://localhost:${PORT}/r2/${encodeURIComponent(key)}`, storage_key: key, headers: { "Content-Type": body.mime_type, "x-amz-checksum-sha256": Buffer.from(body.sha256, "hex").toString("base64") } });
    }
    case "r2-confirm-upload": {
      const bytes = uploads.get(body.storage_key);
      if (!bytes) return j(409, { error: "O arquivo não chegou ao armazenamento. Envie de novo." });
      uploads.delete(body.storage_key);
      const sha = crypto.createHash("sha256").update(bytes).digest("hex");
      if (!body.storage_key.includes(sha)) return j(200, { ok: false, status: "rejected", reason: "O arquivo recebido não confere com o hash declarado." });
      let info; try { info = sanitizer.inspect(new Uint8Array(bytes)); } catch (e) { return j(200, { ok: false, status: "rejected", reason: e.message }); }
      if (info.findings.length) return j(200, { ok: false, status: "rejected", reason: `O arquivo ainda tem metadados de texto (${info.findings.map((f) => f.kind).join(", ")}).` });
      known.add(sha);
      const n = images.filter((i) => i.batch_id === body.batch_id).length + 1; const img = addImage(n, "nao_atribuida", body.batch_id); image_versions.find((v) => v.image_id === img.id).sha256 = sha;
      audit(s.user, "UPLOAD_CONCLUIDO", "batch"); return j(200, { ok: true, status: "uploaded", code: img.code, image_id: img.id, image_version_id: image_versions.find((v) => v.image_id === img.id).id });
    }
    case "r2-download-url": {
      const urls = {}; for (const v of body.image_version_ids || []) urls[v] = `http://localhost:${PORT}/assets/img/slide-sample.svg`;
      return j(200, { urls, expires_in: 300 });
    }
    default: return j(404, { error: "Função desconhecida." });
  }
}

// ---------------------------------------------------------------- HTTP
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };
function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "Content-Range", ...headers });
  res.end(body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body));
}
function readBody(req) { return new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); }); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (req.method === "OPTIONS") return send(res, 204);
  const p = url.pathname;
  try {
    if (p.startsWith("/r2/") && req.method === "PUT") { uploads.set(decodeURIComponent(p.slice(4)), await readBody(req)); return send(res, 200, ""); }
    if (p.startsWith("/auth/v1/token")) {
      const b = JSON.parse((await readBody(req)).toString() || "{}"); const u = refreshTokens.get(b.refresh_token);
      if (!u) return send(res, 400, { error_description: "Invalid Refresh Token" });
      const old = [...sessions.entries()].find(([, s]) => s.user === u); const sid = old?.[1].sid ?? id();
      const { access, refresh } = issue(u, sid); sessions.get(access).verified = old?.[1].verified ?? false; refreshTokens.set(refresh, u);
      return send(res, 200, { access_token: access, refresh_token: refresh });
    }
    if (p === "/auth/v1/logout") return send(res, 204);
    if (p === "/auth/v1/recover") return send(res, 200, {});
    if (p === "/auth/v1/user" && req.method === "PUT") return send(res, 200, { id: "x" });
    const s = who(req);
    if (p.startsWith("/rest/v1/rpc/")) {
      const body = JSON.parse((await readBody(req)).toString() || "{}");
      const out = rpc(p.split("/").pop(), body, s);
      if (out?.error && typeof out.error === "object") return send(res, out.error.code === "42501" ? 401 : 400, out.error);
      return send(res, 200, out === undefined ? null : out);
    }
    if (p.startsWith("/rest/v1/")) {
      if (!s?.verified) return send(res, 401, { message: "JWT inválido", code: "PGRST301" });
      if (req.method === "POST") {
        const row = JSON.parse((await readBody(req)).toString());
        const t = TABLES[p.split("/").pop()]; if (row.request_id && t.some((r) => r.request_id === row.request_id)) return send(res, 201, "");
        if (p.endsWith("/batches")) row.created_by = s.user.id;
        t.push({ id: id(), created_at: now(), status: "ativo", ...row }); return send(res, 201, "");
      }
      const r = restGet(url, s.user); return send(res, r.status, r.body, r.headers);
    }
    if (p.startsWith("/functions/v1/")) {
      const body = JSON.parse((await readBody(req)).toString() || "{}");
      const r = await fn(p.split("/").pop(), body, req, s); return send(res, r.status, r.body);
    }
    // estáticos
    let file = path.join(root, p === "/" ? "index.html" : p);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end("404"); }
    if (path.basename(file) === "config.js" && process.env.MOCK) {
      res.writeHead(200, { "Content-Type": MIME[".js"] });
      return res.end(`window.SEGMENTA_CONFIG={supabaseUrl:"http://localhost:${PORT}",supabaseKey:"mock-publishable-key",idleMinutes:30};`);
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e); send(res, 500, { message: String(e) }); }
});
server.listen(PORT, () => console.log(`Mock em http://localhost:${PORT} (MOCK=1 troca o config.js pelo do mock)`));
