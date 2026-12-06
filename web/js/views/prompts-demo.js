// Prompts de ejemplo para el panel público: son ficticios y se generan en el navegador.
// Nunca se leen ni se publican prompts reales (privacidad).
const SAMPLES = [
  "Revisa este componente y propón cómo simplificar el estado y evitar renders innecesarios",
  "Añade un test que cubra el caso de error cuando el servidor devuelve un 500",
  "Explícame qué hace esta función y si hay algún bug con las fechas",
  "Refactoriza el módulo de facturación para separar la lógica de la interfaz",
  "Escribe la documentación del endpoint y un ejemplo de petición",
  "Por qué falla el despliegue en el workflow de GitHub? Mira el log",
  "Crea una migración para añadir la columna de estado a la tabla de pedidos",
  "Optimiza esta consulta SQL, tarda demasiado con muchos registros",
  "Ayúdame a diseñar la arquitectura de un agente con herramientas y subagentes",
  "Corrige el error de tipos en el fichero de configuración",
  "Resume los cambios de la rama y prepara la descripción de la pull request",
  "Genera un script para exportar los datos a CSV y validarlos",
  "Mejora el prompt del sistema para que el modelo responda más breve",
  "Haz que el diseño sea responsive en móvil y revisa el contraste",
  "Qué dependencias puedo eliminar sin romper la compilación?",
  "Crea una skill para automatizar la revisión de código",
];
const EXTRA = ["", " Sé breve.", " Explica los pasos antes de aplicarlos.", " No toques nada más.", " Si algo no está claro, pregunta."];

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Prompts ficticios repartidos por los días dados (determinista: mismo rango, mismos datos). */
export function fakePrompts(days) {
  const out = [];
  for (const day of days) {
    const r = rng(Number(day.replace(/-/g, "")));
    const n = Math.floor(r() * 9) + 2;
    for (let i = 0; i < n; i++) {
      const text = SAMPLES[Math.floor(r() * SAMPLES.length)] + EXTRA[Math.floor(r() * EXTRA.length)];
      const hh = String(8 + Math.floor(r() * 12)).padStart(2, "0"), mm = String(Math.floor(r() * 60)).padStart(2, "0");
      out.push({ ts: `${day}T${hh}:${mm}:00Z`, text, length: text.length, user: "demo", session: `demo-${day}` });
    }
  }
  return out;
}
