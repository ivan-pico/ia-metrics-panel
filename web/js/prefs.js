// Preferencias del panel (localStorage) y forma de mostrar a los usuarios.
const KEY = "iam.prefs";
const DEFAULTS = { userDisplay: "pseudo" }; // "pseudo" | "email"

let prefs = { ...DEFAULTS };
try { prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* valores por defecto */ }

const listeners = new Set();

export function getPref(k) { return prefs[k]; }

export function setPref(k, v) {
  if (prefs[k] === v) return;
  prefs[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* sin almacenamiento */ }
  for (const fn of listeners) fn(k, v);
}

/** Suscripción a cambios; devuelve la función para darse de baja. */
export function onPrefChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Nombre visible de un usuario según la preferencia: seudónimo o identificador real (email). */
export function displayUser(pseudo, data) {
  if (!pseudo) return "—";
  if (prefs.userDisplay === "email") return data?.users?.[pseudo] || pseudo;
  return pseudo;
}
