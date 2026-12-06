// Cliente de la API local (server.py) o, sin servidor, lectura de un summary.json estático.
// URL del resumen (modo estático), por prioridad: ?summary=URL, localStorage "iam.summaryUrl",
// <meta name="iam-summary-url" content="...">, y por defecto ./summary.json.
const summaryUrl = () => {
  let q = null;
  try { q = new URLSearchParams(location.search).get("summary"); } catch (_) {}
  let ls = null;
  try { ls = localStorage.getItem("iam.summaryUrl"); } catch (_) {}
  return q || ls || document.querySelector('meta[name="iam-summary-url"]')?.content || "./summary.json";
};

/** Detecta si hay servidor local (API JSON). Sin él, modo estático. */
async function detect() {
  try {
    const r = await fetch("api/collector/status", { cache: "no-store" });
    const ct = r.headers.get("content-type") || "";
    return r.ok && ct.includes("json") ? "server" : "static";
  } catch { return "static"; }
}

const inRange = (ts, f, t) => { const d = String(ts || "").slice(0, 10); return (!f || d >= f) && (!t || d <= t); };
const byDay = (o, f, t) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => inRange(k, f, t)));

async function staticData(from, to) {
  const r = await fetch(summaryUrl(), { cache: "no-store" });
  if (!r.ok) throw new Error(`summary.json: HTTP ${r.status}`);
  const d = await r.json();
  const flt = (rows) => (rows || []).filter((x) => inRange(x.ts, from, to));
  return {
    ...d,
    range: { from: from || null, to: to || null },
    requests: flt(d.requests), prompts: flt(d.prompts), tools: flt(d.tools), errors: flt(d.errors),
    metrics_daily: byDay(d.metrics_daily, from, to),
    metrics_daily_by_user: Object.fromEntries(Object.entries(d.metrics_daily_by_user || {}).map(([u, days]) => [u, byDay(days, from, to)])),
    users: d.users || {},
  };
}

async function req(path, opts = {}) {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  let body;
  try { body = await r.json(); } catch { body = {}; }
  if (!r.ok && !body.output) {
    const err = new Error(body.error || `HTTP ${r.status}`);
    err.details = body.details || [];
    throw err;
  }
  return body;
}

const mode = { value: "server" };
const ready = detect().then((m) => { mode.value = m; return m; });

export const api = {
  ready,
  get static() { return mode.value === "static"; },
  data: (from, to) => mode.value === "static" ? staticData(from, to) : req(`/api/data?from=${encodeURIComponent(from || "")}&to=${encodeURIComponent(to || "")}`),
  status: () => req("/api/collector/status"),
  logs: (tail = 150) => req(`/api/collector/logs?tail=${tail}`),
  action: (name) => req(`/api/collector/${name}`, { method: "POST", body: "{}" }),
  settings: () => req("/api/settings"),
  pricing: () => req("/api/pricing"),
  savePricing: (doc) => req("/api/pricing", { method: "PUT", body: JSON.stringify(doc) }),
};
