// Gráficos SVG propios: barras (apiladas o no), líneas con banda, barras horizontales,
// heatmap e histograma. Marcas finas, rejilla tenue, tooltip en hover y en foco de teclado.
import { h, s, fmt } from "./util.js";

const tipEl = () => document.getElementById("tooltip");

export function showTip(evt, title, rows) {
  const t = tipEl();
  t.replaceChildren();
  if (title) t.append(h("div", { class: "t-title", text: title }));
  for (const r of rows) {
    t.append(h("div", { class: "t-row" },
      r.color ? h("i", { class: "t-key", style: { background: r.color, borderTop: r.dash ? `2px dashed ${r.color}` : null, height: r.dash ? "0" : null } }) : null,
      h("b", { text: r.value }),
      h("span", { text: r.label || "" })));
  }
  t.hidden = false;
  let x, y;
  if (evt && evt.clientX != null && evt.type !== "focus") { x = evt.clientX; y = evt.clientY; }
  else { const b = evt.target.getBoundingClientRect(); x = b.left + b.width / 2; y = b.top; }
  const tw = t.offsetWidth, th = t.offsetHeight;
  let left = x + 14, top = y - th - 10;
  if (left + tw > window.innerWidth - 8) left = x - tw - 14;
  if (top < 8) top = y + 16;
  t.style.left = left + "px";
  t.style.top = top + "px";
}
export function hideTip() { tipEl().hidden = true; }

function niceTicks(max, count = 4, integer = false) {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) || raw;
  if (integer) step = Math.max(1, Math.ceil(step));
  const ticks = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(+v.toPrecision(12));
  if (ticks[ticks.length - 1] < max) ticks.push(+(ticks[ticks.length - 1] + step).toPrecision(12));
  return ticks;
}

function frame(container, height, { left = 48 } = {}) {
  const width = Math.max(260, container.clientWidth || 600);
  const m = { top: 12, right: 16, bottom: 28, left };
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img" });
  return { svg, width, height, m, pw: width - m.left - m.right, ph: height - m.top - m.bottom };
}

function yAxis(f, ticks, yScale, yFmt) {
  const g = s("g");
  for (const t of ticks) {
    const y = Math.round(yScale(t)) + 0.5;
    g.append(s("line", { class: t === 0 ? "baseline" : "grid-line", x1: f.m.left, x2: f.width - f.m.right, y1: y, y2: y }));
    g.append(s("text", { x: f.m.left - 8, y: y + 4, "text-anchor": "end" }, yFmt(t)));
  }
  return g;
}

function xLabels(f, labels, xCenter, labelFmt) {
  const g = s("g");
  const n = labels.length;
  const maxLabels = Math.max(2, Math.floor(f.pw / 70));
  const step = Math.max(1, Math.ceil(n / maxLabels));
  for (let i = 0; i < n; i += step) {
    g.append(s("text", { x: xCenter(i), y: f.height - 8, "text-anchor": "middle" }, labelFmt(labels[i])));
  }
  return g;
}

/** Rectángulo con las esquinas superiores redondeadas (extremo de datos), anclado a la base. */
function topRounded(x, y, w, hgt, r = 4) {
  r = Math.min(r, w / 2, hgt);
  if (hgt <= 0) return "";
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}

export function legend(items) {
  return h("div", { class: "legend" }, items.map((it) =>
    h("span", {}, h("i", { class: it.type || "", style: { background: it.color, borderColor: it.color } }), it.name)));
}

function empty(container, msg = "Sin datos en el periodo seleccionado") {
  container.replaceChildren(h("div", { class: "chart-empty", text: msg }));
}

/**
 * Barras por categoría (normalmente días).
 * opts: { labels, series:[{name,color,values}], stacked, yFmt, labelFmt, tipTitle, height }
 */
