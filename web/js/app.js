// Arranque: navegación, filtro de fechas global, carga de datos y estado del colector.
import { h, presetRange, registerEntities, fmt, toast } from "./util.js";
import { hideTip } from "./charts.js";
import { api } from "./api.js";
import overview from "./views/overview.js";
import analysis from "./views/analysis.js";
import forecast from "./views/forecast.js";
import prompts from "./views/prompts.js";
import collector from "./views/collector.js";
import config from "./views/config.js";
import users from "./views/users.js";
import settings from "./views/settings.js";
import docs from "./views/docs.js";
import { onPrefChange } from "./prefs.js";

const ALL_VIEWS = [overview, analysis, users, forecast, prompts, collector, config, docs, settings];
// Vistas que necesitan el servidor local (se ocultan en modo estático).
const SERVER_ONLY = new Set(["collector", "config", "settings"]);
let VIEWS = ALL_VIEWS;
const ICONS = {
  overview: "M3 13h4v8H3zM10 9h4v12h-4zM17 4h4v17h-4z",
  analysis: "M3 3v18h18M7 15l4-4 3 3 5-6",
  forecast: "M3 17l6-6 4 4 8-8M15 7h6v6",
  prompts: "M4 5h16v11H8l-4 4z",
  collector: "M4 6h16v5H4zM4 13h16v5H4zM8 8.5h.01M8 15.5h.01",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  docs: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5M8 7h8M8 11h6",
  settings: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  config: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.8-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 4.6 15H4.5a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 11.4 4.6V4.5a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V11a2 2 0 1 1 0 4z",
};

const state = {
  preset: localStorage.getItem("iam.preset") || "28d",
  from: null,
  to: null,
  data: null,
  collector: null,
  view: "overview",
  anchor: null, // ancla dentro de la documentación (#docs/<ancla>)
  filters: {}, // filtros del análisis extendido (modelo, origen, sesión, usuario)
};

/** Enrutado por hash: #vista o #vista/param (#docs/<ancla>, #analysis/user=<seudónimo>). */
function applyHash() {
  const raw = (location.hash || "#overview").slice(1);
  const i = raw.indexOf("/");
  const view = i < 0 ? raw : raw.slice(0, i);
  const param = i < 0 ? "" : raw.slice(i + 1);
  state.view = view || "overview";
  state.anchor = null;
  if (view === "docs") state.anchor = param ? decodeURIComponent(param) : null;
  if (view === "analysis" && param) {
    const p = new URLSearchParams(param);
    if (p.get("user")) state.filters = { user: p.get("user") };
  }
}
applyHash();

const $ = (id) => document.getElementById(id);
const content = $("content");

function applyPreset(p) {
  state.preset = p;
  const r = presetRange(p);
  state.from = r.from; state.to = r.to;
  localStorage.setItem("iam.preset", p);
  syncDateInputs();
}
function syncDateInputs() {
  $("date-from").value = state.from;
  $("date-to").value = state.to;
  for (const b of document.querySelectorAll("#presets button")) b.setAttribute("aria-pressed", String(b.dataset.preset === state.preset));
}

function buildNav() {
  const nav = $("nav");
  nav.replaceChildren(...VIEWS.map((v) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2"); svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", ICONS[v.id]); svg.append(p);
    const sep = v.id === "docs" ? h("div", { class: "nav-sep", role: "separator" }) : null;
    return [sep, h("a", { class: "nav-item", href: `#${v.id}`, dataset: { view: v.id } }, svg, h("span", { text: v.title }),
      v.experimental ? h("span", { class: "badge exp", style: { marginLeft: "auto" }, text: "β" }) : null)];
  }).flat().filter(Boolean));
}

