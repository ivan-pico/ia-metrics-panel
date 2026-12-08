// Ajustes del panel: preferencias de visualización (navegador) y precios y facturación (servidor, pricing.json).
import { h, fmt, toast, confirmModal } from "../util.js";
import { getPref, setPref, displayUser } from "../prefs.js";
import { api } from "../api.js";
import { infoTip } from "./shared.js";

function radioGroup(name, legend, value, options, onChange) {
  return h("fieldset", { class: "radio-group" },
    h("legend", { text: legend }),
    options.map((o) => {
      const input = h("input", { type: "radio", name, value: o.value, checked: o.value === value });
      input.addEventListener("change", () => { if (input.checked) onChange(o.value); });
      return h("label", { class: "radio-option" }, input,
        h("span", {}, h("b", { text: o.label }), o.help ? h("small", { text: o.help }) : null));
    }));
}

// ---------------------------------------------------------------- estado de precios
// Se guarda fuera de render() para que un repintado (cambio de tema, de tamaño, de preferencia)
// no pierda lo que se está editando.
const PRICE_FIELDS = [
  ["input", "Entrada"], ["output", "Salida"], ["cache_read", "Caché lectura"],
  ["cache_write_5m", "Caché esc. 5 min"], ["cache_write_1h", "Caché esc. 1 h"],
];
const st = { status: "idle", payload: null, draft: null, dirty: false, saving: false, errors: [] };
const clone = (o) => JSON.parse(JSON.stringify(o));

async function loadPricing(ctx) {
  st.status = "loading";
  try {
    st.payload = await api.pricing();
    st.draft = clone(st.payload.pricing);
    st.draft.users ||= {};
    st.dirty = false; st.errors = []; st.status = "ready";
  } catch (e) {
    st.status = "error"; st.errors = [e.message];
  }
  if (ctx.state.view === "settings") ctx.rerender();
}

function markDirty() {
  st.dirty = true;
  for (const el of document.querySelectorAll("[data-save-bar]")) el.dataset.dirty = "true";
}

async function save(ctx) {
  st.saving = true; st.errors = [];
  ctx.rerender();
  try {
    st.payload = await api.savePricing(st.draft);
    st.draft = clone(st.payload.pricing);
    st.draft.users ||= {};
    st.dirty = false;
    toast("Precios guardados. Recalculando el panel…");
    await ctx.reload(); // recalcula costes en todas las vistas
  } catch (e) {
    st.errors = [e.message, ...(e.details || [])];
    toast("No se guardó: " + e.message);
  } finally {
    st.saving = false;
    if (ctx.state.view === "settings") ctx.rerender();
  }
}

function saveBar(ctx) {
  const bar = h("div", { class: "save-bar", "data-save-bar": "", dataset: { dirty: String(st.dirty) } },
    h("span", { class: "save-state", "aria-live": "polite" }));
  const saveBtn = h("button", { class: "btn primary", type: "button", text: st.saving ? "Guardando…" : "Guardar", disabled: st.saving });
  saveBtn.addEventListener("click", () => save(ctx));
  const discard = h("button", { class: "btn", type: "button", text: "Descartar cambios", disabled: st.saving });
  discard.addEventListener("click", () => { st.draft = clone(st.payload.pricing); st.draft.users ||= {}; st.dirty = false; st.errors = []; ctx.rerender(); });
  bar.append(discard, saveBtn);
  return bar;
}

/** Campo numérico de precio: vacío = sin confirmar (null). */
function priceInput(obj, key, label, { step = "any", min = 0 } = {}) {
  const v = obj[key];
  const input = h("input", { type: "number", min, step, inputmode: "decimal", value: v == null ? "" : String(v), "aria-label": label, placeholder: "—" });
  input.addEventListener("input", () => {
    const raw = input.value.trim();
    const n = raw === "" ? null : Number(raw);
    input.classList.toggle("invalid", n != null && (!isFinite(n) || n < min));
    obj[key] = n != null && isFinite(n) ? n : null;
    markDirty();
  });
  return input;
}