export function barChart(container, opts) {
  const { labels, series, stacked = true, yFmt = fmt.compact, labelFmt = fmt.day, tipTitle = fmt.dayLong, height = 220 } = opts;
  container.classList.add("chart");
  const totals = labels.map((_, i) => stacked ? series.reduce((a, se) => a + (se.values[i] || 0), 0) : Math.max(...series.map((se) => se.values[i] || 0)));
  if (!labels.length || totals.every((v) => !v)) return empty(container);
  const f = frame(container, height, { left: opts.left || 52 });
  const ticks = niceTicks(Math.max(...totals), 4, yFmt === fmt.int);
  const ymax = ticks[ticks.length - 1];
  const yScale = (v) => f.m.top + f.ph - (v / ymax) * f.ph;
  const band = f.pw / labels.length;
  const groupW = Math.max(1, Math.min(36, band - 2));
  const xCenter = (i) => f.m.left + band * i + band / 2;
  f.svg.append(yAxis(f, ticks, yScale, yFmt));
  const marks = s("g");
  labels.forEach((lab, i) => {
    const x0 = xCenter(i) - groupW / 2;
    if (stacked) {
      let acc = 0;
      const nonzero = series.map((se, k) => (se.values[i] > 0 ? k : -1)).filter((k) => k >= 0);
      const topK = nonzero[nonzero.length - 1];
      nonzero.forEach((k, idx) => {
        const v = series[k].values[i];
        const yTop = yScale(acc + v), yBot = yScale(acc);
        acc += v;
        let hh = yBot - yTop;
        if (idx > 0 && hh > 3) hh -= 2; // separación de 2px entre segmentos
        if (hh < 0.5) return;
        const d = k === topK ? topRounded(x0, yTop, groupW, hh) : `M${x0},${yTop}h${groupW}v${hh}h${-groupW}Z`;
        marks.append(s("path", { d, fill: series[k].color, class: "mark" }));
      });
    } else {
      const w = Math.max(1, (groupW - 2 * (series.length - 1)) / series.length);
      series.forEach((se, k) => {
        const v = se.values[i] || 0;
        if (!v) return;
        const y = yScale(v);
        marks.append(s("path", { d: topRounded(x0 + k * (w + 2), y, w, yScale(0) - y), fill: se.color, class: "mark" }));
      });
    }
    const hit = s("rect", { class: "col-hit", x: f.m.left + band * i, y: f.m.top, width: band, height: f.ph, tabindex: 0, "aria-label": labelFmt(lab) });
    const tip = (e) => showTip(e, tipTitle(lab), [
      ...series.map((se) => ({ color: se.color, label: se.name, value: yFmt(se.values[i] || 0) })).reverse(),
      ...(stacked && series.length > 1 ? [{ label: "Total", value: yFmt(totals[i]) }] : []),
    ]);
    hit.addEventListener("pointermove", tip);
    hit.addEventListener("focus", tip);
    hit.addEventListener("pointerleave", hideTip);
    hit.addEventListener("blur", hideTip);
    marks.prepend(hit);
  });
  f.svg.append(marks, xLabels(f, labels, xCenter, labelFmt));
  container.replaceChildren(f.svg);
  if (series.length > 1) container.append(legend(series.map((se) => ({ name: se.name, color: se.color }))));
}

/**
 * Líneas sobre un eje categórico (días).
 * opts: { labels, series:[{name,color,values,dash}], band:{lower,upper,color,name}, markerIndex, markerLabel, yFmt }
 */
