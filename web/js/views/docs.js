// Documentación: wiki de conceptos del panel. Ruta #docs/<id> → hace scroll al concepto y lo resalta.
import { h, toast } from "../util.js";
import { SECTIONS, CONCEPTS, concept } from "../glossary.js";

let query = ""; // búsqueda, se conserva entre repintados

const domId = (id) => `doc-${id}`;
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const conceptText = (c) => norm([c.term, c.short, ...c.body.map((b) => b.p || b.h || b.code || (b.list || []).join(" "))].join(" "));

function renderBlock(b) {
  if (b.p) return h("p", { text: b.p });
  if (b.h) return h("h4", { text: b.h });
  if (b.code) return h("pre", { class: "doc-code" }, h("code", { text: b.code }));
  if (b.list) return h("ul", {}, b.list.map((li) => h("li", { text: li })));
  return null;
}

function linkFor(id) { return `${location.origin}${location.pathname}#docs/${id}`; }

async function copyLink(id) {
  try {
    await navigator.clipboard.writeText(linkFor(id));
    toast("Enlace copiado");
  } catch {
    toast("No se pudo copiar: " + linkFor(id));
  }
}

function article(c) {
  return h("article", { class: "doc-concept", id: domId(c.id), dataset: { concept: c.id } },
    h("header", {},
      h("h3", {}, h("a", { class: "doc-self", href: `#docs/${c.id}`, text: c.term })),
      h("button", { class: "linkbtn doc-copy", type: "button", "aria-label": `Copiar enlace a ${c.term}`, text: "Copiar enlace", onclick: () => copyLink(c.id) })),
    h("p", { class: "doc-short", text: c.short }),
    c.body.map(renderBlock));
}

function applyFilter(root) {
  const q = norm(query.trim());
  let shown = 0;
  for (const a of root.querySelectorAll(".doc-concept")) {
    const ok = !q || a._text.includes(q);
    a.hidden = !ok; if (ok) shown++;
  }
  for (const s of root.querySelectorAll(".doc-section")) s.hidden = !s.querySelector(".doc-concept:not([hidden])");
  for (const li of root.querySelectorAll(".doc-toc [data-concept]")) {
    li.hidden = !!q && root.querySelector(`#${domId(li.dataset.concept)}`)?.hidden;
  }
  for (const g of root.querySelectorAll(".doc-toc [data-section]")) g.hidden = !g.querySelector("li:not([hidden])");
  root.querySelector(".doc-empty").hidden = shown > 0;
  root.querySelector(".doc-count").textContent = q ? `${shown} de ${CONCEPTS.length} conceptos` : `${CONCEPTS.length} conceptos`;
}

function flash(el) {
  el.classList.remove("doc-flash");
  void el.offsetWidth; // reinicia la animación
  el.classList.add("doc-flash");
  setTimeout(() => el.classList.remove("doc-flash"), 2200);
}

function goTo(root, anchor, ctx) {
  const secId = anchor.startsWith("sec-") ? anchor : `sec-${anchor}`;
  const el = root.querySelector(`#${CSS.escape(domId(anchor))}`) || root.querySelector(`#${CSS.escape(secId)}`);
  if (!el) return;
  if (el.hidden || el.closest("[hidden]")) { // un filtro activo lo ocultaría
    query = ""; root.querySelector(".doc-search input").value = ""; applyFilter(root);
  }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  flash(el);
  for (const a of root.querySelectorAll(".doc-toc a")) a.toggleAttribute("aria-current", a.dataset.target === anchor);
  if (ctx?.state) ctx.state.anchor = null; // ya consumido; un repintado no vuelve a saltar
}

export default {
  id: "docs",
  description: "Explica de dónde sale cada cifra. Glosario y explicación de cada métrica y de cómo se calcula.",
  title: "Documentación",
  render(ctx) {
    const anchor = ctx?.state?.anchor;

    const toc = h("nav", { class: "doc-toc", "aria-label": "Índice de la documentación" },
      SECTIONS.map((s) => {
        const items = CONCEPTS.filter((c) => c.section === s.id);
        return h("div", { class: "doc-toc-group", dataset: { section: s.id } },
          h("a", { class: "doc-toc-sec", href: `#docs/sec-${s.id}`, dataset: { target: `sec-${s.id}` }, text: s.title }),
          h("ul", {}, items.map((c) => h("li", { dataset: { concept: c.id } },
            h("a", { href: `#docs/${c.id}`, dataset: { target: c.id }, text: c.term })))));
      }));

    const search = h("input", { type: "search", placeholder: "Buscar concepto…", "aria-label": "Buscar en la documentación", value: query });
    const side = h("aside", { class: "doc-side" },
      h("label", { class: "doc-search" }, search),
      h("p", { class: "doc-count" }),
      toc);

    const sections = SECTIONS.map((s) => h("section", { class: "doc-section", id: `sec-${s.id}` },
      h("h2", { text: s.title }),
      CONCEPTS.filter((c) => c.section === s.id).map(article)));

    const main = h("div", { class: "doc-main" },
      h("div", { class: "doc-intro card" },
        h("div", {},
          h("h2", { text: "Documentación del panel" }),
          h("p", { text: "Qué significa cada cifra, de qué dato de Claude Code sale, cómo se calcula y cómo interpretarla. Desde cualquier icono «i» del panel se llega directamente al concepto." })),
        h("a", { class: "btn", href: "#overview", text: "← Volver al Resumen" })),
      h("div", { class: "doc-empty card", hidden: true }, h("p", { text: "Ningún concepto coincide con la búsqueda." })),
      sections);

    const root = h("div", { class: "docs" }, side, main);
    for (const a of root.querySelectorAll(".doc-concept")) a._text = conceptText(concept(a.dataset.concept));
    search.addEventListener("input", () => { query = search.value; applyFilter(root); });
    applyFilter(root);

    // Tras insertar en el DOM (app.js pinta y luego llama a _render de las .card).
    if (anchor) requestAnimationFrame(() => setTimeout(() => goTo(root, anchor, ctx), 30));
    else if (!query) requestAnimationFrame(() => document.querySelector("#content")?.scrollTo?.({ top: 0 }));
    return root;
  },
};
