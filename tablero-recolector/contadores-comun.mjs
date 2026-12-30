// Cada cuánto hay que volver a leer un contador. Lo usan contadores.mjs (que los lee) y nadie más escribe contadores.json.
const MIN = 60e3, HORA = 60 * MIN;
// Fin del día de una clave con fecha (…-AAAAMMDD), más 24 h de margen: hay celus en otros husos horarios.
export const cierre = k => { const m = k.match(/-(\d{4})(\d{2})(\d{2})$/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) + 27 * HORA + 24 * HORA : null; };
// Devuelve la prioridad (0 = no hace falta leerla ahora).
export function toca(k, g, ahora = Date.now()) {
  const c = cierre(k), edad = g ? ahora - g.t : Infinity;
  if (c != null) {
    if (g && g.t >= c) return 0;                                   // día cerrado: ya no cambia
    const deHoy = ahora < c - 24 * HORA, uso = k.includes('-uso-');
    if (deHoy) return edad >= (uso ? 30 : 9) * MIN ? (uso ? 50 : 100) : 0;
    if (!g) return 80;                                             // un día que falta
    if (ahora < c) return edad >= 3 * HORA ? 60 : 0;
    return 40;                                                     // última lectura, la definitiva
  }
  if (!g) return 30;
  return edad >= 3 * HORA ? 20 : 0;                                // totales (canales, clics, juego)
}
