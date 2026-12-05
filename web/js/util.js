// Utilidades compartidas: DOM, formato, fechas y estadística.

/** Crea un elemento. Los textos se insertan siempre con textContent (datos no confiables). */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVGNS = "http://www.w3.org/2000/svg";
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) {
    if (c == null) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// ---------- Formato (es-ES) ----------
const nf0 = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
export const fmt = {
  int: (n) => nf0.format(n || 0),
  num: (n) => nf1.format(n || 0),
  compact(n) {
    n = n || 0;
    const a = Math.abs(n);
    if (a >= 1e9) return nf1.format(n / 1e9) + " G";
    if (a >= 1e6) return nf1.format(n / 1e6) + " M";
    if (a >= 1e3) return nf1.format(n / 1e3) + " k";
    return nf1.format(n);
  },
  usd(n) {
    n = n || 0;
    const a = Math.abs(n);
    const digits = a === 0 ? 2 : a < 0.01 ? 4 : a < 1 ? 3 : 2;
    return new Intl.NumberFormat("es-ES", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  },
  pct: (n) => nf1.format((n || 0) * 100) + " %",
  ms(n) {
    if (n == null || isNaN(n)) return "—";
    return n >= 1000 ? nf2.format(n / 1000) + " s" : nf0.format(n) + " ms";
  },
  duration(sec) {
    sec = Math.round(sec || 0);
    if (sec < 60) return sec + " s";
    const m = Math.floor(sec / 60);
    if (m < 60) return m + " min " + (sec % 60) + " s";
    return Math.floor(m / 60) + " h " + (m % 60) + " min";
  },
  bytes(b) {
    b = b || 0;
    const u = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return nf1.format(b) + " " + u[i];
  },
  day(d) {
    const [y, m, dd] = d.split("-").map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  },
  dayLong(d) {
    const [y, m, dd] = d.split("-").map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  },
  datetime: (ts) => ts ? new Date(ts).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "medium" }) : "—",
};

// ---------- Fechas (siempre locales, formato YYYY-MM-DD) ----------
export function isoDay(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}
export function parseDay(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); }
export function dayRange(from, to) {
  const out = [];
  if (!from || !to || from > to) return out;
  for (let d = from; d <= to; d = addDays(d, 1)) { out.push(d); if (out.length > 3660) break; }
  return out;
}
export function today() { return isoDay(new Date()); }
export function presetRange(p) {
  const t = today();
  switch (p) {
    case "1d": return { from: t, to: t };
    case "7d": return { from: addDays(t, -6), to: t };
    case "28d": return { from: addDays(t, -27), to: t };
    case "90d": return { from: addDays(t, -89), to: t };
    case "ytd": return { from: `${t.slice(0, 4)}-01-01`, to: t };
    default: return { from: addDays(t, -27), to: t };
  }
}

// ---------- Estadística ----------
export const sum = (a, f = (x) => x) => a.reduce((acc, x) => acc + (f(x) || 0), 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);
export function percentile(arr, p) {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return a[lo] + (a[hi] - a[lo]) * (i - lo);
}
export function groupBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}
/** Regresión lineal por mínimos cuadrados: y = a + b·x. Devuelve también el error típico residual. */
export function linreg(ys) {
  const n = ys.length;
  if (n < 2) return { a: ys[0] || 0, b: 0, se: 0, n };
  const xs = ys.map((_, i) => i);
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const b = sxx ? sxy / sxx : 0, a = my - b * mx;
  const res = ys.map((y, i) => y - (a + b * i));
  const se = n > 2 ? Math.sqrt(sum(res, (r) => r * r) / (n - 2)) : Math.abs(res[0] || 0);
  return { a, b, se, n, mx, sxx };
}
export function movingAvg(ys, w) {
  return ys.map((_, i) => { const s0 = Math.max(0, i - w + 1); return mean(ys.slice(s0, i + 1)); });
}

// ---------- Color por entidad (fijo; nunca por rango) ----------
const SLOTS = 8;
const registry = new Map();
/** Registra el orden estable de las entidades (p.ej. modelos ordenados por nombre sobre todo el histórico). */
export function registerEntities(kind, names) {
  const sorted = [...new Set(names)].sort();
  registry.set(kind, sorted);
}
export function entityColor(kind, name) {
  const list = registry.get(kind) || [];
  const i = list.indexOf(name);
  if (i < 0 || i >= SLOTS) return "var(--series-other)";
  return `var(--series-${i + 1})`;
}
export function cssVar(name) {
  const m = /^var\((--[\w-]+)\)$/.exec(name);
  return m ? getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() : name;
}

export function shortId(id) { return id ? String(id).slice(0, 8) : "—"; }

let toastTimer;
export function toast(msg) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: "toast", role: "status", text: msg });
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3500);
}

/** Modal de confirmación propio (sin alert/confirm nativos). */
export function confirmModal(title, text, okLabel = "Confirmar", danger = false) {
  const dlg = document.getElementById("modal");
  dlg.querySelector("#modal-title").textContent = title;
  dlg.querySelector("#modal-text").textContent = text;
  const ok = dlg.querySelector("#modal-ok");
  ok.textContent = okLabel;
  ok.classList.toggle("danger", danger);
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((res) => dlg.addEventListener("close", () => res(dlg.returnValue === "ok"), { once: true }));
}
