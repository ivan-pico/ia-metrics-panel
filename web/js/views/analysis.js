// Análisis extendido: filtros, desgloses, distribuciones y detalle por consulta.
import { h, fmt, sum, mean, percentile, groupBy, entityColor, shortId } from "../util.js";
import { barChart, hBars, heatmap, chartCard } from "../charts.js";
import { dataTable } from "../table.js";
import { noData, tokTotal, infoTip, fictitiousNote } from "./shared.js";
import { displayUser, displayProject } from "../prefs.js";
import { api } from "../api.js";

const NO_PROJECT = "-"; // valor del filtro para el uso sin repositorio ("" significa todos)
const LAT_BUCKETS = [[0, 1000, "<1 s"], [1000, 2000, "1–2 s"], [2000, 5000, "2–5 s"], [5000, 10000, "5–10 s"], [10000, 20000, "10–20 s"], [20000, 40000, "20–40 s"], [40000, 60000, "40–60 s"], [60000, Infinity, "≥60 s"]];

function select(label, value, options, onChange) {
  const sel = h("select", { "aria-label": label },
    h("option", { value: "", text: `${label}: todos` }),
    options.map((o) => h("option", { value: o.value, text: o.label, selected: o.value === value })));
  sel.addEventListener("change", () => onChange(sel.value));
  return h("label", { class: "field" }, sel);
}

