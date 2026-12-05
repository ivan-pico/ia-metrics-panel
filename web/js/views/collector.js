// Gestión del colector OpenTelemetry (docker compose).
import { h, fmt, toast, confirmModal } from "../util.js";
import { api } from "../api.js";

const ACTIONS = [
  { id: "start", label: "Arrancar", when: ["exited", "absent", "created"], confirm: null },
  { id: "pause", label: "Pausar", when: ["running"], confirm: ["Pausar el colector", "Mientras esté en pausa no recibirá datos: Claude Code reintentará y luego descartará la telemetría."] },
  { id: "unpause", label: "Reanudar", when: ["paused"], confirm: null },
  { id: "restart", label: "Reiniciar", when: ["running"], confirm: ["Reiniciar el colector", "Se reinicia el contenedor; los datos ya escritos se conservan."] },
  { id: "stop", label: "Parar", when: ["running", "paused"], danger: true, confirm: ["Parar el colector", "Dejará de recoger telemetría hasta que lo vuelvas a arrancar."] },
  { id: "rotate", label: "Rotar datos", when: ["running", "paused", "exited", "absent", "created"], confirm: ["Rotar los ficheros de datos", "Se para el colector, los .jsonl actuales se mueven a data/archive/<fecha>/ (no se borra nada) y se arranca de nuevo. El panel empezará a mostrar solo los datos nuevos."] },
];

const STATE_LABEL = { running: ["Activo", "good"], paused: ["En pausa", "warning"], exited: ["Parado", "critical"], absent: ["No creado", "critical"], created: ["Creado", "warning"], restarting: ["Reiniciando", "warning"] };

export default {
  id: "collector",
  title: "Colector",
  render(ctx) {
    const head = h("div", { class: "view-head" }, h("h2", { text: "Colector OpenTelemetry" }),
      h("p", { text: "Recibe la telemetría de Claude Code en 127.0.0.1:4317 y la guarda en data/*.jsonl" }));

    const statusBox = h("div");
    const actionsBox = h("div", { class: "actions" });
    const logsPre = h("pre", { class: "logs", text: "Cargando logs…" });
    const tailSel = h("select", { "aria-label": "Líneas de log" }, [50, 150, 500, 2000].map((n) => h("option", { value: n, text: `${n} líneas`, selected: n === 150 })));
    const outputPre = h("pre", { class: "logs", hidden: true });

    async function loadLogs() {
      try { const r = await api.logs(tailSel.value); logsPre.textContent = r.logs || "(sin logs)"; logsPre.scrollTop = logsPre.scrollHeight; }
      catch (e) { logsPre.textContent = "No se pudieron leer los logs: " + e.message; }
    }

    function paint(st) {
      const [label, tone] = STATE_LABEL[st.state] || [st.state, "warning"];
      const c = st.containers[0] || {};
      statusBox.replaceChildren(
        h("div", { class: `notice ${tone}`, style: { marginBottom: "16px" } }, h("span", { class: "ico", text: tone === "good" ? "✓" : "!" }),
          h("div", {}, h("p", {}, h("b", { text: label }), c.status ? ` · ${c.status}` : ""), st.error ? h("p", { text: st.error }) : null)),
        h("dl", { class: "kv" },
          h("dt", { text: "Contenedor" }), h("dd", { text: c.name || "—" }),
          h("dt", { text: "Imagen" }), h("dd", { class: "mono", text: c.image || "—" }),
          h("dt", { text: "Datos totales" }), h("dd", { text: fmt.bytes(st.data_size) }),
          h("dt", { text: "Última escritura" }), h("dd", { text: st.last_write ? fmt.datetime(st.last_write) : "—" }),
          ...st.files.flatMap((f) => [h("dt", { text: f.name }), h("dd", { text: `${fmt.bytes(f.size)} · ${fmt.datetime(f.modified)}` })]),
          h("dt", { text: "Archivos rotados" }), h("dd", { text: st.archives.length ? st.archives.join(", ") : "ninguno" })));
      actionsBox.replaceChildren(...ACTIONS.map((a) => {
        const b = h("button", { class: `btn${a.danger ? " danger" : ""}`, type: "button", text: a.label, disabled: !a.when.includes(st.state) });
        b.addEventListener("click", () => run(a, b));
        return b;
      }));
    }

    async function refresh() {
      const st = await ctx.refreshCollector();
      if (st) paint(st);
      loadLogs();
    }

    async function run(a, btn) {
      if (a.confirm && !(await confirmModal(a.confirm[0], a.confirm[1], a.label, a.danger))) return;
      for (const b of actionsBox.querySelectorAll("button")) b.disabled = true;
      btn.textContent = a.label + "…";
      try {
        const r = await api.action(a.id);
        outputPre.hidden = false;
        outputPre.textContent = r.output || r.log || JSON.stringify(r, null, 2);
        toast(r.ok ? `${a.label}: hecho` : `${a.label}: ha fallado`);
        if (a.id === "rotate") ctx.reload();
      } catch (e) {
        toast(`${a.label}: ${e.message}`);
      }
      await refresh();
    }

    const refreshBtn = h("button", { class: "linkbtn", type: "button", text: "Actualizar" });
    refreshBtn.addEventListener("click", refresh);
    tailSel.addEventListener("change", loadLogs);
    const logsBtn = h("button", { class: "linkbtn", type: "button", text: "Recargar logs" });
    logsBtn.addEventListener("click", loadLogs);

    if (ctx.state.collector) paint(ctx.state.collector);
    refresh();

    return [head,
      h("div", { class: "grid two" },
        h("section", { class: "card" }, h("div", { class: "card-head" }, h("h3", { text: "Estado" }), h("div", { class: "card-tools" }, refreshBtn)), statusBox),
        h("section", { class: "card" }, h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Acciones" }), h("p", { text: "Ejecutan docker compose en la carpeta del proyecto" }))),
          actionsBox, h("div", { style: { marginTop: "16px" } }, outputPre),
          h("p", { style: { fontSize: "var(--fs-xs)", color: "var(--text-2)", marginBottom: 0 } },
            "Pausar congela el contenedor (docker pause); Parar lo detiene; Rotar archiva los datos sin borrarlos."))),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h3", { text: "Logs del colector" }), h("div", { class: "card-tools" }, tailSel, logsBtn)), logsPre),
    ];
  },
};
