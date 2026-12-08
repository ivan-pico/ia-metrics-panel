// Resumen: KPIs básicos y evolución diaria.
import { h, fmt, sum, mean, percentile, groupBy, fmt as F } from "../util.js";
import { barChart, hBars, chartCard } from "../charts.js";
import { rangeDays, dailySeries, kpi, noData, metricsTotals, tokTotal, withInfo, infoTip, fictitiousNote } from "./shared.js";
import { displayProject } from "../prefs.js";
import { api } from "../api.js";

export default {
  id: "overview",
  description: "Es el punto de partida para saber cuánto y cómo se usa la IA. Visión general del periodo elegido: coste, tokens, consultas y evolución diaria.",
  title: "Resumen",
  render(ctx) {
    const d = ctx.data;
    if (!d) return h("p", { text: "Cargando…" });
    const reqs = d.requests;
    const days = rangeDays(ctx);
    const m = metricsTotals(d.metrics_daily);
    const head = h("div", { class: "view-head" }, h("h2", {}, "Resumen ", infoTip("fuente-datos")),
      h("p", { text: `${fmt.dayLong(ctx.state.from)} – ${fmt.dayLong(ctx.state.to)} · ${days.length} días` }));
    if (!reqs.length && !m.active) return [head, noData(ctx)];

    const lat = reqs.map((r) => r.duration_ms).filter((x) => x > 0);
    const ttft = reqs.map((r) => r.ttft_ms).filter((x) => x > 0);
    const inTok = sum(reqs, (r) => r.input), outTok = sum(reqs, (r) => r.output);
    const cRead = sum(reqs, (r) => r.cache_read), cNew = sum(reqs, (r) => r.cache_creation);
    const cacheRatio = cRead / Math.max(1, inTok + cRead + cNew);
    const cost = sum(reqs, (r) => r.cost);
    const bt = d.billing?.totals || { real_cost: cost, subscription: 0, api_billed: cost };
    const sessions = new Set(reqs.map((r) => r.session).filter(Boolean)).size;
    const activeDays = new Set(reqs.map((r) => r.ts.slice(0, 10))).size;

    const kpis = h("div", { class: "grid kpis" },
      kpi("Consultas", fmt.int(reqs.length), `${fmt.num(reqs.length / Math.max(1, activeDays))} por día activo`, "consultas"),
      kpi("Coste real", fmt.usd(bt.real_cost), bt.subscription ? `cuotas ${fmt.usd(bt.subscription)} · API ${fmt.usd(bt.api_billed)}` : "pago por API", "coste-real"),
      kpi("Valor equivalente API", fmt.usd(cost), `${fmt.usd(cost / Math.max(1, reqs.length))} por consulta`, "valor-api"),
      kpi("Tokens entrada", fmt.compact(inTok), "sin contar caché", "tokens-entrada"),
      kpi("Tokens salida", fmt.compact(outTok), `${fmt.compact(outTok / Math.max(1, reqs.length))} por consulta`, "tokens-salida"),
      kpi("Caché", fmt.pct(cacheRatio), `${fmt.compact(cRead)} leídos · ${fmt.compact(cNew)} escritos`, "cache"),
      kpi("Latencia media", fmt.ms(mean(lat)), `p95 ${fmt.ms(percentile(lat, 0.95))}`, "latencia"),
      kpi("TTFT medio", fmt.ms(mean(ttft)), "tiempo hasta el primer token", "ttft"),
      kpi("Sesiones", fmt.int(sessions || m.sessions), `${activeDays} días con actividad`, "sesiones"),
      kpi("Tiempo activo", fmt.duration(m.active), `usuario ${fmt.duration(m.activeUser)} · CLI ${fmt.duration(m.activeCli)}`, "tiempo-activo"),
      kpi("Líneas de código", `+${fmt.compact(m.added)} / −${fmt.compact(m.removed)}`, `${fmt.int(m.commits)} commits · ${fmt.int(m.prs)} PR`, "lineas-codigo"),
    );

    const tableByDay = (series, f = fmt.num) => () => ({
      columns: [{ label: "Día" }, ...series().map((s) => ({ label: s.name, num: true }))],
      rows: days.map((dd, i) => [dd, ...series().map((s) => f(s.values[i]))]),
    });

    const reqSeries = () => dailySeries(reqs, days).map((s) => ({ ...s, name: "Consultas" }));
    const costSeries = () => dailySeries(reqs, days, { by: (r) => r.model, value: (r) => r.cost });
    const tokSeries = () => {
      const kinds = [["input", "Entrada"], ["output", "Salida"], ["cache_creation", "Caché (escritura)"], ["cache_read", "Caché (lectura)"]];
      return kinds.map(([k, name], i) => ({ ...dailySeries(reqs, days, { value: (r) => r[k] })[0], name, color: `var(--series-${i + 1})` }));
    };
    const activeSeries = () => {
      const md = d.metrics_daily;
      return [
        { name: "Usuario", color: "var(--series-1)", values: days.map((dd) => (md[dd]?.active_user_s || 0) / 60) },
        { name: "CLI (Claude trabajando)", color: "var(--series-2)", values: days.map((dd) => (md[dd]?.active_cli_s || 0) / 60) },
      ];
    };

    const charts = h("div", { class: "grid two" },
      withInfo(chartCard({ title: "Consultas por día", subtitle: "Peticiones a la API del modelo",
        render: (el) => barChart(el, { labels: days, series: reqSeries(), yFmt: fmt.int }), table: tableByDay(reqSeries, fmt.int) }), "consultas"),
      withInfo(chartCard({ title: "Valor equivalente API por día", subtitle: "USD a precio de API, por modelo",
        render: (el) => barChart(el, { labels: days, series: costSeries(), yFmt: fmt.usd, left: 64 }), table: tableByDay(costSeries, fmt.usd) }), "coste"),
      withInfo(chartCard({ title: "Tokens por día", subtitle: "Por tipo; la lectura de caché suele dominar",
        render: (el) => barChart(el, { labels: days, series: tokSeries() }), table: tableByDay(tokSeries, fmt.int) }), "tokens"),
      withInfo(chartCard({ title: "Tiempo activo por día", subtitle: "Minutos (métrica active_time)",
        render: (el) => barChart(el, { labels: days, series: activeSeries(), yFmt: (v) => fmt.num(v) + " min" , left: 60}), table: tableByDay(activeSeries, (v) => fmt.num(v) + " min") }), "tiempo-activo"),
    );

    const byProject = [...groupBy(reqs, (r) => r.project || "").entries()].map(([p, rs]) => ({
      label: displayProject(p, d), value: sum(rs, (r) => r.cost), sub: `${rs.length} consultas`,
      color: p ? "var(--series-1)" : "var(--series-other)",
    })).sort((a, b) => b.value - a.value);
    const projectCard = withInfo(chartCard({ title: "Coste por proyecto", subtitle: "Valor equivalente API (USD)",
      render: (el) => hBars(el, byProject, { valueFmt: fmt.usd }),
      table: () => ({ columns: [{ label: "Proyecto" }, { label: "Valor API", num: true }, { label: "Consultas" }], rows: byProject.map((p) => [p.label, fmt.usd(p.value), p.sub]) }) }), "proyecto");
    if (api.static) projectCard.append(fictitiousNote());

    const errs = d.errors.length
      ? h("div", { class: "notice warning" }, h("span", { class: "ico", text: "!" }),
          h("div", {}, h("p", {}, `${d.errors.length} errores de API en el periodo `, infoTip("errores-api")), h("p", { text: "Consulta el detalle en Análisis extendido." })))
      : null;
    const unpriced = d.pricing_meta?.unpriced_models || [];
    const priceWarn = unpriced.length
      ? h("div", { class: "notice warning" }, h("span", { class: "ico", text: "!" }),
          h("div", {}, h("p", {}, `Sin precio en la tabla: ${unpriced.join(", ")}. Para esos modelos se usa el coste que calcula Claude Code. `, infoTip("precios-modelo")),
            h("p", {}, h("a", { href: "#settings", text: "Añadir precios en Ajustes" }))))
      : null;

    return [head, kpis, priceWarn, errs, charts, projectCard].filter(Boolean);
  },
};