function sameAsDefault(m, def) {
  if (!def) return false;
  const eq = (a, b) => (a ?? null) === (b ?? null);
  if (!PRICE_FIELDS.every(([f]) => eq(m[f], def[f])) || !eq(m.fast_multiplier, def.fast_multiplier)) return false;
  const lc = m.long_context, dl = def.long_context;
  if (!lc && !dl) return true;
  if (!lc || !dl) return false;
  return eq(lc.threshold_tokens, dl.threshold_tokens) && PRICE_FIELDS.every(([f]) => eq(lc[f], dl[f]));
}

function modelStatus(id, m) {
  const def = st.payload.defaults.models[id];
  const missing = PRICE_FIELDS.some(([f]) => m[f] == null) || (m.long_context && PRICE_FIELDS.some(([f]) => m.long_context[f] == null));
  if (missing) return { cls: "warn", text: "Sin confirmar" };
  if (!def) return { cls: "own", text: "Propio" };
  return sameAsDefault(m, def) ? { cls: "ok", text: "Oficial" } : { cls: "mod", text: "Modificado" };
}

function sourceCell(o) {
  if (!o.source && !o.checked) return h("span", { class: "muted", text: "—" });
  const label = o.checked ? `consultado ${fmt.day(o.checked)}` : "fuente";
  if (o.source && /^https:\/\//.test(o.source)) {
    return h("a", { href: o.source, target: "_blank", rel: "noopener noreferrer", title: o.source, text: label });
  }
  return h("span", { text: label });
}

// ---------------------------------------------------------------- tarjetas
function modelsCard(ctx) {
  const models = st.draft.models;
  const seen = new Set(st.payload.seen_models || []);
  const ids = Object.keys(models).sort((a, b) => (seen.has(b) - seen.has(a)) || a.localeCompare(b));
  const rows = [];
  for (const id of ids) {
    const m = models[id];
    const status = modelStatus(id, m);
    const del = h("button", { class: "linkbtn", type: "button", text: "Quitar", "aria-label": `Quitar ${id}` });
    del.addEventListener("click", () => { delete models[id]; markDirty(); ctx.rerender(); });
    rows.push(h("tr", {},
      h("th", { scope: "row" }, h("b", { text: m.label || id }), h("small", { text: id }), seen.has(id) ? h("span", { class: "tag", text: "en uso" }) : null),
      PRICE_FIELDS.map(([f, l]) => h("td", { class: "num" }, priceInput(m, f, `${id}: ${l}`))),
      h("td", { class: "num" }, priceInput(m, "fast_multiplier", `${id}: multiplicador modo rápido`, { min: 1 })),
      h("td", {}, h("span", { class: `status ${status.cls}`, text: status.text })),
      h("td", {}, sourceCell(m)),
      h("td", {}, del)));
    if (m.long_context) {
      const lc = m.long_context;
      rows.push(h("tr", { class: "subrow" },
        h("th", { scope: "row" }, h("small", { text: `Prompts de más de ${fmt.int(lc.threshold_tokens)} tokens` })),
        PRICE_FIELDS.map(([f, l]) => h("td", { class: "num" }, priceInput(lc, f, `${id} contexto largo: ${l}`))),
        h("td", { colspan: 4 }, h("small", { class: "muted", text: "Se aplica a toda la consulta cuando el prompt (entrada + caché) supera el umbral." }))));
    }
  }
  // Modelos que aparecen en los datos pero no tienen precio.
  const missing = [...seen].filter((id) => !models[id]);
  const addInput = h("input", { type: "text", placeholder: "id del modelo, p. ej. claude-opus-5-5", "aria-label": "Id del modelo a añadir", list: "seen-models" });
  const addBtn = h("button", { class: "btn", type: "button", text: "Añadir modelo" });
  addBtn.addEventListener("click", () => {
    const id = addInput.value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,80}$/.test(id)) { toast("Id de modelo no válido"); return; }
    if (models[id]) { toast("Ese modelo ya está en la tabla"); return; }
    models[id] = { label: id, input: null, output: null, cache_read: null, cache_write_5m: null, cache_write_1h: null, source: "manual", checked: null };
    markDirty(); ctx.rerender();
  });

  return h("section", { class: "card settings-card wide" },
    h("div", { class: "card-head" }, h("div", {},
      h("h3", {}, "Precios por modelo ", infoTip("precios-modelo")),
      h("p", { text: "USD por millón de tokens. Un precio vacío queda «sin confirmar» y ese modelo usa el coste que calcula Claude Code." }))),
    missing.length ? h("div", { class: "notice warning" }, h("span", { class: "ico", text: "!" }),
      h("p", { text: `Modelos en los datos sin precio: ${missing.join(", ")}. Se usa su cost_usd hasta que los añadas.` })) : null,
    h("div", { class: "table-wrap" }, h("table", { class: "data price-table" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col", text: "Modelo" }),
        PRICE_FIELDS.map(([, l]) => h("th", { scope: "col", class: "num", text: l })),
        h("th", { scope: "col", class: "num", text: "× rápido" }),
        h("th", { scope: "col", text: "Estado" }), h("th", { scope: "col", text: "Fuente" }), h("th", { scope: "col", text: "" }))),
      h("tbody", {}, rows))),
    h("datalist", { id: "seen-models" }, missing.map((id) => h("option", { value: id }))),
    h("div", { class: "table-tools add-row" }, addInput, addBtn),
    saveBar(ctx));
}

