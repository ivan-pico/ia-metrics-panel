// Tabla de datos ordenable, filtrable por texto y paginada.
import { h } from "./util.js";

/**
 * columns: [{ key, label, num, format(v,row), value(row) }]
 * Devuelve un nodo con buscador, tabla y pie con recuento + "Mostrar más".
 */
export function dataTable({ columns, rows, pageSize = 100, sortKey, sortDir = "desc", placeholder = "Filtrar filas…", exportName }) {
  let key = sortKey || columns[0].key, dir = sortDir, limit = pageSize, query = "";
  const val = (c, r) => (c.value ? c.value(r) : r[c.key]);

  const search = h("input", { type: "search", placeholder, "aria-label": placeholder });
  const tbody = h("tbody");
  const thead = h("thead", {}, h("tr", {}, columns.map((c) => {
    const th = h("th", { class: c.num ? "num" : "", scope: "col", tabindex: 0, text: c.label });
    const sortBy = () => { if (key === c.key) dir = dir === "asc" ? "desc" : "asc"; else { key = c.key; dir = c.num ? "desc" : "asc"; } paint(); };
    th.addEventListener("click", sortBy);
    th.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sortBy(); } });
    th.dataset.key = c.key;
    return th;
  })));
  const count = h("span");
  const more = h("button", { class: "linkbtn", type: "button", text: "Mostrar más" });
  more.addEventListener("click", () => { limit += pageSize; paint(); });
  const csv = exportName ? h("button", { class: "linkbtn", type: "button", text: "Exportar CSV" }) : null;

  function filtered() {
    const q = query.trim().toLowerCase();
    let out = q ? rows.filter((r) => columns.some((c) => String(val(c, r) ?? "").toLowerCase().includes(q))) : rows.slice();
    const col = columns.find((c) => c.key === key);
    out.sort((a, b) => {
      const x = val(col, a), y = val(col, b);
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "es");
      return dir === "asc" ? cmp : -cmp;
    });
    return out;
  }
  function paint() {
    const list = filtered();
    for (const th of thead.querySelectorAll("th")) th.setAttribute("aria-sort", th.dataset.key === key ? (dir === "asc" ? "ascending" : "descending") : "none");
    tbody.replaceChildren(...list.slice(0, limit).map((r) => h("tr", {}, columns.map((c) => {
      const v = val(c, r);
      const out = c.format ? c.format(v, r) : v ?? "—";
      return h("td", { class: c.num ? "num" : "" }, out instanceof Node ? out : String(out));
    }))));
    count.textContent = `${Math.min(limit, list.length)} de ${list.length} filas`;
    more.hidden = list.length <= limit;
  }
  search.addEventListener("input", () => { query = search.value; limit = pageSize; paint(); });
  if (csv) csv.addEventListener("click", () => {
    const list = filtered();
    const esc = (x) => `"${String(x ?? "").replaceAll('"', '""')}"`;
    const text = [columns.map((c) => esc(c.label)).join(","), ...list.map((r) => columns.map((c) => esc(val(c, r))).join(","))].join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv" })), download: exportName });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  paint();
  return h("div", {},
    h("div", { class: "table-tools" }, search),
    h("div", { class: "table-wrap" }, h("table", { class: "data" }, thead, tbody)),
    h("div", { class: "table-foot" }, count, more, csv));
}
