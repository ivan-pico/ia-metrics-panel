// Cliente de la API local (server.py).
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

export const api = {
  data: (from, to) => req(`/api/data?from=${encodeURIComponent(from || "")}&to=${encodeURIComponent(to || "")}`),
  status: () => req("/api/collector/status"),
  logs: (tail = 150) => req(`/api/collector/logs?tail=${tail}`),
  action: (name) => req(`/api/collector/${name}`, { method: "POST", body: "{}" }),
  settings: () => req("/api/settings"),
  pricing: () => req("/api/pricing"),
  savePricing: (doc) => req("/api/pricing", { method: "PUT", body: JSON.stringify(doc) }),
};
