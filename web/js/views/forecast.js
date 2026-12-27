// Previsión: histórico diario + proyección lineal con banda de incertidumbre.
import { h, fmt, today, addDays, dayRange, linreg, movingAvg, sum, mean } from "../util.js";
import { lineChart, chartCard } from "../charts.js";
import { kpi, infoTip } from "./shared.js";

const METRICS = {
  real: { label: "Coste real", fmt: fmt.usd, key: "real_cost", info: "coste-real" },
  cost: { label: "Valor API", fmt: fmt.usd, key: "cost", info: "valor-api" },
  tokens: { label: "Tokens", fmt: fmt.compact, key: "tokens" },
  requests: { label: "Consultas", fmt: fmt.int, key: "requests" },
};
const Z80 = 1.2816; // intervalo de predicción ~80 %

/** Añade la «i» al título de una tarjeta de gráfico. */
function withInfoTitle(card, id) {
  card.querySelector(".card-head h3")?.append(" ", infoTip(id));
  return card;
}

export default {
  id: "forecast",
  description: "Ayuda a anticipar el gasto. Estimación del gasto de los próximos días y del cierre de mes, según el ritmo de uso reciente; es orientativa.",
  title: "Previsión",
  render(ctx) {
    const d = ctx.data;
    if (!d) return h("p", { text: "Cargando…" });
    const st = ctx.state;
    st.fcMetric ||= "real";
    if (!METRICS[st.fcMetric]) st.fcMetric = "real";
    st.fcHorizon ||= 30;
    st.fcHistory ||= 90;
    const M = METRICS[st.fcMetric];
    const t = today();

    const seg = (opts, cur, onPick) => h("div", { class: "segmented", role: "group" }, opts.map(([v, l]) => {
      const b = h("button", { type: "button", "aria-pressed": String(v === cur), text: l });
      b.addEventListener("click", () => { onPick(v); ctx.rerender(); });
      return b;
    }));
    const controls = h("div", { class: "table-tools" },
      seg(Object.entries(METRICS).map(([k, m]) => [k, m.label]), st.fcMetric, (v) => (st.fcMetric = v)),
      h("span", { class: "field", text: "Histórico" }),
      seg([[28, "28 d"], [90, "90 d"], [365, "1 año"]], st.fcHistory, (v) => (st.fcHistory = v)),
      h("span", { class: "field", text: "Horizonte" }),
      seg([[30, "30 d"], [90, "90 d"], [180, "180 d"]], st.fcHorizon, (v) => (st.fcHorizon = v)));

    const head = h("div", { class: "view-head" }, h("h2", { text: "Previsión de gasto" }),
      h("p", { text: "Usa todo el histórico recogido (no el filtro de fechas): pasado, hoy y proyección." }));

    if (!d.first_day) {
      return [head, h("section", { class: "card" }, h("div", { class: "empty-state" }, h("h3", { text: "Sin histórico todavía" }), h("p", { text: "La previsión aparecerá cuando haya consultas registradas." })))];
    }

    // Serie diaria con ceros en los días sin actividad.
    const start = [d.first_day, addDays(t, -(st.fcHistory - 1))].sort().pop();
    const past = dayRange(start, t);
    const ys = past.map((dd) => d.all_daily[dd]?.[M.key] || 0);
    const reg = linreg(ys);
    const n = ys.length;
    const future = dayRange(addDays(t, 1), addDays(t, st.fcHorizon));
    const labels = past.concat(future);
    const predAt = (i) => Math.max(0, reg.a + reg.b * i);
    // Error de predicción para un punto nuevo (crece al alejarse del centro del histórico).
    const seAt = (i) => (n > 2 ? reg.se * Math.sqrt(1 + 1 / n + ((i - reg.mx) ** 2) / (reg.sxx || 1)) : reg.se || ys[0] * 0.5);

    const actual = labels.map((_, i) => (i < n ? ys[i] : null));
    const ma = movingAvg(ys, 7);
    const maSeries = labels.map((_, i) => (i < n ? ma[i] : null));
    const proj = labels.map((_, i) => (i >= n - 1 ? (i === n - 1 ? ys[i] : predAt(i)) : null));
    const trend = labels.map((_, i) => (i < n ? predAt(i) : null));
    const lower = labels.map((_, i) => (i >= n ? Math.max(0, predAt(i) - Z80 * seAt(i)) : null));
    const upper = labels.map((_, i) => (i >= n ? predAt(i) + Z80 * seAt(i) : null));
    lower[n - 1] = upper[n - 1] = ys[n - 1];

    // Totales previstos.
    const futureSum = (days) => sum(days.map((dd) => predAt(labels.indexOf(dd))));
    const monthEnd = (() => { const [y, m] = t.split("-").map(Number); return new Date(y, m, 0).getDate(); })();
    const restMonth = dayRange(addDays(t, 1), `${t.slice(0, 7)}-${String(monthEnd).padStart(2, "0")}`);
    const restYear = dayRange(addDays(t, 1), `${t.slice(0, 4)}-12-31`);
    const regAt = (dd) => predAt(n - 1 + dayRange(t, dd).length - 1);
    const mtd = sum(Object.entries(d.all_daily).filter(([k]) => k.startsWith(t.slice(0, 7))), ([, v]) => v[M.key]);
    const ytd = sum(Object.entries(d.all_daily).filter(([k]) => k.startsWith(t.slice(0, 4))), ([, v]) => v[M.key]);
    const sumReg = (days) => sum(days.map(regAt));
    const next30 = sumReg(dayRange(addDays(t, 1), addDays(t, 30)));
    const pace7 = mean(ys.slice(-7));
    const activeDays = ys.filter((v) => v > 0).length;

    const warn = n < 7 || activeDays < 5 ? h("div", { class: "notice warning" }, h("span", { class: "ico", text: "!" }),
      h("div", {}, h("p", { text: `Pocos datos: ${n} días de histórico, ${activeDays} con actividad.` }),
        h("p", { text: "La proyección es orientativa; gana fiabilidad a partir de 2–4 semanas de uso real." }))) : null;

    const kpis = h("div", { class: "grid kpis" },
      kpi("Mes en curso", M.fmt(mtd), "acumulado hasta hoy", M.info),
      kpi("Cierre de mes previsto", M.fmt(mtd + sumReg(restMonth)), `${restMonth.length} días restantes`, "prevision"),
      kpi("Próximos 30 días", M.fmt(next30), `tendencia ${reg.b >= 0 ? "+" : "−"}${M.fmt(Math.abs(reg.b))}/día`),
      kpi("Cierre de año previsto", M.fmt(ytd + sumReg(restYear)), `acumulado año ${M.fmt(ytd)}`),
      kpi("Ritmo mensual actual", M.fmt(pace7 * 30), `media 7 d: ${M.fmt(pace7)}/día`),
    );

    const series = [
      { name: "Histórico (diario)", color: "var(--series-1)", values: actual, width: 1.5 },
      { name: "Media móvil 7 d", color: "var(--series-2)", values: maSeries },
      { name: "Tendencia (regresión)", color: "var(--text-2)", values: trend, width: 1, dash: true },
      { name: "Previsión", color: "var(--series-1)", values: proj, dash: true },
    ];
    const chart = withInfoTitle(chartCard({
      title: `${M.label}: pasado, presente y futuro`,
      subtitle: `Histórico de ${n} días · proyección a ${st.fcHorizon} días · banda ≈ 80 %`,
      render: (el) => lineChart(el, { labels, series, band: { lower, upper, color: "var(--series-1)", name: "Intervalo 80 %" }, markerIndex: n - 1, yFmt: M.fmt, height: 300, left: 64 }),
      table: () => ({
        columns: [{ label: "Día" }, { label: "Histórico", num: true }, { label: "Media 7 d", num: true }, { label: "Previsión", num: true }, { label: "Intervalo 80 %", num: true }],
        rows: labels.map((dd, i) => [dd, actual[i] == null ? "" : M.fmt(actual[i]), maSeries[i] == null ? "" : M.fmt(maSeries[i]),
          i >= n ? M.fmt(proj[i]) : "", i >= n ? `${M.fmt(lower[i])} – ${M.fmt(upper[i])}` : ""]),
      }),
    }), M.info || "prevision");

    const cumul = (() => {
      let acc = 0;
      const vals = labels.map((_, i) => (acc += i < n ? ys[i] : predAt(i)));
      return {
        actual: vals.map((v, i) => (i < n ? v : null)),
        proj: vals.map((v, i) => (i >= n - 1 ? v : null)),
      };
    })();
    const cumChart = chartCard({
      title: "Acumulado", subtitle: "Suma desde el inicio del histórico mostrado",
      render: (el) => lineChart(el, { labels, series: [
        { name: "Acumulado histórico", color: "var(--series-1)", values: cumul.actual },
        { name: "Acumulado previsto", color: "var(--series-1)", values: cumul.proj, dash: true },
      ], markerIndex: n - 1, yFmt: M.fmt, height: 220, left: 64 }),
      table: () => ({ columns: [{ label: "Día" }, { label: "Acumulado", num: true }], rows: labels.map((dd, i) => [dd, M.fmt(cumul.actual[i] ?? cumul.proj[i])]) }),
    });

    const method = h("section", { class: "card" }, h("div", { class: "card-head" }, h("h3", { text: "Cómo se calcula" })),
      h("p", { style: { margin: 0, fontSize: "var(--fs-sm)", color: "var(--text-2)" } },
        "Regresión lineal por mínimos cuadrados sobre el valor diario del histórico elegido (los días sin uso cuentan como 0). ",
        "La banda es un intervalo de predicción aproximado del 80 % basado en el error residual. ",
        "Valor API: coste que envía Claude Code en cada consulta (tabla de precios de Ajustes si falta). ",
        "Coste real: cuota de suscripción prorrateada cada día (también los días sin uso) más el consumo de quien paga por API. ",
        "Por eso, con solo suscripciones, el coste real previsto es casi plano.", " ", infoTip("prevision")));

    return [head, controls, warn, kpis, chart, cumChart, method].filter(Boolean);
  },
};