export default {
  id: "analysis",
  description: "Sirve para ver qué consume más y por qué. Desglose detallado por modelo, origen, sesión, usuario y proyecto.",
  title: "Análisis extendido",
  render(ctx) {
    const d = ctx.data;
    if (!d) return h("p", { text: "Cargando…" });
    const f = ctx.state.filters;
    const all = d.requests;
    const head = h("div", { class: "view-head" }, h("h2", { text: "Análisis extendido" }),
      h("p", { text: "Filtra por usuario, proyecto, modelo, origen o sesión; todo lo de abajo se recalcula." }));
    if (!all.length) return [head, noData(ctx)];

    const uniq = (k) => [...new Set(all.map((r) => r[k]).filter(Boolean))].sort();
    const set = (k) => (v) => {
      f[k] = v || undefined;
      // Si se quita el usuario que venía en el enlace (#analysis/user=…), limpia el hash sin recargar filtros.
      if (k === "user" && !v && location.hash.startsWith("#analysis/")) history.replaceState(null, "", "#analysis");
      ctx.rerender();
    };
    const userOpts = uniq("user").map((u) => ({ value: u, label: displayUser(u, d) }))
      .sort((a, b) => a.label.localeCompare(b.label, "es"));
    const projectOpts = [...new Set(all.map((r) => r.project || NO_PROJECT))]
      .map((p) => ({ value: p, label: displayProject(p === NO_PROJECT ? null : p, d) }))
      .sort((a, b) => a.label.localeCompare(b.label, "es"));
    if (f.project && !projectOpts.some((o) => o.value === f.project)) {
      projectOpts.unshift({ value: f.project, label: `${displayProject(f.project === NO_PROJECT ? null : f.project, d)} (sin datos)` });
    }
    const inProject = (r) => !f.project || (r.project || NO_PROJECT) === f.project;
    const sessionsOpts = [...groupBy(all, (r) => r.session).entries()]
      .map(([sid, rs]) => ({ value: sid, label: `${shortId(sid)} · ${fmt.datetime(rs[0].ts)} · ${rs.length} consultas` }))
      .sort((a, b) => b.label.localeCompare(a.label));
    const reset = h("button", { class: "btn", type: "button", text: "Quitar filtros", disabled: !(f.model || f.source || f.session || f.user || f.project) });
    reset.addEventListener("click", () => {
      ctx.state.filters = {};
      if (location.hash.startsWith("#analysis/")) history.replaceState(null, "", "#analysis");
      ctx.rerender();
    });
    // Chip del usuario activo (p. ej. al llegar desde la vista Usuarios).
    let chip = null;
    if (f.user) {
      const x = h("button", { class: "chip-x", type: "button", "aria-label": "Quitar filtro de usuario", text: "×" });
      x.addEventListener("click", () => set("user")(""));
      chip = h("span", { class: "chip" }, h("span", { class: "chip-label", text: "Usuario" }), h("b", { text: displayUser(f.user, d) }), x);
    }
    if (f.user && !userOpts.some((o) => o.value === f.user)) userOpts.unshift({ value: f.user, label: `${displayUser(f.user, d)} (sin datos)` });
    const filters = h("div", { class: "table-tools" },
      select("Usuario", f.user, userOpts, set("user")),
      select("Proyecto", f.project, projectOpts, set("project")),
      select("Modelo", f.model, uniq("model").map((m) => ({ value: m, label: m })), set("model")),
      select("Origen", f.source, uniq("source").map((m) => ({ value: m, label: m })), set("source")),
      select("Sesión", f.session, sessionsOpts, set("session")),
      reset);

    const reqs = all.filter((r) => (!f.user || r.user === f.user) && inProject(r) && (!f.model || r.model === f.model) && (!f.source || r.source === f.source) && (!f.session || r.session === f.session));

    // --- Desglose por modelo
    const byModel = [...groupBy(reqs, (r) => r.model).entries()].map(([model, rs]) => {
      const lat = rs.map((r) => r.duration_ms).filter((x) => x > 0);
      return {
        model, n: rs.length, cost: sum(rs, (r) => r.cost), input: sum(rs, (r) => r.input), output: sum(rs, (r) => r.output),
        cache: sum(rs, (r) => r.cache_read), lat: mean(lat), p95: percentile(lat, 0.95),
        ttft: mean(rs.map((r) => r.ttft_ms).filter((x) => x > 0)),
      };
    });
    const modelTable = dataTable({
      sortKey: "cost",
      rows: byModel,
      columns: [
        { key: "model", label: "Modelo", format: (v) => h("span", {}, h("i", { class: "swatch", style: { background: entityColor("model", v) } }), v) },
        { key: "n", label: "Consultas", num: true, format: fmt.int },
        { key: "cost", label: "Valor API", num: true, format: fmt.usd },
        { key: "input", label: "Tok. entrada", num: true, format: fmt.compact },
        { key: "output", label: "Tok. salida", num: true, format: fmt.compact },
        { key: "cache", label: "Caché leída", num: true, format: fmt.compact },
        { key: "lat", label: "Latencia media", num: true, format: fmt.ms },
        { key: "p95", label: "p95", num: true, format: fmt.ms },
        { key: "ttft", label: "TTFT medio", num: true, format: fmt.ms },
      ],
    });

    // --- Latencias
    const latCounts = LAT_BUCKETS.map(([lo, hi]) => reqs.filter((r) => r.duration_ms >= lo && r.duration_ms < hi).length);
    // --- Heatmap (lunes = 0)
    const matrix = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const r of reqs) { const dt = new Date(r.ts); matrix[(dt.getDay() + 6) % 7][dt.getHours()]++; }
    // --- Sesiones
    const bySession = [...groupBy(reqs, (r) => r.session || "—").entries()].map(([sid, rs]) => ({
      label: `${shortId(sid)} · ${fmt.day(rs[0].ts.slice(0, 10))}`, value: sum(rs, (r) => r.cost), sub: `${rs.length} consultas`, color: "var(--series-1)",
    }));
    const bySource = [...groupBy(reqs, (r) => r.source).entries()].map(([src, rs]) => ({ label: src, value: rs.length, sub: fmt.usd(sum(rs, (r) => r.cost)), color: entityColor("source", src) }));
    const tools = d.tools.filter((t) => t.event === "tool_result" && (!f.session || t.session === f.session) && (!f.user || t.user === f.user) && inProject(t));
    const byTool = [...groupBy(tools, (t) => t.tool || "—").entries()].map(([tool, ts]) => ({
      label: tool, value: ts.length, color: "var(--series-1)",
      sub: `${fmt.pct(ts.filter((t) => t.success === true || t.success === "true").length / ts.length)} éxito · ${fmt.ms(mean(ts.map((t) => t.duration_ms).filter((x) => x != null)))} medio`,
    }));

    const charts = h("div", { class: "grid two" },
      chartCard({ title: "Coste por modelo", subtitle: "Valor equivalente API (USD)",
        render: (el) => hBars(el, byModel.map((m) => ({ label: m.model, value: m.cost, color: entityColor("model", m.model), sub: `${m.n} consultas` })), { valueFmt: fmt.usd }),
        table: () => ({ columns: [{ label: "Modelo" }, { label: "Valor API", num: true }], rows: byModel.map((m) => [m.model, fmt.usd(m.cost)]) }) }),
      chartCard({ title: "Consultas por origen", subtitle: "query_source: main = conversación, auxiliary = tareas internas, agentes…",
        render: (el) => hBars(el, bySource, { valueFmt: fmt.int }),
        table: () => ({ columns: [{ label: "Origen" }, { label: "Consultas", num: true }, { label: "Valor API" }], rows: bySource.map((s) => [s.label, fmt.int(s.value), s.sub]) }) }),
      chartCard({ title: "Distribución de latencias", subtitle: "Duración total de cada petición",
        render: (el) => barChart(el, { labels: LAT_BUCKETS.map((b) => b[2]), series: [{ name: "Consultas", color: "var(--series-1)", values: latCounts }], labelFmt: (x) => x, tipTitle: (x) => `Latencia ${x}`, yFmt: fmt.int }),
        table: () => ({ columns: [{ label: "Rango" }, { label: "Consultas", num: true }], rows: LAT_BUCKETS.map((b, i) => [b[2], fmt.int(latCounts[i])]) }) }),
      chartCard({ title: "Coste por sesión", subtitle: "Valor equivalente API de las 12 sesiones más caras",
        render: (el) => hBars(el, bySession, { valueFmt: fmt.usd }),
        table: () => ({ columns: [{ label: "Sesión" }, { label: "Valor API", num: true }, { label: "Consultas" }], rows: bySession.sort((a, b) => b.value - a.value).map((s) => [s.label, fmt.usd(s.value), s.sub]) }) }),
    );
    const heat = chartCard({ title: "Actividad por hora y día de la semana", subtitle: "Número de consultas (hora local)",
      render: (el) => heatmap(el, matrix),
      table: () => ({ columns: [{ label: "Día" }, ...Array.from({ length: 24 }, (_, i) => ({ label: String(i), num: true }))], rows: matrix.map((row, i) => [["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"][i], ...row.map(String)]) }) });
    const toolCard = byTool.length ? chartCard({ title: "Herramientas usadas por el agente", subtitle: "Resultados de herramientas (tool_result)",
      render: (el) => hBars(el, byTool, { valueFmt: fmt.int }),
      table: () => ({ columns: [{ label: "Herramienta" }, { label: "Usos", num: true }, { label: "Detalle" }], rows: byTool.map((t) => [t.label, fmt.int(t.value), t.sub]) }) }) : null;

    const detail = h("section", { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Consultas individuales" }), h("p", { text: "Ordena pulsando la cabecera; filtra con el buscador." }))),
      dataTable({
        rows: reqs, sortKey: "ts", exportName: "consultas.csv",
        columns: [
          { key: "ts", label: "Fecha", format: (v) => fmt.datetime(v) },
          { key: "userName", label: "Usuario", value: (r) => displayUser(r.user, d) },
          { key: "projectName", label: "Proyecto", value: (r) => displayProject(r.project, d) },
          { key: "model", label: "Modelo" },
          { key: "source", label: "Origen" },
          { key: "effort", label: "Esfuerzo" },
          { key: "session", label: "Sesión", format: shortId },
          { key: "input", label: "Entrada", num: true, format: fmt.int },
          { key: "output", label: "Salida", num: true, format: fmt.int },
          { key: "cache_read", label: "Caché leída", num: true, format: fmt.int },
          { key: "cache_creation", label: "Caché escrita", num: true, format: fmt.int },
          { key: "total", label: "Tokens total", num: true, value: tokTotal, format: fmt.int },
          { key: "cost", label: "Valor API", num: true, format: fmt.usd },
          { key: "cost_cc", label: "Coste (Claude Code)", num: true, format: fmt.usd },
          { key: "priceSrc", label: "Origen del coste", value: (r) => ({ claude_code: "Claude Code", table: "Tabla" }[r.price_source] || "Sin precio") },
          { key: "duration_ms", label: "Duración", num: true, format: fmt.ms },
          { key: "ttft_ms", label: "TTFT", num: true, format: fmt.ms },
        ],
      }));

    const errs = d.errors.filter((e) => (!f.user || e.user === f.user) && inProject(e));
    const errors = errs.length ? h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h3", { text: "Errores de API" })),
      dataTable({ rows: errs, sortKey: "ts", columns: [
        { key: "ts", label: "Fecha", format: fmt.datetime }, { key: "model", label: "Modelo" },
        { key: "status", label: "Código" }, { key: "error", label: "Error" }, { key: "duration_ms", label: "Duración", num: true, format: fmt.ms },
      ] })) : null;

    // Coste real: solo con todos los datos o filtrando por usuario (la cuota no se reparte por proyecto, modelo, origen o sesión).
    const bu = d.billing?.users || {};
    const realCost = f.project || f.model || f.source || f.session ? null
      : f.user ? bu[f.user]?.real_cost ?? sum(reqs, (r) => r.cost)
      : d.billing?.totals?.real_cost;
    const summary = h("p", { class: "summary-line" },
      h("span", { class: "badge", text: `${fmt.int(reqs.length)} consultas` }), " ",
      h("span", { class: "badge", text: `Valor API ${fmt.usd(sum(reqs, (r) => r.cost))}` }), infoTip("valor-api"), " ",
      h("span", { class: "badge", text: realCost == null ? "Coste real: — (no se reparte por proyecto, modelo, origen o sesión)" : `Coste real ${fmt.usd(realCost)}` }), infoTip("coste-real"));
    return [head, h("div", { class: "card" }, filters, chip ? h("div", { class: "chips" }, chip) : null, summary, api.static ? fictitiousNote() : null),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h3", { text: "Desglose por modelo" })), modelTable),
      charts, heat, toolCard, detail, errors].filter(Boolean);
  },
};
