// Ajustes del panel: preferencias de visualización (efecto inmediato, guardadas en el navegador).
import { h } from "../util.js";
import { getPref, setPref } from "../prefs.js";

function radioGroup(name, legend, value, options, onChange) {
  return h("fieldset", { class: "radio-group" },
    h("legend", { text: legend }),
    options.map((o) => {
      const input = h("input", { type: "radio", name, value: o.value, checked: o.value === value });
      input.addEventListener("change", () => { if (input.checked) onChange(o.value); });
      return h("label", { class: "radio-option" }, input,
        h("span", {}, h("b", { text: o.label }), o.help ? h("small", { text: o.help }) : null));
    }));
}

export default {
  id: "settings",
  title: "Ajustes",
  render(ctx) {
    const head = h("div", { class: "view-head" }, h("h2", { text: "Ajustes" }),
      h("p", { text: "Se guardan en este navegador y se aplican al momento." }));

    const users = Object.keys(ctx.data?.users || {});
    const example = users[0];
    const privacy = h("section", { class: "card settings-card" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Privacidad" }),
        h("p", { text: "Cómo se identifica a cada persona en tablas, filtros y gráficos." }))),
      radioGroup("userDisplay", "Mostrar usuarios como", getPref("userDisplay"), [
        { value: "pseudo", label: "Seudónimo", help: `Código estable por persona${example ? `, p. ej. ${example}` : ""}. Recomendado para informes y presentaciones.` },
        { value: "email", label: "Email completo", help: "Muestra el email o identificador de la cuenta tal como llega en la telemetría." },
      ], (v) => setPref("userDisplay", v)),
      h("div", { class: "notice warning", style: { marginTop: "12px" } }, h("span", { class: "ico", text: "!" }),
        h("div", {}, h("p", { text: "Mostrar emails identifica a personas concretas." }),
          h("p", { text: "En un despliegue de empresa, informa antes a la plantilla y a su representación, y comparte solo agregados por equipo." }))));

    const more = h("section", { class: "card settings-card muted" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", { text: "Más opciones" }),
        h("p", { text: "Aquí irán otras preferencias del panel (moneda, zona horaria, umbrales de alerta…)." }))));

    return [head, h("div", { class: "grid settings-grid" }, privacy, more)];
  },
};
