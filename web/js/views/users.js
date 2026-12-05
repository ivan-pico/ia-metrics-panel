// Usuarios: lista filtrable y panel lateral con el resumen de cada persona.
import { h, s, fmt, sum, groupBy, entityColor, shortId, dayRange } from "../util.js";
import { hBars, showTip, hideTip } from "../charts.js";
import { dataTable } from "../table.js";
import { displayUser } from "../prefs.js";

const tokTotal = (r) => r.input + r.output + r.cache_read + r.cache_creation;

/** Agrega por usuario todo lo del periodo (consultas, prompts, métricas). */
function aggregate(d) {
  const by = new Map();
  const get = (u) => {
    if (!by.has(u)) by.set(u, { user: u, n: 0, cost: 0, tokens: 0, sessions: new Set(), last: null, prompts: 0, active: 0 });
    return by.get(u);
  };
  const touch = (o, ts) => { if (!o.last || ts > o.last) o.last = ts; };
  for (const r of d.requests) {
    const o = get(r.user || "—");
    o.n++; o.cost += r.cost; o.tokens += tokTotal(r);
    if (r.session) o.sessions.add(r.session);
    touch(o, r.ts);
  }
  for (const p of d.prompts) { const o = get(p.user || "—"); o.prompts++; if (p.session) o.sessions.add(p.session); touch(o, p.ts); }
  for (const [u, days] of Object.entries(d.metrics_daily_by_user || {})) {
    const act = sum(Object.values(days), (v) => v.active_time_s);
    if (act > 0 || by.has(u)) get(u).active = act;
  }
  return [...by.values()].map((o) => ({ ...o, sessionsN: o.sessions.size }));
}

/** Mini gráfico de línea (sparkline) con área tenue y tooltip por punto. */
function sparkline(container, days, values, { valueFmt = fmt.int, unit = "consultas" } = {}) {
  const width = Math.max(220, container.clientWidth || 300), height = 56, pad = 4;
  const max = Math.max(...values, 0);
  if (!days.length || !(max > 0)) { container.replaceChildren(h("p", { class: "mini-empty", text: "Sin actividad en el periodo" })); return; }
  const n = days.length;
  const x = (i) => pad + (n === 1 ? (width - 2 * pad) / 2 : (i / (n - 1)) * (width - 2 * pad));
  const y = (v) => height - pad - (v / max) * (height - 2 * pad);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img", "aria-label": `Consultas por día, máximo ${valueFmt(max)}` },
    s("path", { class: "spark-area", d: `M${x(0)},${height - pad}L${pts.join("L")}L${x(n - 1)},${height - pad}Z` }),
    s("polyline", { class: "spark-line", points: pts.join(" ") }));
  values.forEach((v, i) => {
    const dot = s("circle", { class: "mark spark-dot", cx: x(i), cy: y(v), r: v === max ? 3 : 2, tabindex: v ? 0 : null });
    const tip = (e) => showTip(e, fmt.dayLong(days[i]), [{ color: "var(--series-1)", value: valueFmt(v), label: unit }]);
    dot.addEventListener("pointermove", tip); dot.addEventListener("focus", tip);
    dot.addEventListener("pointerleave", hideTip); dot.addEventListener("blur", hideTip);
    svg.append(dot);
  });
  container.replaceChildren(svg);
}

let lastTrigger = null;
let lastCtx = null;

function closeDrawer(ctx) {
  document.querySelector(".drawer-backdrop")?.remove();
  document.querySelector(".drawer")?.remove();
  delete ctx.state.selectedUser;
  hideTip();
  if (lastTrigger && document.contains(lastTrigger)) lastTrigger.focus();
}

function mini(title, sub) {
  const body = h("div", { class: "mini-chart" });
  return { body, node: h("section", { class: "drawer-section" }, h("h4", { text: title }), sub ? h("p", { class: "mini-sub", text: sub }) : null, body) };
}