function plansCard(ctx) {
  const plans = st.draft.plans;
  const used = new Set(Object.values(st.draft.users || {}).map((b) => b.plan).filter(Boolean));
  const rows = Object.entries(plans).map(([id, p]) => {
    const label = h("input", { type: "text", value: p.label || "", "aria-label": `${id}: nombre` });
    label.addEventListener("input", () => { p.label = label.value; markDirty(); });
    const plus = h("input", { type: "checkbox", checked: !!p.plus_api, "aria-label": `${id}: se suma el uso a precio de API` });
    plus.addEventListener("change", () => { p.plus_api = plus.checked; markDirty(); });
    const del = h("button", { class: "linkbtn", type: "button", text: "Quitar", disabled: used.has(id), title: used.has(id) ? "Hay usuarios asignados a este plan" : null });
    del.addEventListener("click", () => { delete plans[id]; markDirty(); ctx.rerender(); });
    return h("tr", {},
      h("th", { scope: "row" }, h("small", { text: id })),
      h("td", {}, label),
      h("td", { class: "num" }, priceInput(p, "monthly_usd", `${id}: USD al mes`)),
      h("td", { class: "center" }, plus),
      h("td", {}, h("small", { class: "muted", text: p.note || "" })),
      h("td", {}, sourceCell(p)),
      h("td", {}, del));
  });
  const idIn = h("input", { type: "text", placeholder: "id, p. ej. team_custom", "aria-label": "Id del plan nuevo" });
  const add = h("button", { class: "btn", type: "button", text: "Añadir plan" });
  add.addEventListener("click", () => {
    const id = idIn.value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(id)) { toast("Id de plan no válido"); return; }
    if (plans[id]) { toast("Ese plan ya existe"); return; }
    plans[id] = { label: id, monthly_usd: null, plus_api: false, note: "", source: "manual", checked: null };
    markDirty(); ctx.rerender();
  });
  return h("section", { class: "card settings-card wide" },
    h("div", { class: "card-head" }, h("div", {},
      h("h3", {}, "Planes de suscripción ", infoTip("planes-suscripcion")),
      h("p", { text: "Cuota en USD por persona y mes. Marca «+ API» si el plan cobra además el uso a precio de API (Enterprise)." }))),
    h("div", { class: "table-wrap" }, h("table", { class: "data price-table" },
      h("thead", {}, h("tr", {}, ["Id", "Nombre", "USD/mes", "+ API", "Nota", "Fuente", ""].map((l, i) =>
        h("th", { scope: "col", class: i === 2 ? "num" : i === 3 ? "center" : "", text: l })))),
      h("tbody", {}, rows))),
    h("div", { class: "table-tools add-row" }, idIn, add),
    saveBar(ctx));
}