function render() {
  hideTip();
  const view = VIEWS.find((v) => v.id === state.view) || VIEWS[0];
  state.view = view.id;
  $("view-title").textContent = view.title;
  document.title = `${view.title} · Métricas de IA`;
  for (const a of document.querySelectorAll(".nav-item")) {
    if (a.dataset.view === view.id) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const ctx = { state, data: state.data, reload: loadData, refreshCollector, rerender: render };
  let nodes;
  try {
    nodes = view.render(ctx);
  } catch (e) {
    console.error(e);
    nodes = h("div", { class: "notice critical" }, h("span", { class: "ico", text: "!" }), h("p", { text: "Error al pintar la vista: " + e.message }));
  }
  const desc = api.static && view.description ? h("p", { class: "view-desc", text: view.description }) : null;
  // La descripción (solo en el panel público) va justo bajo el título (primer nodo) con icono de información.
  const list = [].concat(nodes);
  if (desc) {
    const ns = "http://www.w3.org/2000/svg", ic = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", class: "callout-ico", "aria-hidden": "true" })) ic.setAttribute(k, v);
    for (const d of ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 8h.01"]) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); ic.append(p); }
    desc.prepend(ic);
    list.splice(1, 0, desc);
  }
  content.replaceChildren(...list.filter(Boolean));
  for (const c of content.querySelectorAll(".card")) if (c._render) c._render();
}

async function loadData() {
  content.classList.add("loading");
  const btn = $("refresh");
  btn.classList.add("spin"); btn.disabled = true;
  try {
    state.data = await api.data(state.from, state.to);
    registerEntities("model", Object.keys(groupModels(state.data)));
    registerEntities("source", state.data.requests.map((r) => r.source));
    $("generated-at").textContent = "Datos: " + fmt.datetime(state.data.generated_at);
  } catch (e) {
    toast("No se pudieron cargar los datos: " + e.message);
  } finally {
    content.classList.remove("loading");
    btn.classList.remove("spin"); btn.disabled = false;
  }
  render();
  refreshCollector();
}
function groupModels(d) {
  // Los colores de modelo se fijan sobre el histórico completo visible, en orden alfabético.
  const o = {};
  for (const r of d.requests) o[r.model] = 1;
  return o;
}

async function refreshCollector() {
  if (api.static) return null;
  try {
    const st = await api.status();
    state.collector = st;
    const pill = $("collector-pill");
    const labels = { running: "Colector activo", paused: "Colector en pausa", exited: "Colector parado", absent: "Colector no creado" };
    pill.querySelector(".dot").className = "dot " + st.state;
    pill.querySelector("span:last-child").textContent = labels[st.state] || `Colector: ${st.state}`;
  } catch {
    $("collector-pill").querySelector("span:last-child").textContent = "Colector: sin respuesta";
  }
  return state.collector;
}

function initTheme() {
  $("theme-toggle").addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme
      || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("iam.theme", next);
    render();
  });
}

async function init() {
  await api.ready;
  if (api.static) {
    VIEWS = ALL_VIEWS.filter((v) => !SERVER_ONLY.has(v.id));
    $("collector-pill").hidden = true;
  }
  buildNav();
  initTheme();
  applyPreset(state.preset);
  for (const b of document.querySelectorAll("#presets button")) b.addEventListener("click", () => { applyPreset(b.dataset.preset); loadData(); });
  for (const id of ["date-from", "date-to"]) {
    $(id).addEventListener("change", () => {
      const f = $("date-from").value, t = $("date-to").value;
      if (!f || !t) return;
      if (f > t) { toast("La fecha inicial es posterior a la final"); return; }
      state.from = f; state.to = t; state.preset = "custom";
      syncDateInputs();
      loadData();
    });
  }
  $("refresh").addEventListener("click", loadData);
  onPrefChange(() => render());
  window.addEventListener("hashchange", () => { applyHash(); render(); content.focus({ preventScroll: true }); window.scrollTo(0, 0); });
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(render, 150); });
  if (!api.static) setInterval(refreshCollector, 15000);
  loadData();
}

init();
