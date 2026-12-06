// Prompts (experimental): nube semántica, palabras más usadas, temas y longitudes.
import { h, fmt, mean, percentile } from "../util.js";
import { barChart, hBars, chartCard, legend } from "../charts.js";
import { dataTable } from "../table.js";
import { wordFreq, renderCloud, CATEGORIES, catColor, tokenize, categorize } from "../wordcloud.js";
import { rangeDays, dailySeries } from "./shared.js";
import { api } from "../api.js";
import { fakePrompts } from "./prompts-demo.js";

const LEN_BUCKETS = [[0, 50, "<50"], [50, 150, "50–150"], [150, 400, "150–400"], [400, 1000, "400–1k"], [1000, 3000, "1k–3k"], [3000, Infinity, "≥3k"]];

export default {
  id: "prompts",
  description: "Muestra cómo se escribe a la IA. Longitud, frecuencia, palabras y temas más habituales. Aquí los datos son ficticios: por privacidad, los prompts reales no se publican.",
  title: "Prompts",
  experimental: true,
  render(ctx) {
    const d = ctx.data;
    if (!d) return h("p", { text: "Cargando…" });
    const days = rangeDays(ctx);
    // En el panel público (modo estático) nunca se usan prompts reales: se muestran ejemplos ficticios.
    const demo = api.static;
    const prompts = demo ? fakePrompts(days) : d.prompts;
    const head = h("div", { class: "view-head" }, h("h2", { text: "Prompts" }), h("span", { class: "badge exp", text: "Experimental" }),
      h("p", { text: `${fmt.int(prompts.length)} prompts en el periodo${demo ? " (ficticios)" : ""}` }));
    const demoNotice = demo ? h("div", { class: "notice warning", role: "note" }, h("span", { class: "ico", text: "!" }),
      h("div", {}, h("p", { text: "Datos ficticios de demostración" }),
        h("p", { text: "Esta sección existe para mostrar la opción, pero por privacidad en el panel público no se publican prompts reales: los textos y cifras de abajo son inventados. En la versión local sí se analizan los prompts reales, que nunca salen del equipo." }))) : null;

    const lens = prompts.map((p) => p.length).filter((x) => x > 0);
    const lenCounts = LEN_BUCKETS.map(([lo, hi]) => lens.filter((l) => l >= lo && l < hi).length);
    const lengthCards = h("div", { class: "grid two" },
      chartCard({ title: "Longitud de los prompts", subtitle: `Caracteres · media ${fmt.int(mean(lens))} · mediana ${fmt.int(percentile(lens, 0.5))}`,
        render: (el) => barChart(el, { labels: LEN_BUCKETS.map((b) => b[2]), series: [{ name: "Prompts", color: "var(--series-1)", values: lenCounts }], labelFmt: (x) => x, tipTitle: (x) => `${x} caracteres`, yFmt: fmt.int }),
        table: () => ({ columns: [{ label: "Caracteres" }, { label: "Prompts", num: true }], rows: LEN_BUCKETS.map((b, i) => [b[2], fmt.int(lenCounts[i])]) }) }),
      chartCard({ title: "Prompts por día", subtitle: "Mensajes escritos por la persona",
        render: (el) => barChart(el, { labels: days, series: dailySeries(prompts, days).map((s) => ({ ...s, name: "Prompts" })), yFmt: fmt.int }),
        table: () => ({ columns: [{ label: "Día" }, { label: "Prompts", num: true }], rows: days.map((dd, i) => [dd, fmt.int(dailySeries(prompts, days)[0].values[i])]) }) }),
    );

    const texts = prompts.map((p) => p.text).filter(Boolean);
    if (!texts.length) {
      const empty = h("section", { class: "card" }, h("div", { class: "empty-state" },
        h("h3", { text: "El texto de los prompts no se está registrando" }),
        h("p", {}, "Claude Code censura los prompts por defecto (", h("code", { text: "<REDACTED>" }), "). Para la nube de palabras activa ",
          h("code", { text: "OTEL_LOG_USER_PROMPTS=1" }), " en la ", h("a", { href: "#config", text: "configuración" }), "."),
        h("p", { style: { marginTop: "12px" } }, "⚠ Aviso de privacidad: los prompts pueden contener código, datos de clientes o secretos. ",
          "En un despliegue de empresa, acuérdalo antes con las personas afectadas y su representación, y guarda solo agregados.")));
      return [head, demoNotice, empty, lengthCards].filter(Boolean);
    }

    const freq = wordFreq(texts);
    // Temas: un prompt cuenta en cada tema cuyas palabras contiene.
    const catCounts = CATEGORIES.map(() => 0);
    let uncategorized = 0;
    for (const t of texts) {
      const cs = new Set(tokenize(t).map(categorize).filter((c) => c >= 0));
      if (!cs.size) uncategorized++;
      cs.forEach((c) => catCounts[c]++);
    }
    const themes = CATEGORIES.map((c, i) => ({ label: c.name, value: catCounts[i], color: catColor(i), sub: fmt.pct(catCounts[i] / texts.length) + " de los prompts" }));
    if (uncategorized) themes.push({ label: "Sin tema", value: uncategorized, color: catColor(-1), sub: fmt.pct(uncategorized / texts.length) + " de los prompts" });

    const presentCats = [...new Set(freq.slice(0, 90).map((w) => w.cat))].sort((a, b) => a - b);
    const cloud = chartCard({
      title: "Nube semántica de palabras", subtitle: "Tamaño = frecuencia · color y posición = tema detectado por palabras clave",
      render: (el) => {
        renderCloud(el, freq);
        el.append(legend(presentCats.map((c) => ({ name: c >= 0 ? CATEGORIES[c].name : "Sin tema", color: catColor(c) }))));
      },
      table: () => ({ columns: [{ label: "Palabra" }, { label: "Veces", num: true }, { label: "Tema" }], rows: freq.slice(0, 90).map((w) => [w.word, String(w.n), w.cat >= 0 ? CATEGORIES[w.cat].name : "—"]) }),
    });

    const top = freq.slice(0, 20);
    const bars = h("div", { class: "grid two" },
      chartCard({ title: "Palabras más usadas", subtitle: "Top 20 sin palabras vacías",
        render: (el) => hBars(el, top.map((w) => ({ label: w.word, value: w.n, color: catColor(w.cat), sub: w.cat >= 0 ? CATEGORIES[w.cat].name : "Sin tema" })), { valueFmt: fmt.int, max: 20 }),
        table: () => ({ columns: [{ label: "Palabra" }, { label: "Veces", num: true }], rows: top.map((w) => [w.word, String(w.n)]) }) }),
      chartCard({ title: "Temas de los prompts", subtitle: "Un prompt puede pertenecer a varios temas",
        render: (el) => hBars(el, themes, { valueFmt: fmt.int }),
        table: () => ({ columns: [{ label: "Tema" }, { label: "Prompts", num: true }, { label: "%" }], rows: themes.map((t) => [t.label, String(t.value), t.sub]) }) }),
    );

    const list = h("section", { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Prompts registrados" }), h("p", { text: "Solo los que se guardaron con texto" }))),
      dataTable({ rows: prompts.filter((p) => p.text), sortKey: "ts", pageSize: 50, columns: [
        { key: "ts", label: "Fecha", format: fmt.datetime },
        { key: "length", label: "Caracteres", num: true, format: fmt.int },
        { key: "text", label: "Prompt", format: (v) => (v.length > 140 ? v.slice(0, 139) + "…" : v) },
      ] }));

    return [head, demoNotice, cloud, bars, lengthCards, list].filter(Boolean);
  },
};
