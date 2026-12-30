// Guardador de contadores (29/12/2026). Lo corre ejecutar.sh cada minuto.
// Las apps instaladas suman en un contador de afuera (abacus) que acepta 30 consultas cada 10 segundos. Antes el tablero le hacía
// cientos por vuelta: se pasaba del límite y lo que no contestaba quedaba en 0. Ahora este programa las hace de a poco, guarda todo en
// contadores.json, y el tablero lee solo ese archivo. Un día que ya cerró se guarda y no se pregunta nunca más.
//   contadores-pedidos.json  { clave: ms de la última vez que el tablero la necesitó }   (lo escribe recolectar.mjs)
//   contadores.json          { clave: { v: valor, t: ms en que se leyó } }               (lo escribe este programa)
import fs from 'fs';
import { toca } from './contadores-comun.mjs';
const DIR = new URL('.', import.meta.url).pathname, NS = process.env.CONTADOR_URL || 'https://abacus.jasoncameron.dev/get/vikingzone-clics/';
const leer = (f, def) => { try { return JSON.parse(fs.readFileSync(DIR + f, 'utf8')); } catch (e) { return def; } };
const PAUSA = +(process.env.CONTADOR_PAUSA || 450), TOPE = 45e3, t0 = Date.now(); // 1 consulta cada 450 ms = 22 cada 10 s, abajo del límite
const G = leer('contadores.json', {}), P = leer('contadores-pedidos.json', {});
const cola = Object.keys(P).filter(k => t0 - P[k] < 2 * 864e5).map(k => [k, toca(k, G[k], t0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).map(x => x[0]);
let ok = 0, mal = 0, frenos = 0, fin = '';
const guardar = () => { fs.writeFileSync(DIR + 'contadores.json.nuevo', JSON.stringify(G)); fs.renameSync(DIR + 'contadores.json.nuevo', DIR + 'contadores.json'); };
for (const k of cola) {
  if (Date.now() - t0 > TOPE) break;
  const t = Date.now();
  try {
    const r = await fetch(NS + k, { signal: AbortSignal.timeout(8000) });
    if (r.ok) { const v = (await r.json()).value; if (Number.isFinite(v)) { G[k] = { v, t }; ok++; } else mal++; }
    else if (r.status === 404) { G[k] = { v: 0, t }; ok++; }   // nunca se sumó: es un cero de verdad
    else if (r.status === 429) { // nos frenó: el servicio dice a qué hora se puede seguir (ratelimit-reset, en segundos)
      const falta = (+r.headers.get('ratelimit-reset') || 0) * 1000 - Date.now() + 700;
      if (falta < 0 || falta > 20e3 || Date.now() + falta - t0 > TOPE || ++frenos > 6) { fin = 'límite'; break; }
      await new Promise(r => setTimeout(r, falta)); continue; // la que rebotó queda para el próximo minuto
    }
    else mal++;
  } catch (e) { mal++; }
  if (mal >= 4) { fin = 'no contesta'; break; }
  await new Promise(r => setTimeout(r, Math.max(0, PAUSA - (Date.now() - t))));
}
if (ok) guardar();
if (cola.length) console.log(`Contadores: ${ok} leídos, ${mal} sin respuesta, quedan ${cola.length - ok}${fin ? ' (' + fin + ')' : ''}`);
