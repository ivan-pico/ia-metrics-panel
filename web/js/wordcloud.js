// Nube de palabras "semántica": palabras agrupadas por tema; cada tema crece en espiral
// desde su propio ancla, así los temas forman regiones visibles. Sin dependencias.
import { s, h } from "./util.js";
import { showTip, hideTip } from "./charts.js";

const STOP = new Set(`
a al algo algún alguna algunas alguno algunos ante antes aquí así aun aunque bien cada casi como con contra cual cuales cuando de del desde donde dos durante e el ella ellas ellos en entre era es esa esas ese eso esos esta está están estar estas este esto estos fue fueron ha había han hasta hay haz hacer hace la las le les lo los más me mi mis mismo mucho muy nada ni no nos o otra otras otro otros para pero poco por porque puede pueden puedes que qué quiero se sea según ser si sí sin sino sobre solo sólo son su sus también tan tanto te tengo tiene tienen todo todos tu tus un una uno unos unas usa usar y ya yo él ahora luego vez cómo dónde cuál quién eres estoy necesito favor gracias hola dame dime oye vale ok
the a an and or but if then else of to in on for with at by from as is are was were be been being it its this that these those there here i you he she we they me my your our their do does did done have has had can could should would will shall may might must not no yes so than too very just also about into over under again more most some any all each other such only own same what which who whom when where why how please thanks hello let make get got use using used want need like one two new file files
`.trim().split(/\s+/));

export const CATEGORIES = [
  { id: "debug", name: "Depuración", words: ["error", "errores", "bug", "bugs", "fallo", "falla", "falla", "debug", "depura", "arregla", "arreglar", "fix", "excepción", "exception", "crash", "traza", "stack", "problema", "funciona", "roto", "warning"] },
  { id: "tests", name: "Tests", words: ["test", "tests", "prueba", "pruebas", "pytest", "jest", "vitest", "coverage", "cobertura", "unit", "unitario", "unitarios", "e2e", "playwright", "verifica"] },
  { id: "refactor", name: "Refactor", words: ["refactor", "refactoriza", "refactorizar", "limpia", "simplifica", "renombra", "rename", "mejora", "optimiza", "reorganiza", "duplicado", "clean"] },
  { id: "docs", name: "Documentación", words: ["doc", "docs", "readme", "documenta", "documentación", "comentario", "comentarios", "explica", "explain", "describe", "resumen", "resume", "guía"] },
  { id: "infra", name: "Infra / DevOps", words: ["docker", "compose", "deploy", "despliegue", "despliega", "servidor", "server", "nginx", "pipeline", "kubernetes", "git", "commit", "push", "rama", "branch", "colector", "otel", "linux", "bash", "script", "ssh", "dns"] },
  { id: "front", name: "Frontend", words: ["web", "css", "html", "panel", "página", "pagina", "botón", "boton", "estilo", "react", "vue", "componente", "gráfico", "grafica", "gráfica", "diseño", "ui", "pantalla", "responsive"] },
  { id: "data", name: "Datos", words: ["datos", "data", "sql", "base", "tabla", "json", "csv", "consulta", "consultas", "query", "métricas", "metricas", "excel", "postgres", "api"] },
  { id: "ai", name: "IA / Agentes", words: ["ia", "ai", "claude", "modelo", "modelos", "prompt", "prompts", "agente", "agentes", "tokens", "llm", "subagente", "mcp", "skill"] },
];
const WORD2CAT = new Map();
CATEGORIES.forEach((c, i) => c.words.forEach((w) => WORD2CAT.set(w, i)));
export const catColor = (i) => (i == null || i < 0 ? "var(--series-other)" : `var(--series-${i + 1})`);

export function tokenize(text) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/(?:^|\s)[~.]?\/[\w./-]+/g, " ")
    .replace(/[\w.-]+@[\w.-]+/g, " ")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length >= 3 && w.length <= 24 && !STOP.has(w));
}

export function categorize(word) { return WORD2CAT.has(word) ? WORD2CAT.get(word) : -1; }

export function wordFreq(texts) {
  const m = new Map();
  for (const t of texts) for (const w of tokenize(t)) m.set(w, (m.get(w) || 0) + 1);
  return [...m.entries()].map(([word, n]) => ({ word, n, cat: categorize(word) })).sort((a, b) => b.n - a.n);
}

/** Pinta la nube en `container`. words: [{word,n,cat}] */
export function renderCloud(container, words, { max = 90, height = 380 } = {}) {
  container.classList.add("cloud");
  words = words.slice(0, max);
  if (!words.length) { container.replaceChildren(h("div", { class: "chart-empty", text: "Sin palabras suficientes" })); return; }
  const width = Math.max(320, container.clientWidth || 700);
  const ctx = document.createElement("canvas").getContext("2d");
  const font = getComputedStyle(document.body).fontFamily;
  const nmax = words[0].n, nmin = words[words.length - 1].n;
  const size = (n) => Math.round(12 + (nmax === nmin ? 0.5 : Math.sqrt((n - nmin) / (nmax - nmin))) * 34);

  // Anclas: una por tema presente, repartidas en una elipse; "otros" al centro.
  const cats = [...new Set(words.map((w) => w.cat))].filter((c) => c >= 0);
  const anchors = new Map([[-1, [width / 2, height / 2]]]);
  cats.forEach((c, i) => {
    const ang = (i / cats.length) * Math.PI * 2 - Math.PI / 2;
    anchors.set(c, [width / 2 + Math.cos(ang) * width * 0.28, height / 2 + Math.sin(ang) * height * 0.3]);
  });

  const placed = [];
  const hits = (r) => placed.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y);
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img", "aria-label": "Nube de palabras de los prompts" });
  for (const w of words) {
    const fs = size(w.n);
    ctx.font = `650 ${fs}px ${font}`;
    const tw = ctx.measureText(w.word).width + 4, th = fs * 1.05;
    const [ax, ay] = anchors.get(w.cat) || anchors.get(-1);
    let ok = null;
    for (let t = 0; t < 1400; t++) {
      const ang = t * 0.35, rad = 2 * Math.sqrt(t) * 3.2;
      const cx = ax + Math.cos(ang) * rad * 1.4, cy = ay + Math.sin(ang) * rad;
      const r = { x: cx - tw / 2, y: cy - th / 2, w: tw, h: th };
      if (r.x < 2 || r.y < 2 || r.x + r.w > width - 2 || r.y + r.h > height - 2) continue;
      if (!hits(r)) { ok = r; break; }
    }
    if (!ok) continue;
    placed.push(ok);
    const el = s("text", {
      x: ok.x + ok.w / 2, y: ok.y + ok.h * 0.8, "text-anchor": "middle", "font-size": fs,
      style: `color:${catColor(w.cat)}`, tabindex: 0,
    }, w.word);
    const tip = (e) => showTip(e, w.word, [{ color: catColor(w.cat), value: `${w.n}×`, label: w.cat >= 0 ? CATEGORIES[w.cat].name : "Sin tema" }]);
    el.addEventListener("pointermove", tip); el.addEventListener("focus", tip);
    el.addEventListener("pointerleave", hideTip); el.addEventListener("blur", hideTip);
    svg.append(el);
  }
  container.replaceChildren(svg);
}