export function lineChart(container, opts) {
  const { labels, series, band, markerIndex, markerLabel = "Hoy", yFmt = fmt.compact, labelFmt = fmt.day, tipTitle = fmt.dayLong, height = 260 } = opts;
  container.classList.add("chart");
  const all = series.flatMap((se) => se.values).concat(band ? band.upper : []).filter((v) => v != null && isFinite(v));
  if (!labels.length || !all.length) return empty(container);
  const f = frame(container, height, { left: opts.left || 56 });
  const ticks = niceTicks(Math.max(...all, 0), 4, yFmt === fmt.int);
  const ymax = ticks[ticks.length - 1] || 1;
  const yScale = (v) => f.m.top + f.ph - (Math.max(0, v) / ymax) * f.ph;
  const n = labels.length;
  const xAt = (i) => f.m.left + (n === 1 ? f.pw / 2 : (i / (n - 1)) * f.pw);
  f.svg.append(yAxis(f, ticks, yScale, yFmt));

  if (band) {
    const idx = labels.map((_, i) => i).filter((i) => band.lower[i] != null && band.upper[i] != null);
    if (idx.length > 1) {
      const top = idx.map((i) => `${xAt(i)},${yScale(band.upper[i])}`);
      const bot = idx.slice().reverse().map((i) => `${xAt(i)},${yScale(band.lower[i])}`);
      f.svg.append(s("polygon", { points: top.concat(bot).join(" "), fill: band.color, "fill-opacity": 0.16 }));
    }
  }
  if (markerIndex != null && markerIndex >= 0 && markerIndex < n) {
    const x = Math.round(xAt(markerIndex)) + 0.5;
    f.svg.append(s("line", { class: "today-line", x1: x, x2: x, y1: f.m.top, y2: f.m.top + f.ph }));
    f.svg.append(s("text", { class: "today-label", x: x + 4, y: f.m.top + 10 }, markerLabel));
  }
  for (const se of series) {
    let d = "", pen = false;
    se.values.forEach((v, i) => {
      if (v == null || !isFinite(v)) { pen = false; return; }
      d += `${pen ? "L" : "M"}${xAt(i).toFixed(1)},${yScale(v).toFixed(1)}`;
      pen = true;
    });
    f.svg.append(s("path", { d, fill: "none", stroke: se.color, "stroke-width": se.width || 2, "stroke-dasharray": se.dash ? "5 4" : null, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    // puntos aislados (un solo valor) para que no desaparezcan
    se.values.forEach((v, i) => {
      if (v == null) return;
      const prev = se.values[i - 1], next = se.values[i + 1];
      if (prev == null && next == null) f.svg.append(s("circle", { cx: xAt(i), cy: yScale(v), r: 4, fill: se.color, stroke: "var(--surface)", "stroke-width": 2 }));
    });
  }
  f.svg.append(xLabels(f, labels, xAt, labelFmt));

  const cross = s("line", { class: "crosshair", y1: f.m.top, y2: f.m.top + f.ph, visibility: "hidden" });
  const dots = s("g", { visibility: "hidden" });
  const hit = s("rect", { class: "hit", x: f.m.left, y: f.m.top, width: f.pw, height: f.ph, tabindex: 0, "aria-label": "Serie temporal; usa las flechas para recorrerla" });
  let cur = n - 1;
  const show = (i, e) => {
    cur = Math.max(0, Math.min(n - 1, i));
    const x = xAt(cur);
    cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("visibility", "visible");
    dots.replaceChildren();
    const rows = [];
    for (const se of series) {
      const v = se.values[cur];
      if (v == null) continue;
      dots.append(s("circle", { cx: x, cy: yScale(v), r: 4, fill: se.color, stroke: "var(--surface)", "stroke-width": 2 }));
      rows.push({ color: se.color, dash: se.dash, label: se.name, value: yFmt(v) });
    }
    if (band && band.lower[cur] != null) rows.push({ label: band.name || "Intervalo", value: `${yFmt(band.lower[cur])} – ${yFmt(band.upper[cur])}` });
    dots.setAttribute("visibility", "visible");
    const ev = e || { type: "focus", target: hit };
    if (!e) { const b = hit.getBoundingClientRect(); ev.clientX = b.left + (x - f.m.left) * (b.width / f.pw); ev.clientY = b.top + 20; ev.type = "key"; }
    showTip(ev, tipTitle(labels[cur]), rows);
  };
  hit.addEventListener("pointermove", (e) => {
    const b = hit.getBoundingClientRect();
    const rel = (e.clientX - b.left) / b.width;
    show(Math.round(rel * (n - 1)), e);
  });
  hit.addEventListener("focus", () => show(cur));
  hit.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { show(cur - 1); e.preventDefault(); }
    if (e.key === "ArrowRight") { show(cur + 1); e.preventDefault(); }
  });
  const hide = () => { cross.setAttribute("visibility", "hidden"); dots.setAttribute("visibility", "hidden"); hideTip(); };
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  f.svg.append(cross, dots, hit);
  container.replaceChildren(f.svg);
  const items = series.map((se) => ({ name: se.name, color: se.color, type: se.dash ? "dash" : "line" }));
  if (band) items.push({ name: band.name || "Intervalo", color: band.color, type: "band" });
  if (items.length > 1) container.append(legend(items));
}

/** Barras horizontales ordenadas. items: [{label, value, color, sub}] */
export function hBars(container, items, { valueFmt = fmt.compact, max = 12 } = {}) {
  container.classList.add("chart");
  items = items.filter((it) => it.value > 0).sort((a, b) => b.value - a.value);
  if (!items.length) return empty(container);
  let shown = items.slice(0, max);
  if (items.length > max) {
    const rest = items.slice(max);
    shown.push({ label: `Otros (${rest.length})`, value: rest.reduce((a, b) => a + b.value, 0), color: "var(--series-other)" });
  }
  const rowH = 26, labelW = Math.min(180, Math.max(90, ...shown.map((it) => it.label.length * 6.6)));
  const width = Math.max(260, container.clientWidth || 500);
  const valW = 72;
  const height = shown.length * rowH + 4;
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img" });
  const vmax = shown[0].value || 1;
  const bw = width - labelW - valW - 12;
  shown.forEach((it, i) => {
    const y = i * rowH + 4;
    const w = Math.max(2, (it.value / vmax) * bw);
    const label = it.label.length > 28 ? it.label.slice(0, 27) + "…" : it.label;
    svg.append(s("text", { x: labelW - 8, y: y + 13, "text-anchor": "end" }, label));
    const bar = s("path", {
      class: "mark", tabindex: 0, fill: it.color || "var(--series-1)",
      d: `M${labelW},${y + 2}H${labelW + w - 4}Q${labelW + w},${y + 2} ${labelW + w},${y + 6}V${y + 14}Q${labelW + w},${y + 18} ${labelW + w - 4},${y + 18}H${labelW}Z`,
    });
    const tip = (e) => showTip(e, it.label, [{ color: it.color, value: valueFmt(it.value), label: it.sub || "" }]);
    bar.addEventListener("pointermove", tip); bar.addEventListener("focus", tip);
    bar.addEventListener("pointerleave", hideTip); bar.addEventListener("blur", hideTip);
    svg.append(bar);
    svg.append(s("text", { class: i === 0 ? "direct-label" : null, x: labelW + w + 6, y: y + 14 }, valueFmt(it.value)));
  });
  container.replaceChildren(svg);
}

/** Heatmap día de la semana × hora (rampa secuencial azul). matrix[7][24] */
export function heatmap(container, matrix, { valueFmt = fmt.int, unit = "consultas" } = {}) {
  container.classList.add("chart");
  const max = Math.max(...matrix.flat());
  if (!(max > 0)) return empty(container);
  const days = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const width = Math.max(320, container.clientWidth || 600);
  const left = 36, top = 4, bottom = 20;
  const cw = (width - left) / 24, ch = Math.min(26, Math.max(16, cw * 0.9));
  const height = top + ch * 7 + bottom;
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img" });
  const steps = 7;
  matrix.forEach((row, d) => {
    svg.append(s("text", { x: left - 6, y: top + d * ch + ch / 2 + 4, "text-anchor": "end" }, days[d]));
    row.forEach((v, hr) => {
      const lvl = v ? Math.max(1, Math.ceil((v / max) * steps)) : 0;
      const cell = s("rect", { class: "mark", x: left + hr * cw + 1, y: top + d * ch + 1, width: cw - 2, height: ch - 2, rx: 3, fill: `var(--seq-${lvl})`, tabindex: v ? 0 : null });
      const tip = (e) => showTip(e, `${days[d]} · ${String(hr).padStart(2, "0")}:00–${String(hr).padStart(2, "0")}:59`, [{ value: valueFmt(v), label: unit }]);
      cell.addEventListener("pointermove", tip); cell.addEventListener("focus", tip);
      cell.addEventListener("pointerleave", hideTip); cell.addEventListener("blur", hideTip);
      svg.append(cell);
    });
  });
  for (let hr = 0; hr < 24; hr += 3) svg.append(s("text", { x: left + hr * cw + cw / 2, y: height - 4, "text-anchor": "middle" }, String(hr).padStart(2, "0")));
  container.replaceChildren(svg);
  const scale = h("div", { class: "heat-scale" }, "Menos",
    ...Array.from({ length: steps + 1 }, (_, i) => h("i", { style: { background: `var(--seq-${i})` } })), "Más",
    h("span", { style: { marginLeft: "8px" }, text: `máx. ${valueFmt(max)} ${unit}` }));
  container.append(scale);
}

/** Tarjeta de gráfico con conmutador "Tabla" para acceder a los valores sin hover. */
export function chartCard({ title, subtitle, render, table, cls = "" }) {
  const body = h("div");
  const tableBox = h("div", { hidden: true });
  const toggle = table ? h("button", { class: "linkbtn", type: "button", text: "Ver tabla" }) : null;
  const card = h("section", { class: `card ${cls}` },
    h("div", { class: "card-head" },
      h("div", {}, h("h3", { text: title }), subtitle ? h("p", { text: subtitle }) : null),
      toggle ? h("div", { class: "card-tools" }, toggle) : null),
    body, tableBox);
  if (toggle) {
    toggle.addEventListener("click", () => {
      const showing = !tableBox.hidden;
      tableBox.hidden = showing; body.hidden = !showing;
      toggle.textContent = showing ? "Ver tabla" : "Ver gráfico";
      if (!showing) tableBox.replaceChildren(simpleTable(table()));
    });
  }
  card._render = () => render(body);
  return card;
}

export function simpleTable({ columns, rows }) {
  const wrap = h("div", { class: "table-wrap" });
  const t = h("table", { class: "data" },
    h("thead", {}, h("tr", {}, columns.map((c) => h("th", { class: c.num ? "num" : "", text: c.label })))),
    h("tbody", {}, rows.map((r) => h("tr", {}, columns.map((c, i) => h("td", { class: c.num ? "num" : "", text: r[i] }))))));
  wrap.append(t);
  return wrap;
}
