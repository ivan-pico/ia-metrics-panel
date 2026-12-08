// Agregaciones comunes a varias vistas.
import { dayRange, groupBy, sum, h, entityColor } from "../util.js";
import { concept } from "../glossary.js";

export const tokTotal = (r) => r.input + r.output + r.cache_read + r.cache_creation;

/** Días del rango seleccionado (o del rango de datos si el filtro está vacío). */
export function rangeDays(ctx) {
  return dayRange(ctx.state.from, ctx.state.to);
}

/** Matriz series×días a partir de filas con ts. */
export function dailySeries(rows, days, { by, value = () => 1, kind = "model" } = {}) {
  const idx = new Map(days.map((d, i) => [d, i]));
  if (!by) {
    const vals = days.map(() => 0);
    for (const r of rows) { const i = idx.get(r.ts.slice(0, 10)); if (i != null) vals[i] += value(r); }
    return [{ name: "Total", color: "var(--series-1)", values: vals }];
  }
  const groups = groupBy(rows, by);
  return [...groups.keys()].sort().map((k) => {
    const vals = days.map(() => 0);
    for (const r of groups.get(k)) { const i = idx.get(r.ts.slice(0, 10)); if (i != null) vals[i] += value(r); }
    return { name: k, color: entityColor(kind, k), values: vals };
  });
}

/** Aviso del panel público junto a los desgloses por proyecto. */
export function fictitiousNote() {
  return h("p", { class: "muted", text: "Nombres de proyecto ficticios por privacidad" });
}

export function noData(ctx) {
  return h("section", { class: "card" }, h("div", { class: "empty-state" },
    h("h3", { text: "Todavía no hay consultas en este periodo" }),
    h("p", {}, "Amplía el rango de fechas o usa Claude Code con la telemetría activada. ",
      h("a", { href: "#config", text: "Ver configuración" }), " · ", h("a", { href: "#collector", text: "Estado del colector" }))));
}

/** Tarjeta KPI. `info` (opcional) es el id de un concepto del glosario: añade el icono "i". */
export function kpi(label, value, sub, info) {
  return h("div", { class: "card kpi" },
    h("div", { class: "label" }, h("span", { text: label }), info ? infoTip(info) : null),
    h("div", { class: "value", text: value }), sub ? h("div", { class: "sub", text: sub }) : null);
}

/** Añade el icono "i" al título (h3) de una tarjeta creada con chartCard. */
export function withInfo(card, id) {
  card.querySelector(".card-head h3")?.append(infoTip(id));
  return card;
}

// ---------- Popover de información ("i") ----------
let pop = null;       // elemento flotante único
let popOwner = null;  // botón que lo abrió
let pinned = false;   // abierto con click: no se cierra al salir el ratón
let hideTimer = null;
let suppressFocus = false; // al devolver el foco tras Esc no se reabre

function ensurePop() {
  if (pop) return pop;
  pop = h("div", { class: "info-pop", role: "tooltip", id: "info-pop", hidden: true });
  pop.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  pop.addEventListener("mouseleave", () => { if (!pinned) scheduleHide(); });
  document.body.append(pop);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pop && !pop.hidden) { const o = popOwner; hidePop(); suppressFocus = true; o?.focus(); suppressFocus = false; }
  });
  document.addEventListener("pointerdown", (e) => {
    if (!pop || pop.hidden) return;
    if (pop.contains(e.target) || popOwner?.contains(e.target)) return;
    hidePop();
  });
  window.addEventListener("scroll", () => { if (pop && !pop.hidden) hidePop(); }, true);
  window.addEventListener("resize", () => { if (pop && !pop.hidden) hidePop(); });
  window.addEventListener("hashchange", () => hidePop());
  return pop;
}

function hidePop() {
  clearTimeout(hideTimer);
  if (!pop) return;
  pop.hidden = true;
  popOwner?.setAttribute("aria-expanded", "false");
  popOwner = null; pinned = false;
}
function scheduleHide() { clearTimeout(hideTimer); hideTimer = setTimeout(hidePop, 180); }

function showPop(btn, id) {
  const c = concept(id);
  if (!c) return;
  ensurePop();
  clearTimeout(hideTimer);
  if (popOwner && popOwner !== btn) popOwner.setAttribute("aria-expanded", "false");
  popOwner = btn;
  btn.setAttribute("aria-expanded", "true");
  pop.replaceChildren(
    h("strong", { text: c.term }),
    h("p", { text: c.short }),
    h("a", { class: "info-pop-link", href: `#docs/${c.id}` }, "Ver documentación ", h("span", { "aria-hidden": "true", text: "→" })));
  pop.hidden = false;
  // Posición: debajo del botón; si no cabe, encima. Siempre dentro de la ventana.
  const m = 8, r = btn.getBoundingClientRect();
  pop.style.left = "0px"; pop.style.top = "0px";
  const pw = pop.offsetWidth, ph = pop.offsetHeight, vw = innerWidth, vh = innerHeight;
  let left = Math.min(Math.max(m, r.left + r.width / 2 - pw / 2), vw - pw - m);
  let top = r.bottom + 6;
  if (top + ph > vh - m) top = Math.max(m, r.top - ph - 6);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

/** Botón "i" accesible con descripción breve y enlace a la documentación del concepto. */
export function infoTip(id) {
  const c = concept(id);
  if (!c) { console.warn("Concepto de glosario desconocido:", id); return null; }
  const btn = h("button", { class: "info-btn", type: "button", "aria-label": `Qué es: ${c.term}`, "aria-describedby": "info-pop", "aria-expanded": "false", text: "i" });
  btn.addEventListener("mouseenter", () => { if (!pinned || popOwner !== btn) { pinned = false; showPop(btn, id); } });
  btn.addEventListener("mouseleave", () => { if (!pinned) scheduleHide(); });
  btn.addEventListener("focus", () => { if (!suppressFocus && popOwner !== btn) showPop(btn, id); });
  btn.addEventListener("blur", (e) => { if (!pinned && !pop?.contains(e.relatedTarget)) scheduleHide(); });
  btn.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (popOwner === btn && pinned) { hidePop(); return; }
    showPop(btn, id); pinned = true;
  });
  return btn;
}

export function metricsTotals(md) {
  const vals = Object.values(md || {});
  const k = (f) => sum(vals, (v) => v[f]);
  return {
    sessions: k("sessions"), active: k("active_time_s"), activeUser: k("active_user_s"), activeCli: k("active_cli_s"),
    commits: k("commits"), prs: k("prs"), added: k("lines_added"), removed: k("lines_removed"),
    accept: k("edits_accept"), reject: k("edits_reject"),
  };
}