function usersCard(ctx) {
  const plans = st.draft.plans;
  const detected = st.payload.detected_plans || {};
  const names = { users: st.payload.users };
  const effective = st.payload.billing || {};
  const users = Object.keys(detected).sort((a, b) => displayUser(a, names).localeCompare(displayUser(b, names), "es"));
  const planOpts = (cur) => Object.entries(plans).map(([id, p]) => h("option", { value: id, text: `${p.label || id} · ${fmt.usd(p.monthly_usd)}/mes`, selected: id === cur }));
  const rows = users.map((u) => {
    const saved = st.draft.users[u];
    const auto = effective[u] || {};
    const mode = h("select", { "aria-label": `${u}: modo de facturación` },
      h("option", { value: "", text: "Automático (según plan detectado)", selected: !saved }),
      h("option", { value: "api", text: "API · pago por tokens", selected: saved?.mode === "api" }),
      h("option", { value: "subscription", text: "Suscripción · cuota fija", selected: saved?.mode === "subscription" }));
    const planSel = h("select", { "aria-label": `${u}: plan`, disabled: saved?.mode !== "subscription" }, planOpts(saved?.plan || auto.plan));
    mode.addEventListener("change", () => {
      if (!mode.value) delete st.draft.users[u];
      else st.draft.users[u] = mode.value === "subscription" ? { mode: "subscription", plan: planSel.value || Object.keys(plans)[0] } : { mode: "api" };
      planSel.disabled = mode.value !== "subscription";
      markDirty();
    });
    planSel.addEventListener("change", () => { if (st.draft.users[u]) st.draft.users[u].plan = planSel.value; markDirty(); });
    const eff = auto.mode === "subscription" ? `Suscripción · ${plans[auto.plan]?.label || auto.plan}` : "API";
    return h("tr", {},
      h("th", { scope: "row", text: displayUser(u, names) }),
      h("td", { text: detected[u] || "—" }),
      h("td", {}, mode), h("td", {}, planSel),
      h("td", {}, h("span", { text: eff }), h("small", { class: "muted", text: ` (${auto.source || "—"})` })));
  });
  return h("section", { class: "card settings-card wide" },
    h("div", { class: "card-head" }, h("div", {},
      h("h3", {}, "Facturación por usuario ", infoTip("coste-real")),
      h("p", { text: "Por defecto se deduce del plan que envía Claude Code (anthropic.plan). Fíjalo a mano si alguien paga por API o tiene otro plan." }))),
    users.length ? h("div", { class: "table-wrap" }, h("table", { class: "data price-table" },
      h("thead", {}, h("tr", {}, ["Usuario", "Plan detectado", "Modo", "Plan", "Se aplica ahora"].map((l) => h("th", { scope: "col", text: l })))),
      h("tbody", {}, rows))) : h("p", { class: "muted", text: "Todavía no hay usuarios en los datos." }),
    saveBar(ctx));
}