function openDrawer(ctx, user) {
  const d = ctx.data;
  document.querySelector(".drawer-backdrop")?.remove();
  document.querySelector(".drawer")?.remove();
  ctx.state.selectedUser = user;
  const reqs = d.requests.filter((r) => r.user === user);
  const name = displayUser(user, d);
  const cost = sum(reqs, (r) => r.cost);
  const sessions = new Set([...reqs, ...d.prompts.filter((p) => p.user === user)].map((r) => r.session).filter(Boolean));
  const mdays = Object.values(d.metrics_daily_by_user?.[user] || {});
  const active = sum(mdays, (v) => v.active_time_s);
  const added = sum(mdays, (v) => v.lines_added), removed = sum(mdays, (v) => v.lines_removed);
  const last = reqs.reduce((a, r) => (r.ts > a ? r.ts : a), "");

  const byModel = [...groupBy(reqs, (r) => r.model).entries()].map(([m, rs]) => ({ model: m, n: rs.length, cost: sum(rs, (r) => r.cost) }))
    .sort((a, b) => b.n - a.n);
  const top = byModel[0];
  const bySession = [...groupBy(reqs, (r) => r.session || "—").entries()].map(([sid, rs]) => ({
    label: `${shortId(sid)} · ${fmt.day(rs[0].ts.slice(0, 10))}`, value: sum(rs, (r) => r.cost), sub: `${rs.length} consultas`, color: "var(--series-1)",
  }));
  const days = dayRange(ctx.state.from, ctx.state.to);
  const idx = new Map(days.map((dd, i) => [dd, i]));
  const perDay = days.map(() => 0);
  for (const r of reqs) { const i = idx.get(r.ts.slice(0, 10)); if (i != null) perDay[i]++; }

  const kpi = (label, value) => h("div", { class: "mini-kpi" }, h("span", { text: label }), h("b", { text: value }));
  const closeBtn = h("button", { class: "btn icon-btn", type: "button", "aria-label": "Cerrar panel" },
    s("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }, s("path", { d: "M6 6l12 12M18 6L6 18" })));
  closeBtn.addEventListener("click", () => closeDrawer(ctx));
  const expand = h("a", { class: "btn primary", href: `#analysis/user=${encodeURIComponent(user)}` }, "Ampliar en análisis extendido →");

  const cModel = mini("Coste por modelo", "USD estimados");
  const cSession = mini("Coste por sesión", "Las 6 sesiones más caras");
  const cDay = mini("Consultas por día", days.length ? `${fmt.day(days[0])} – ${fmt.day(days[days.length - 1])}` : "");

  const drawer = h("aside", { class: "drawer", role: "dialog", "aria-modal": "true", "aria-labelledby": "drawer-title", tabindex: -1 },
    h("header", { class: "drawer-head" },
      h("div", {}, h("p", { class: "eyebrow", text: "Usuario" }), h("h3", { id: "drawer-title", text: name }),
        name !== user ? h("p", { class: "mini-sub", text: user }) : null),
      closeBtn),
    h("div", { class: "drawer-body" },
      reqs.length ? null : h("p", { class: "mini-empty", text: "Sin consultas en el periodo seleccionado." }),
      h("div", { class: "mini-kpis" },
        kpi("Consultas", fmt.int(reqs.length)),
        kpi("Coste", fmt.usd(cost)),
        kpi("Tokens", fmt.compact(sum(reqs, tokTotal))),
        kpi("Sesiones", fmt.int(sessions.size)),
        kpi("Tiempo activo", fmt.duration(active)),
        kpi("Líneas", `+${fmt.compact(added)} / −${fmt.compact(removed)}`)),
      top ? h("div", { class: "top-model" },
        h("span", { text: "Modelo más usado" }),
        h("b", {}, h("i", { class: "swatch", style: { background: entityColor("model", top.model) } }), top.model),
        h("small", { text: `${fmt.int(top.n)} consultas · ${fmt.pct(top.n / reqs.length)} del total · ${fmt.usd(top.cost)}` })) : null,
      cModel.node, cSession.node, cDay.node,
      h("p", { class: "mini-sub", text: last ? `Último uso: ${fmt.datetime(last)}` : "" })),
    h("footer", { class: "drawer-foot" }, expand));

  const backdrop = h("div", { class: "drawer-backdrop" });
  backdrop.addEventListener("click", () => closeDrawer(ctx));
  document.body.append(backdrop, drawer);
  hBars(cModel.body, byModel.map((m) => ({ label: m.model, value: m.cost, color: entityColor("model", m.model), sub: `${m.n} consultas` })), { valueFmt: fmt.usd, max: 6 });
  hBars(cSession.body, bySession, { valueFmt: fmt.usd, max: 6 });
  sparkline(cDay.body, days, perDay);
  closeBtn.focus();
}

// Esc cierra el panel y Tab queda atrapado dentro mientras está abierto.
document.addEventListener("keydown", (e) => {
  const drawer = document.querySelector(".drawer");
  if (!drawer) return;
  if (e.key === "Escape") { e.preventDefault(); document.querySelector(".drawer-backdrop")?.click(); }
  else if (e.key === "Tab") {
    const f = [...drawer.querySelectorAll("a[href], button, [tabindex='0']")].filter((el) => !el.disabled);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
// Al salir de la vista (cambio de hash) se cierra.
window.addEventListener("hashchange", () => {
  if (lastCtx) delete lastCtx.state.selectedUser;
  document.querySelector(".drawer-backdrop")?.remove();
  document.querySelector(".drawer")?.remove();
});

export default {
  id: "users",
  title: "Usuarios",
  render(ctx) {
    lastCtx = ctx;
    const d = ctx.data;
    if (!d) return h("p", { text: "Cargando…" });
    const rows = aggregate(d);
    const head = h("div", { class: "view-head" }, h("h2", { text: "Usuarios" }),
      h("p", { text: `${fmt.int(rows.length)} con actividad en el periodo · pulsa un usuario para ver su resumen` }));
    if (!rows.length) {
      return [head, h("section", { class: "card" }, h("div", { class: "empty-state" },
        h("h3", { text: "No hay actividad de ningún usuario en este periodo" }),
        h("p", { text: "Amplía el rango de fechas o pulsa Refrescar." })))];
    }
    const userBtn = (u) => {
      const b = h("button", { class: "user-link", type: "button", "aria-haspopup": "dialog" },
        h("span", { class: "avatar", "aria-hidden": "true", text: displayUser(u, d).slice(0, 1).toUpperCase() }),
        h("span", { text: displayUser(u, d) }));
      b.addEventListener("click", () => { lastTrigger = b; openDrawer(ctx, u); });
      return b;
    };
    const table = h("section", { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Lista de usuarios" }), h("p", { text: "Busca por nombre; ordena pulsando la cabecera." }))),
      dataTable({
        rows, sortKey: "cost", placeholder: "Buscar usuario…", exportName: "usuarios.csv",
        columns: [
          { key: "name", label: "Usuario", value: (r) => displayUser(r.user, d), format: (_, r) => userBtn(r.user) },
          { key: "n", label: "Consultas", num: true, format: fmt.int },
          { key: "cost", label: "Coste", num: true, format: fmt.usd },
          { key: "tokens", label: "Tokens", num: true, format: fmt.compact },
          { key: "sessionsN", label: "Sesiones", num: true, format: fmt.int },
          { key: "active", label: "Tiempo activo", num: true, format: fmt.duration },
          { key: "last", label: "Último uso", format: (v) => fmt.datetime(v) },
        ],
      }));
    // Reabre el panel tras refrescar datos, cambiar fechas o preferencias.
    if (ctx.state.selectedUser) {
      const u = ctx.state.selectedUser;
      requestAnimationFrame(() => { if (ctx.state.view === "users") openDrawer(ctx, u); });
    }
    return [head, table];
  },
};
