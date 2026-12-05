// Configuración de Claude Code: settings actual + generador del bloque de telemetría.
// Solo lectura: el panel nunca escribe settings.json; genera el JSON para copiar y pegar.
import { h, toast } from "../util.js";
import { api } from "../api.js";

// Variables comprobadas en el binario de Claude Code (2.1.x).
const KEYS = [
  "CLAUDE_CODE_ENABLE_TELEMETRY", "OTEL_METRICS_EXPORTER", "OTEL_LOGS_EXPORTER", "OTEL_EXPORTER_OTLP_PROTOCOL",
  "OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_METRIC_EXPORT_INTERVAL", "OTEL_LOGS_EXPORT_INTERVAL", "OTEL_LOG_USER_PROMPTS",
  "OTEL_LOG_TOOL_DETAILS", "OTEL_LOG_ASSISTANT_RESPONSES", "OTEL_RESOURCE_ATTRIBUTES", "OTEL_METRICS_INCLUDE_SESSION_ID",
  "OTEL_METRICS_INCLUDE_ACCOUNT_UUID", "OTEL_METRICS_INCLUDE_VERSION",
];
const isTelemetryKey = (k) => k.startsWith("OTEL_") || k.startsWith("CLAUDE_CODE_ENABLE_TELEMETRY");

function defaultsFrom(env = {}) {
  const attrs = Object.fromEntries((env.OTEL_RESOURCE_ATTRIBUTES || "").split(",").filter(Boolean).map((p) => {
    const [k, ...v] = p.split("="); return [k.trim(), decodeURIComponent(v.join("=").trim())];
  }));
  return {
    target: "user",
    enabled: env.CLAUDE_CODE_ENABLE_TELEMETRY === "1" || env.CLAUDE_CODE_ENABLE_TELEMETRY === undefined,
    metrics: env.OTEL_METRICS_EXPORTER || "otlp",
    logs: env.OTEL_LOGS_EXPORTER || "otlp",
    protocol: env.OTEL_EXPORTER_OTLP_PROTOCOL || "grpc",
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://127.0.0.1:4317",
    metricInterval: env.OTEL_METRIC_EXPORT_INTERVAL || "60000",
    logsInterval: env.OTEL_LOGS_EXPORT_INTERVAL || "5000",
    userPrompts: env.OTEL_LOG_USER_PROMPTS === "1",
    toolDetails: env.OTEL_LOG_TOOL_DETAILS === "1",
    responses: env.OTEL_LOG_ASSISTANT_RESPONSES === "1",
    department: attrs.department || "", team: attrs.team || "", costCenter: attrs.cost_center || "",
    sessionId: env.OTEL_METRICS_INCLUDE_SESSION_ID !== "false",
    accountUuid: env.OTEL_METRICS_INCLUDE_ACCOUNT_UUID !== "false",
    version: env.OTEL_METRICS_INCLUDE_VERSION === "true",
  };
}

function buildEnv(o) {
  if (!o.enabled) return {};
  const env = { CLAUDE_CODE_ENABLE_TELEMETRY: "1" };
  if (o.metrics !== "none") env.OTEL_METRICS_EXPORTER = o.metrics;
  if (o.logs !== "none") env.OTEL_LOGS_EXPORTER = o.logs;
  const otlp = o.metrics === "otlp" || o.logs === "otlp";
  if (otlp) {
    env.OTEL_EXPORTER_OTLP_PROTOCOL = o.protocol;
    env.OTEL_EXPORTER_OTLP_ENDPOINT = o.endpoint.trim();
  }
  if (o.metrics !== "none" && String(o.metricInterval) !== "60000") env.OTEL_METRIC_EXPORT_INTERVAL = String(o.metricInterval);
  if (o.logs !== "none" && String(o.logsInterval) !== "5000") env.OTEL_LOGS_EXPORT_INTERVAL = String(o.logsInterval);
  if (o.userPrompts) env.OTEL_LOG_USER_PROMPTS = "1";
  if (o.toolDetails) env.OTEL_LOG_TOOL_DETAILS = "1";
  if (o.responses) env.OTEL_LOG_ASSISTANT_RESPONSES = "1";
  const enc = (v) => encodeURIComponent(v.trim());
  const attrs = [["department", o.department], ["team", o.team], ["cost_center", o.costCenter]].filter(([, v]) => v.trim()).map(([k, v]) => `${k}=${enc(v)}`);
  if (attrs.length) env.OTEL_RESOURCE_ATTRIBUTES = attrs.join(",");
  if (!o.sessionId) env.OTEL_METRICS_INCLUDE_SESSION_ID = "false";
  if (!o.accountUuid) env.OTEL_METRICS_INCLUDE_ACCOUNT_UUID = "false";
  if (o.version) env.OTEL_METRICS_INCLUDE_VERSION = "true";
  return env;
}