function pricingSection(ctx) {
  if (st.status === "idle") { loadPricing(ctx); }
  if (st.status === "idle" || st.status === "loading") return [h("section", { class: "card settings-card wide" }, h("p", { text: "Cargando precios…" }))];
  if (st.status === "error" && !st.draft) {
    const retry = h("button", { class: "btn", type: "button", text: "Reintentar" });
    retry.addEventListener("click", () => loadPricing(ctx));
    return [h("div", { class: "notice critical" }, h("span", { class: "ico", text: "!" }), h("div", {}, h("p", { text: "No se pudieron cargar los precios: " + st.errors[0] }), retry))];
  }
  const restore = h("button", { class: "btn", type: "button", text: "Restaurar precios oficiales" });
  restore.addEventListener("click", async () => {
    const ok = await confirmModal("Restaurar precios oficiales",
      "Sustituye la tabla de modelos y planes por los valores oficiales guardados en pricing.defaults.json. La facturación por usuario se mantiene. No se aplica hasta que pulses Guardar.",
      "Restaurar");
    if (!ok) return;
    const def = clone(st.payload.defaults);
    st.draft.models = def.models; st.draft.plans = def.plans; st.draft.plan_map = def.plan_map;
    for (const [u, b] of Object.entries(st.draft.users)) if (b.mode === "subscription" && !def.plans[b.plan]) delete st.draft.users[u];
    st.dirty = true; ctx.rerender();
    toast("Precios oficiales cargados. Pulsa Guardar para aplicarlos.");
  });
  const head = h("div", { class: "section-head" },
    h("div", {}, h("h2", { text: "Precios y facturación" }),
      h("p", { text: "Se guardan en el servidor (pricing.json), así todo el que use este panel ve las mismas cifras. Moneda: USD." })),
    restore);
  const errs = st.errors.length ? h("div", { class: "notice critical", role: "alert" }, h("span", { class: "ico", text: "!" }),
    h("div", {}, h("p", { text: st.errors[0] }), st.errors.length > 1 ? h("ul", {}, st.errors.slice(1).map((e) => h("li", { text: e }))) : null)) : null;
  return [head, errs, modelsCard(ctx), plansCard(ctx), usersCard(ctx)].filter(Boolean);
}

export default {
  id: "settings",
  title: "Ajustes",
  render(ctx) {
    const head = h("div", { class: "view-head" }, h("h2", { text: "Ajustes" }),
      h("p", { text: "Las preferencias de visualización se guardan en este navegador; los precios, en el servidor." }));

    const users = Object.keys(ctx.data?.users || {});
    const example = users[0];
    const exampleProject = Object.keys(ctx.data?.projects || {})[0];
    const privacy = h("section", { class: "card settings-card" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Privacidad" }),
        h("p", { text: "Cómo se identifica a cada persona y cada proyecto en tablas, filtros y gráficos." }))),
      radioGroup("userDisplay", "Mostrar usuarios como", getPref("userDisplay"), [
        { value: "pseudo", label: "Seudónimo", help: `Código estable por persona${example ? `, p. ej. ${example}` : ""}. Recomendado para informes y presentaciones.` },
        { value: "email", label: "Email completo", help: "Muestra el email o identificador de la cuenta tal como llega en la telemetría." },
      ], (v) => setPref("userDisplay", v)),
      h("div", { class: "notice warning", style: { marginTop: "12px" } }, h("span", { class: "ico", text: "!" }),
        h("div", {}, h("p", { text: "Mostrar emails identifica a personas concretas." }),
          h("p", { text: "En un despliegue de empresa, informa antes a la plantilla y a su representación, y comparte solo agregados por equipo." }))),
      h("div", { style: { marginTop: "16px" } }, radioGroup("projectDisplay", "Mostrar proyectos como", getPref("projectDisplay"), [
        { value: "pseudo", label: "Seudónimo", help: `Nombre ficticio estable por proyecto${exampleProject ? `, p. ej. ${exampleProject}` : ""}. Es el único que se publica.` },
        { value: "real", label: "Nombre real", help: "Nombre del repositorio. Solo se ve en este panel local." },
      ], (v) => setPref("projectDisplay", v))));

    return [head, h("div", { class: "grid settings-grid" }, privacy), ...pricingSection(ctx)];
  },
};