/** JSON con resaltado; líneas con claves de telemetría marcadas. Todo vía textContent. */
function highlight(obj) {
  const pre = h("pre", { class: "code" });
  const text = JSON.stringify(obj, null, 2);
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  for (const line of text.split("\n")) {
    const km = /^\s*"([^"]+)"\s*:/.exec(line);
    const holder = km && isTelemetryKey(km[1]) ? h("span", { class: "hl" }) : pre;
    let last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(line))) {
      holder.append(line.slice(last, m.index));
      if (m[1]) { holder.append(h("span", { class: m[2] ? "k" : "s", text: m[1] })); if (m[2]) holder.append(m[2]); }
      else if (m[3]) holder.append(h("span", { class: "b", text: m[3] }));
      else holder.append(h("span", { class: "n", text: m[4] }));
      last = re.lastIndex;
    }
    holder.append(line.slice(last));
    if (holder !== pre) pre.append(holder);
    pre.append("\n");
  }
  return pre;
}

export default {
  id: "config",
  title: "Configuración",
  render(ctx) {
    const head = h("div", { class: "view-head" }, h("h2", { text: "Configuración de Claude Code" }),
      h("p", { text: "El panel no modifica ningún archivo: elige las opciones y copia el resultado." }));
    const currentBox = h("div", { text: "Cargando settings…" });
    const outBox = h("div");
    const form = h("form", { class: "form", autocomplete: "off" });
    let current = null;
    let opts = null;

    const field = (key, label, input, hint) => {
      input.name = key;
      return h("label", { class: input.type === "checkbox" ? "row" : "stack" }, input.type === "checkbox" ? [input, h("span", {}, label, hint ? h("small", { text: " — " + hint }) : null)] : [h("span", { text: label }), input, hint ? h("small", { text: hint }) : null]);
    };
    const sel = (key, options) => h("select", {}, options.map(([v, l]) => h("option", { value: v, text: l, selected: opts[key] === v })));
    const chk = (key) => h("input", { type: "checkbox", checked: !!opts[key] });
    const txt = (key, extra = {}) => h("input", { type: "text", value: opts[key], ...extra });

    function readForm() {
      const fd = new FormData(form);
      for (const k of Object.keys(opts)) {
        const el = form.elements[k];
        if (!el) continue;
        opts[k] = el.type === "checkbox" ? el.checked : fd.get(k);
      }
      if (form.elements.target) opts.target = fd.get("target");
    }

    function buildForm() {
      form.replaceChildren(
        h("fieldset", {}, h("legend", { text: "Destino" }),
          field("target", "Archivo", sel("target", [["user", "Usuario · ~/.claude/settings.json"], ["managed", "Gestionado (empresa) · /etc/claude-code/managed-settings.json"]]),
            "El gestionado lo despliega IT, requiere permisos de administrador y el usuario no lo puede desactivar.")),
        h("fieldset", {}, h("legend", { text: "Exportación" }),
          field("enabled", "Activar telemetría", chk("enabled"), "CLAUDE_CODE_ENABLE_TELEMETRY"),
          h("div", { class: "inline" },
            field("metrics", "Métricas", sel("metrics", [["otlp", "otlp"], ["prometheus", "prometheus"], ["console", "console"], ["none", "ninguno"]])),
            field("logs", "Eventos (logs)", sel("logs", [["otlp", "otlp"], ["console", "console"], ["none", "ninguno"]])),
            field("protocol", "Protocolo OTLP", sel("protocol", [["grpc", "grpc"], ["http/protobuf", "http/protobuf"], ["http/json", "http/json"]]))),
          field("endpoint", "Endpoint OTLP", txt("endpoint", { spellcheck: "false" }), "Colector local: http://127.0.0.1:4317 (gRPC). HTTP usa normalmente el puerto 4318."),
          h("div", { class: "inline" },
            field("metricInterval", "Intervalo métricas (ms)", h("input", { type: "number", min: 1000, step: 1000, value: opts.metricInterval }), "por defecto 60000"),
            field("logsInterval", "Intervalo eventos (ms)", h("input", { type: "number", min: 1000, step: 1000, value: opts.logsInterval }), "por defecto 5000"))),
        h("fieldset", {}, h("legend", { text: "Contenido registrado (privacidad)" }),
          field("userPrompts", "Registrar el texto de los prompts", chk("userPrompts"), "OTEL_LOG_USER_PROMPTS · necesario para la nube de palabras"),
          field("toolDetails", "Detalle de herramientas", chk("toolDetails"), "OTEL_LOG_TOOL_DETAILS · comandos y rutas usados por el agente"),
          field("responses", "Registrar respuestas del asistente", chk("responses"), "OTEL_LOG_ASSISTANT_RESPONSES"),
          field("sessionId", "Incluir session.id en métricas", chk("sessionId"), "OTEL_METRICS_INCLUDE_SESSION_ID"),
          field("accountUuid", "Incluir account UUID en métricas", chk("accountUuid"), "OTEL_METRICS_INCLUDE_ACCOUNT_UUID"),
          field("version", "Incluir versión de Claude Code", chk("version"), "OTEL_METRICS_INCLUDE_VERSION")),
        h("fieldset", {}, h("legend", { text: "Atributos de organización" }),
          h("div", { class: "inline" },
            field("department", "Departamento", txt("department", { placeholder: "ingeniería" })),
            field("team", "Equipo", txt("team", { placeholder: "backend" })),
            field("costCenter", "Centro de coste", txt("costCenter", { placeholder: "CC-1234" }))),
          h("small", { style: { color: "var(--text-2)", fontSize: "var(--fs-xs)" }, text: "Se envían como OTEL_RESOURCE_ATTRIBUTES; permiten agregar por equipo sin identificar personas." })),
      );
    }

    function paintOutput() {
      readForm();
      const env = buildEnv(opts);
      let result, path, note = null;
      if (opts.target === "managed") {
        result = { env };
        path = "/etc/claude-code/managed-settings.json";
        note = "Bloque completo para el archivo gestionado. Si ya existe, fusiona la clave env a mano.";
      } else {
        result = JSON.parse(JSON.stringify(current?.user?.settings || {}));
        const prevEnv = { ...(result.env || {}) };
        for (const k of KEYS) delete prevEnv[k];
        result.env = { ...prevEnv, ...env };
        if (!Object.keys(result.env).length) delete result.env;
        path = "~/.claude/settings.json";
        note = "Tu settings.json actual con el bloque de telemetría fusionado; el resto de claves se conserva.";
      }
      const text = JSON.stringify(result, null, 2);
      const masked = text.includes("••••••");
      const copy = h("button", { class: "btn primary", type: "button", text: "Copiar" });
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(text); toast("Copiado al portapapeles"); }
        catch { toast("No se pudo copiar; selecciona el texto manualmente"); }
      });
      const warnings = [];
      if (masked) warnings.push("Hay valores secretos ocultos (••••••): sustitúyelos por los originales antes de pegar.");
      if (opts.userPrompts) warnings.push("Registrar prompts guarda su texto completo en el colector. Úsalo solo con el acuerdo de las personas afectadas.");
      if (opts.protocol !== "grpc" && /:4317\b/.test(opts.endpoint)) warnings.push("El colector local solo escucha gRPC en 4317: con HTTP hay que añadir un receptor http en otel-config.yaml.");
      outBox.replaceChildren(
        h("div", { class: "copy-row" }, copy, h("span", { class: "path", text: path })),
        h("p", { style: { margin: "0 0 12px", fontSize: "var(--fs-xs)", color: "var(--text-2)" }, text: note + " Reinicia Claude Code (o recarga VS Code) para aplicarlo." }),
        ...warnings.map((w) => h("div", { class: "notice warning", style: { marginBottom: "8px" } }, h("span", { class: "ico", text: "!" }), h("p", { text: w }))),
        highlight(result));
    }

    form.addEventListener("input", paintOutput);
    form.addEventListener("change", paintOutput);

    api.settings().then((r) => {
      current = r;
      const u = r.user || {};
      opts = defaultsFrom(u.settings?.env);
      buildForm();
      paintOutput();
      const parts = [];
      parts.push(h("div", { class: "copy-row" }, h("span", { class: "path", text: u.path || "~/.claude/settings.json" }),
        h("span", { class: "badge", text: u.exists ? "solo lectura" : "no existe" })));
      if (u.error) parts.push(h("div", { class: "notice critical" }, h("span", { class: "ico", text: "!" }), h("p", { text: "No se pudo leer: " + u.error })));
      else if (u.exists) parts.push(highlight(u.settings));
      const m = r.managed || {};
      parts.push(h("div", { class: "copy-row", style: { marginTop: "16px" } }, h("span", { class: "path", text: m.path }),
        h("span", { class: "badge", text: m.exists ? "existe" : "no existe" })));
      if (m.exists && m.settings) parts.push(highlight(m.settings));
      parts.push(h("p", { style: { fontSize: "var(--fs-xs)", color: "var(--text-2)", marginBottom: 0 }, text: "Resaltadas: claves de telemetría. Los valores con nombre de secreto (TOKEN, KEY, HEADERS…) se muestran ocultos." }));
      currentBox.replaceChildren(...parts);
    }).catch((e) => { currentBox.textContent = "Error al leer settings: " + e.message; });

    return [head,
      h("div", { class: "grid two" },
        h("section", { class: "card" }, h("div", { class: "card-head" }, h("h3", { text: "Generador" })), form),
        h("section", { class: "card" }, h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Resultado para pegar" }))), outBox)),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h3", { text: "Configuración actual" })), currentBox),
    ];
  },
};
