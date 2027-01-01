// Junta los números de todas las apps, canales y portales, los cifra con la clave del tablero
// y los deja en tablero/datos.json. Lo corre GitHub cada 30 minutos (.github/workflows/tablero.yml).
// Cada fuente es independiente: si le falta su permiso o falla, el tablero lo muestra y sigue con las demás.
import fs from 'node:fs';
import { webcrypto as crypto, createHash } from 'node:crypto';
import gplay from 'google-play-scraper';

const DIR = new URL('.', import.meta.url).pathname;
// En el servidor (vikingzone.app) la página del tablero está en otra carpeta: TABLERO_DIR la indica.
const TDIR = (process.env.TABLERO_DIR || DIR + '../tablero').replace(/\/$/, '') + '/';
const SALIDA = TDIR + 'datos.json';
const F = JSON.parse(fs.readFileSync(DIR + 'fuentes.json', 'utf8').replace(/^\uFEFF/, '')); // sin la marca BOM: la copia de la PC la lleva para PowerShell
const E = process.env;
const fmt = n => n == null || isNaN(n) ? '—' : Number(n).toLocaleString('es-AR');
const usd = n => n == null ? '—' : 'US$ ' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hoyISO = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // hora de Argentina

// ---------- Cifrado (mismo esquema que lee tablero/index.html) ----------
const SAL = new TextEncoder().encode('vikingzone-tablero-v1');
async function clave(pass) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: SAL, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const b64 = u => Buffer.from(u).toString('base64'), deb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
async function cifrar(k, obj) { const iv = crypto.getRandomValues(new Uint8Array(12)); const d = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(obj))); return { v: 1, iv: b64(iv), d: b64(new Uint8Array(d)) }; }
async function descifrar(k, c) { const d = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deb64(c.iv) }, k, deb64(c.d)); return JSON.parse(new TextDecoder().decode(d)); }

// ---------- Google: token a partir de un refresh token ----------
async function tokenGoogle(id, secreto, refresh) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secreto, refresh_token: refresh, grant_type: 'refresh_token' }) });
  const j = await r.json(); if (!j.access_token) throw new Error('Google no dio permiso: ' + JSON.stringify(j).slice(0, 160) + ` [secreto ${/^GOCSPX-[\w-]+$/.test(secreto || '') ? 'con forma correcta' : 'MAL FORMADO'} (${(secreto || '').length} letras), permiso ${/^1\/\/[\w-]+$/.test(refresh || '') ? 'con forma correcta' : 'MAL FORMADO'} (${(refresh || '').length} letras)]`); return j.access_token;
}

// ---------- Fuentes ----------
// 💡 Sugerencias que mandan desde las apps (Formulario "Sugerencias de las apps" → su planilla).
const PLANILLA_SUG = '1ElzizW4FdtKyqQKsm9eJA540b9wtlzik1B1Xxp-fkoU';
async function sugerencias() {
  if (!E.ADMOB_REFRESH_TOKEN) return pendiente('sugerencias', 'Sugerencias de las apps', '💡', 'Falta conectar la cuenta de Google.');
  const tok = TOKG || await tokenGoogle(E.GOOGLE_CLIENT_ID || F.admob.clientId, E.GOOGLE_CLIENT_SECRET, E.ADMOB_REFRESH_TOKEN);
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${PLANILLA_SUG}/values/A1:Z1000`, { headers: { Authorization: 'Bearer ' + tok } });
  const j = await r.json();
  if (!r.ok) {
    let alcance = ''; try { alcance = (await (await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + tok)).json()).scope || ''; } catch (e) {}
    const falta = /insufficient|scope|PERMISSION_DENIED/i.test(JSON.stringify(j));
    return { id: 'sugerencias', titulo: 'Sugerencias de las apps', icono: '💡', items: [{ nombre: falta ? 'Falta permiso para leer la planilla' : 'No pude leer la planilla', valor: 'Pendiente', estado: 'espera', detalle: (j.error?.message || r.status) + (alcance ? ' · permisos actuales: ' + alcance.split(' ').map(x => x.split('/').pop()).join(', ') : ''), link: 'https://docs.google.com/spreadsheets/d/' + PLANILLA_SUG }] };
  }
  const [cab = [], ...filas] = j.values || [];
  const col = re => cab.findIndex(c => re.test(c));
  const iF = col(/marca|fecha|time/i), iM = col(/mensaje|sugerencia|idea/i), iT = col(/tipo/i), iA = col(/^app/i), iV = col(/versi/i), iC = col(/contacto/i);
  const v = (f, i) => i >= 0 ? (f[i] || '').trim() : '';
  // "Ya lo hice" del tablero (tablero/hecho.php): las sugerencias marcadas quedan en sugerencias-hechas.json y no se muestran más.
  let hechas = []; try { hechas = JSON.parse(fs.readFileSync(DIR + 'sugerencias-hechas.json', 'utf8')); } catch (e) { }
  const idSug = f => createHash('sha1').update(v(f, iF) + '|' + v(f, iM)).digest('hex').slice(0, 12);
  // Vacías, un número suelto o la misma letra repetida (bots o toques sin querer) no se muestran ni cuentan: hacen falta 3 letras o números distintos (24/12/2026)
  for (let i = filas.length - 1; i >= 0; i--) if (new Set(v(filas[i], iM).toLowerCase().match(/[\p{L}\p{N}]/gu) || []).size < 3) filas.splice(i, 1);
  const pend = filas.filter(f => !hechas.includes(idSug(f)));
  const items = pend.slice().reverse().slice(0, 8).map(f => ({ hecho: idSug(f),
    nombre: (/error|falla|bug/i.test(v(f, iT)) ? '🐞 ' : '💡 ') + [v(f, iA) || 'App', v(f, iT)].filter(Boolean).join(' · '), valor: v(f, iF).split(' ')[0] || '—',
    detalle: v(f, iM) + (v(f, iV) ? ` · v${v(f, iV)}` : '') + (v(f, iC) ? ` · contacto: ${v(f, iC)}` : '') }));
  const antes = previo?.secciones?.find(x => x.id === 'sugerencias')?.total;
  const nuevas = antes != null ? Math.max(0, filas.length - antes) : 0;
  if (!items.length) items.push(filas.length ? { nombre: 'Nada pendiente', valor: '✓', detalle: `Las ${filas.length} sugerencias que llegaron ya están marcadas como hechas`, estado: 'bien' } : { nombre: 'Todavía no llegó ninguna', valor: '0', detalle: 'Se mandan desde Ajustes → Sugerencias de cada app', estado: 'espera' });
  return { id: 'sugerencias', titulo: 'Sugerencias de las apps', icono: '💡', items, total: filas.length, nuevas, link: 'https://docs.google.com/spreadsheets/d/' + PLANILLA_SUG };
}

// Instalaciones exactas por app, de los informes que Play Console deja en su Cloud Storage (llegan con 1 o 2 días de atraso).
async function instalaciones(tok, pkg) {
  const B = F.playConsole.bucket, hoy = new Date(Date.now() - 3 * 3600e3), filas = [];
  for (const m of [new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 1, 1)), hoy]) {
    const ym = m.getUTCFullYear() + String(m.getUTCMonth() + 1).padStart(2, '0');
    const obj = encodeURIComponent(`stats/installs/installs_${pkg}_${ym}_overview.csv`);
    const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${B}/o/${obj}?alt=media`, { headers: { Authorization: 'Bearer ' + tok } });
    if (r.status === 404) continue; if (!r.ok) throw new Error('Play Console ' + r.status + ': ' + (await r.text()).slice(0, 120));
    const buf = Buffer.from(await r.arrayBuffer()), txt = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
    const lin = txt.replace(/^\ufeff/, '').trim().split(/\r?\n/), cab = lin[0].split(',').map(x => x.trim());
    for (const l of lin.slice(1)) { const c = l.split(','); filas.push(Object.fromEntries(cab.map((k, i) => [k, c[i]]))); }
  }
  if (!filas.length) return null;
  filas.sort((a, b) => a.Date < b.Date ? -1 : 1);
  const u = filas[filas.length - 1], ult7 = filas.slice(-7), n = k => +(u[k] || 0);
  // 13/12/2026: Google dejó la columna 'Total User Installs' siempre en 0; se suman las altas diarias de los informes que hay (2 meses) y se usa el número público de Play si es mayor.
  const sum = filas.length ? filas.map(f => ({ fecha: f.Date, n: +(f['Daily User Installs'] || 0) })) : [];
  return { fecha: u.Date, dias: sum, total: n('Total User Installs') || filas.reduce((t, f) => t + +(f['Daily User Installs'] || 0), 0), activos: n('Active Device Installs'), semana: ult7.reduce((t, f) => t + +(f['Daily User Installs'] || 0), 0), bajasSemana: ult7.reduce((t, f) => t + +(f['Daily User Uninstalls'] || 0), 0) };
}

let TOKG = null; // token de Google para leer los informes de Play
const APPS = {}; // Todo lo de cada app junto: descargas, instalaciones, puntaje y plata.
// Un solo nombre por app: AdMob usa el nombre largo de la ficha ("Carrera en Miniatura: Autos") y Play el corto.
const sinTildes = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const canon = n => { const x = sinTildes(n); const L = F.play || []; const a = L.find(p => sinTildes(p.nombre) === x) || L.find(p => { const y = sinTildes(p.nombre); return x.startsWith(y + ':') || x.startsWith(y + ' '); }); return a ? a.nombre : n; };  // el nombre exacto gana (20/12: ¡Bocón! +18 pisaba a ¡Bocón!)
const app = n => { n = canon(n); return (APPS[n] ||= { nombre: n }); };
async function play() {
  const items = [];
  let tok = null, errIns = null; if (E.ADMOB_REFRESH_TOKEN) { try { tok = await tokenGoogle(E.GOOGLE_CLIENT_ID || F.admob.clientId, E.GOOGLE_CLIENT_SECRET, E.ADMOB_REFRESH_TOKEN); } catch (e) { } }
  for (const a of F.play) {
    try {
      const d = await gplay.app({ appId: a.id, lang: 'es', country: 'ar' });
      let ins = null; if (tok) { try { ins = await instalaciones(tok, a.id); } catch (e) { errIns = e.message; } }
      Object.assign(app(a.nombre), { play: d.url, descargasRango: d.installs, descargasMin: d.minInstalls, puntaje: d.score, votos: d.ratings, version: d.version, ...(ins ? { instalaciones: Math.max(ins.total, d.minInstalls || 0), activas: ins.activos, nuevas7: ins.semana, bajas7: ins.bajasSemana, datoDel: ins.fecha, altasDia: ins.dias, escalon: (d.minInstalls || 0) > ins.total } : {}) });
      if (ins) items.push({ nombre: a.nombre, valor: fmt(Math.max(ins.total, d.minInstalls || 0)) + ((d.minInstalls || 0) > ins.total ? '+' : ''), unidad: 'instalaciones', detalle: `${fmt(ins.activos)} la tienen instalada hoy · +${fmt(ins.semana)} nuevas y −${fmt(ins.bajasSemana)} bajas en 7 días · ★ ${d.score ? d.score.toFixed(1) : '—'} (${fmt(d.ratings)} votos) · dato del ${ins.fecha}`, link: d.url, num: Math.max(ins.total, d.minInstalls || 0) });
      else items.push({ nombre: a.nombre, valor: d.installs || fmt(d.minInstalls), unidad: 'descargas', detalle: `★ ${d.score ? d.score.toFixed(1) : '—'} (${fmt(d.ratings)} votos) · versión ${d.version || '—'} · actualizada ${d.updated ? new Date(d.updated).toLocaleDateString('es-AR') : '—'}`, link: d.url, num: d.minInstalls });
    } catch (e) { app(a.nombre).noFigura = true; items.push({ nombre: a.nombre, valor: 'No figura', detalle: 'Google Play no la muestra (en revisión o sin publicar)', estado: 'alerta' }); }
    if (a.web || F.web?.[a.nombre]) { a.web = a.web || F.web[a.nombre]; app(a.nombre).web = a.web; const ult = items[items.length - 1]; if (ult && ult.nombre === a.nombre) ult.web = a.web; } // 🌐 versión web, si tiene
  }
  TOKG = tok;
for (const [n, L] of Object.entries(F.enlacesApps || {})) app(n).enlaces = L; // 🔗 para acordarse: fuentes.json > enlacesApps {app: [{n, url}]} (29/12/2026)
for (const [n, u] of Object.entries(F.web || {})) app(n).web = u; // 🌐 versiones web (fuentes.json > web)
  const fechas = Object.values(APPS).map(a => a.datoDel).filter(Boolean).sort();
  if (errIns) items.push({ nombre: 'Instalaciones exactas', valor: 'Sin permiso', detalle: errIns, estado: 'espera' });
  return { id: 'play', titulo: 'Google Play', icono: '📱', items, cuando: fechas.length ? { hasta: fechas[fechas.length - 1], nota: 'Play informa las instalaciones con 1 o 2 días de atraso' } : { hasta: 'instante' } };
}

let SALUD_ADMOB = null; // estado de aprobación de cada app en AdMob
let PLATA = null; // Resumen de plata para los números grandes y los gráficos del tablero.
let CULTS = null; // Plata de Cults3D (en su moneda) para el resumen de ingresos.
async function admob() {
  if (!E.ADMOB_REFRESH_TOKEN) return pendiente('admob', 'Ganancias de AdMob', '💰', 'Falta conectar AdMob (paso de permisos).');
  const tok = await tokenGoogle(E.GOOGLE_CLIENT_ID || F.admob.clientId, E.GOOGLE_CLIENT_SECRET, E.ADMOB_REFRESH_TOKEN);
  const hoy = new Date(Date.now() - 3 * 3600e3), d = x => ({ year: x.getUTCFullYear(), month: x.getUTCMonth() + 1, day: x.getUTCDate() });
  const ini = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1)), hace13 = new Date(hoy - 13 * 864e5);
  const iniAnt = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 1, 1)), finAnt = new Date(ini - 864e5);
  const pedir = async (desde, hasta, dims) => {
    const r = await fetch(`https://admob.googleapis.com/v1/accounts/${F.admob.cuenta}/networkReport:generate`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportSpec: { dateRange: { startDate: d(desde), endDate: d(hasta) }, dimensions: dims, metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'AD_REQUESTS'], localizationSettings: { currencyCode: 'USD' } } }) });
    const j = await r.json(); if (!Array.isArray(j)) throw new Error(JSON.stringify(j).slice(0, 200));
    return j.filter(x => x.row).map(x => ({ dims: Object.fromEntries(Object.entries(x.row.dimensionValues || {}).map(([k, v]) => [k, v.displayLabel || v.value])), gan: +(x.row.metricValues.ESTIMATED_EARNINGS?.microsValue || 0) / 1e6, imp: +(x.row.metricValues.IMPRESSIONS?.integerValue || 0) }));
  };
  const hace6 = new Date(hoy - 6 * 864e5), porAppSem = await pedir(hace6, hoy, ['APP']), porFormatoHoy = await pedir(hoy, hoy, ['FORMAT']), porFormatoSem = await pedir(hace6, hoy, ['FORMAT']);
  try {
    const r = await (await fetch(`https://admob.googleapis.com/v1beta/accounts/${F.admob.cuenta}/apps?pageSize=100`, { headers: { Authorization: 'Bearer ' + tok } })).json();
    SALUD_ADMOB = (r.apps || []).map(x => { const pkg = x.linkedAppInfo?.appStoreId || '', p = (F.play || []).find(a => a.id === pkg); return { nombre: p ? p.nombre : canon(x.linkedAppInfo?.displayName || x.manualAppInfo?.displayName || x.appId), estado: x.appApprovalState || 'DESCONOCIDO', play: pkg }; });
  } catch (e) { SALUD_ADMOB = null; }
  const porAppHoy = await pedir(hoy, hoy, ['APP']), porDia = await pedir(hace13, hoy, ['DATE']), porApp = await pedir(ini, hoy, ['APP']), porFormato = await pedir(ini, hoy, ['FORMAT']), antes = await pedir(iniAnt, finAnt, []);
  const iso = x => x.slice(0, 4) + '-' + x.slice(4, 6) + '-' + x.slice(6, 8);
  const serie = []; for (let k = 13; k >= 0; k--) { const f = new Date(hoy - k * 864e5).toISOString().slice(0, 10); const r = porDia.find(x => iso(x.dims.DATE) === f); serie.push({ fecha: f, gan: r ? r.gan : 0, imp: r ? r.imp : 0 }); }
  const hoyD = serie[13], ayerD = serie[12];
  const mes = porApp.reduce((s, x) => s + x.gan, 0), dia = hoy.getUTCDate(), diasMes = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + 1, 0)).getUTCDate();
  const proy = dia > 1 ? (mes - hoyD.gan) / (dia - 1) * diasMes : mes; // días completos, sin contar hoy que va por la mitad
  // Saldo a cobrar aproximado: el saldo que viste en AdMob en una fecha + lo ganado desde entonces.
  let saldo = null; const sb = F.admob.saldoBase;
  if (sb && sb.fecha) { const desde = new Date(sb.fecha + 'T12:00:00Z'); const extra = desde <= hoy ? (await pedir(new Date(+desde + 864e5), hoy, [])).reduce((s, x) => s + x.gan, 0) : 0; saldo = sb.monto + extra; }
  const NOMBRES = { BANNER: 'Banner', INTERSTITIAL: 'Pantalla completa', REWARDED: 'Video con premio', REWARDED_INTERSTITIAL: 'Pantalla completa con premio', NATIVE: 'Nativo', APP_OPEN: 'Al abrir la app' };
  const ecpm = x => x.imp ? x.gan / x.imp * 1000 : 0;
  PLATA = { hoy: hoyD.gan, ayer: ayerD.gan, impHoy: hoyD.imp, mes, proy, mesAnterior: antes.reduce((s, x) => s + x.gan, 0), saldo, umbral: F.admob.umbralUSD, serie,
    porApp: porApp.sort((a, b) => b.gan - a.gan).map(x => ({ nombre: x.dims.APP, gan: x.gan, imp: x.imp, ecpm: ecpm(x) })),
    porFormato: porFormato.sort((a, b) => b.gan - a.gan).map(x => ({ nombre: NOMBRES[String(x.dims.FORMAT).toUpperCase()] || x.dims.FORMAT, gan: x.gan, imp: x.imp, ecpm: ecpm(x) })) };
  const fmtF = arr => arr.sort((a, b) => b.gan - a.gan).map(x => ({ nombre: NOMBRES[String(x.dims.FORMAT).toUpperCase()] || x.dims.FORMAT, gan: x.gan, imp: x.imp, ecpm: ecpm(x) }));
  PLATA.porFormatoRango = { hoy: fmtF(porFormatoHoy), sem: fmtF(porFormatoSem), mes: PLATA.porFormato };
  PLATA.semana = porAppSem.reduce((s, x) => s + x.gan, 0); PLATA.impSemana = porAppSem.reduce((s, x) => s + x.imp, 0);
  for (const x of porApp) Object.assign(app(x.dims.APP), { ganMes: x.gan, impMes: x.imp, ecpm: ecpm(x) });
  for (const x of porAppHoy) Object.assign(app(x.dims.APP), { ganHoy: x.gan, impHoy: x.imp });
  for (const x of porAppSem) Object.assign(app(x.dims.APP), { ganSem: x.gan, impSem: x.imp });
  const items = [{ nombre: 'Hoy', valor: usd(hoyD.gan), num: hoyD.gan }, { nombre: 'Este mes', valor: usd(mes), num: mes }];
  return { id: 'admob', titulo: 'Ganancias de AdMob', icono: '💰', items, oculta: true, cuando: { hasta: 'instante', nota: 'el día de hoy todavía no cerró' } };
}

// ---------- 🌐 Publicidad en la web (21/12/2026): Playgama Ad (juegos web) y AdSense (fichas, portada y apps web) ----------
// Datos fijos en fuentes.json > publicidadWeb. El permiso de cada uno lo da Emanuel desde el tablero (💰 Ganancias → Conectar):
// conectar.php lo guarda en permiso-<id>.json, en esta carpeta privada.
const PUBWEB = {}; // { playgamaad: {...}, adsense: {...} }
const permisoDe = id => { try { return JSON.parse(fs.readFileSync(DIR + 'permiso-' + id + '.json', 'utf8')); } catch (e) { return null; } };
const diaArg = k => new Date(Date.now() - 3 * 3600e3 - k * 864e5).toISOString().slice(0, 10);
const COLOR_RED = { playgamaad: '#3ecf7a', adsense: '#6ea8ff' };
function baseRed(id) {
  const c = F.publicidadWeb?.[id] || {};
  return { id, nombre: c.nombre || id, corto: c.corto || c.nombre || id, icono: c.icono || '🌐', color: COLOR_RED[id], link: c.link, donde: c.donde || '', estado: c.estado || '', apps: c.apps || [], despues: c.despues || [], umbral: c.umbralUSD || null, desde: c.desde || null, boton: !!c.boton, falta: c.falta || '', conectado: false };
}
// dias: [{ fecha, gan, imp }] desde que arrancó la red → hoy, semana, mes, serie de 14 días y saldo para cobrar.
function armarRed(id, dias, extra = {}) {
  const hoy = diaArg(0), mesA = hoy.slice(0, 7), ant = new Date(Date.UTC(+hoy.slice(0, 4), +hoy.slice(5, 7) - 2, 1)).toISOString().slice(0, 7), sem0 = diaArg(6);
  const M = {}; for (const x of dias) { const m = (M[x.fecha] ||= { gan: 0, imp: 0 }); m.gan += x.gan; m.imp += x.imp; }
  const sum = (f, k) => Object.entries(M).filter(([d]) => f(d)).reduce((s, [, v]) => s + v[k], 0);
  const serie = []; for (let k = 13; k >= 0; k--) { const f = diaArg(k); serie.push({ fecha: f, gan: M[f]?.gan || 0, imp: M[f]?.imp || 0 }); }
  const sb = F.publicidadWeb?.[id]?.saldoBase; // igual que en AdMob: después de un cobro se anota acá el saldo y la fecha
  const r = { ...baseRed(id), conectado: true, serie, hoy: M[hoy]?.gan || 0, ayer: M[diaArg(1)]?.gan || 0, sem: sum(d => d >= sem0, 'gan'), mes: sum(d => d.startsWith(mesA), 'gan'), mesAnterior: sum(d => d.startsWith(ant), 'gan'),
    impHoy: M[hoy]?.imp || 0, impSem: sum(d => d >= sem0, 'imp'), impMes: sum(d => d.startsWith(mesA), 'imp'), saldo: sb ? sb.monto + sum(d => d > sb.fecha, 'gan') : sum(() => true, 'gan'), porApp: [], ...extra };
  PUBWEB[id] = r; return r;
}
const seccionRed = (id, r) => ({ id, titulo: 'Publicidad web: ' + r.nombre, icono: r.icono, oculta: true, items: r.conectado ? [{ nombre: 'Hoy', valor: usd(r.hoy), num: r.hoy }, { nombre: 'Este mes', valor: usd(r.mes), num: r.mes }] : [{ nombre: 'Sin conectar', valor: '—', detalle: 'Se conecta desde 💰 Ganancias', estado: 'espera' }], cuando: { hasta: 'instante', nota: 'el día de hoy todavía no cerró' } });
// Dirección de una página de vikingzone.app → la app a la que pertenece (/placago/..., /ficha/placago/...).
function appDePagina(u) {
  let x; try { x = new URL(/^https?:/.test(u) ? u : 'https://' + u); } catch (e) { return null; }
  const s = x.pathname.split('/').filter(Boolean), k = s[0] === 'ficha' ? s[1] : s[0]; if (!k) return null;
  for (const [n, w] of Object.entries(F.web || {})) { const y = new URL(w); if (y.host === x.host && y.pathname.split('/').filter(Boolean)[0] === k) return canon(n.replace(/ \(.*/, '')); }
  return FICHA_NOMBRE[k] || (F.viva?.apps || []).find(a => a.clave === k)?.nombre || null;
}
async function adsense() {
  const id = 'adsense', pm = permisoDe(id);
  if (!pm?.refresh) { PUBWEB[id] = baseRed(id); return seccionRed(id, PUBWEB[id]); }
  const tok = await tokenGoogle(E.GOOGLE_CLIENT_ID || F.admob.clientId, E.GOOGLE_CLIENT_SECRET, pm.refresh), c = F.publicidadWeb[id];
  const cta = 'https://adsense.googleapis.com/v2/accounts/' + c.cuenta, H = { headers: { Authorization: 'Bearer ' + tok } };
  const pedir = async (desde, dims, mets) => {
    const q = new URLSearchParams({ dateRange: 'CUSTOM', currencyCode: 'USD', reportingTimeZone: 'ACCOUNT_TIME_ZONE' }), h = diaArg(0);
    for (const [k, f] of [['startDate', desde], ['endDate', h]]) { q.set(k + '.year', +f.slice(0, 4)); q.set(k + '.month', +f.slice(5, 7)); q.set(k + '.day', +f.slice(8, 10)); }
    dims.forEach(x => q.append('dimensions', x)); mets.forEach(x => q.append('metrics', x));
    const r = await fetch(`${cta}/reports:generate?${q}`, H), j = await r.json(); if (!r.ok) throw new Error('AdSense: ' + (j.error?.message || r.status).toString().slice(0, 200));
    const hs = (j.headers || []).map(x => x.name); return (j.rows || []).map(x => Object.fromEntries(x.cells.map((y, i) => [hs[i], y.value ?? ''])));
  };
  const nuestro = d => /(^|\.)vikingzone\.app$/i.test(d || ''); // la cuenta también tiene YouTube: acá va solo la web
  const filas = (await pedir(c.desde, ['DATE', 'OWNED_SITE_DOMAIN_NAME'], ['ESTIMATED_EARNINGS', 'IMPRESSIONS'])).filter(x => nuestro(x.OWNED_SITE_DOMAIN_NAME));
  const extra = {};
  try {
    const s = await (await fetch(cta + '/sites', H)).json(), v = (s.sites || []).find(x => nuestro(x.domain));
    const EST = { READY: ['Aprobada: ya muestra anuncios', 'bien'], GETTING_READY: ['Google está revisando el sitio', 'espera'], REQUIRES_REVIEW: ['Falta pedir la revisión del sitio', 'alerta'], NEEDS_ATTENTION: ['Google pide corregir algo del sitio', 'alerta'] }[v?.state];
    if (EST) { extra.estado = EST[0]; extra.estadoTipo = EST[1]; }
  } catch (e) { }
  try { // de qué app salió: por la dirección de la página
    const A = {}, sumar = async (desde, k) => { for (const x of await pedir(desde, ['PAGE_URL'], ['ESTIMATED_EARNINGS'])) { const n = appDePagina(x.PAGE_URL); if (n) (A[n] ||= { nombre: n, hoy: 0, sem: 0, mes: 0 })[k] += +x.ESTIMATED_EARNINGS || 0; } };
    await sumar(diaArg(0), 'hoy'); await sumar(diaArg(6), 'sem'); await sumar(diaArg(0).slice(0, 8) + '01', 'mes'); extra.porApp = Object.values(A);
  } catch (e) { console.log('AdSense por app: ' + e.message); }
  return seccionRed(id, armarRed(id, filas.map(x => ({ fecha: x.DATE, gan: +x.ESTIMATED_EARNINGS || 0, imp: +x.IMPRESSIONS || 0 })), extra));
}
// Playgama Ad: lo trae el servidor cada 6 horas, sin la PC (~/vz-programados/traer-directo.php, 29/12/2026) y deja playgamaad-pc.json en esta carpeta privada.
async function playgamaAd() {
  const id = 'playgamaad'; let j = null; try { j = JSON.parse(fs.readFileSync(DIR + 'playgamaad-pc.json', 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!j) { PUBWEB[id] = baseRed(id); return seccionRed(id, PUBWEB[id]); }
  const dd = f => f ? f.slice(8, 10) + '/' + f.slice(5, 7) : '—', extra = { nota: `Datos hasta el ${dd(j.hasta)}: Playgama los publica con 1 o 2 días de atraso` };
  const vieja = (Date.now() - new Date(j.cuando)) / 864e5; if (vieja > 3) { extra.estado = `Sin datos nuevos hace ${Math.floor(vieja)} días`; extra.estadoTipo = 'alerta'; }
  const r = armarRed(id, Object.entries(j.dias || {}).map(([fecha, v]) => ({ fecha, gan: v.gan, imp: v.imp })), extra);
  if (!extra.estado && !r.saldo) r.estadoTipo = 'espera';
  const s = seccionRed(id, r); s.cuando = { hasta: j.hasta || 'instante', nota: 'Playgama informa con 1 o 2 días de atraso' }; return s;
}

async function youtube() {
  if (!E.YOUTUBE_KEY) return pendiente('youtube', 'YouTube', '▶️', 'Falta la llave de YouTube (paso de permisos).');
  const canales = [];
  for (const ch of F.youtube) {
    const q = ch.id ? `id=${ch.id}` : `forHandle=${encodeURIComponent(ch.handle)}`;
    const j = await (await fetch(`https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet&${q}&key=${E.YOUTUBE_KEY}`)).json();
    if (!j.items) throw new Error(JSON.stringify(j.error || j).slice(0, 200));
    canales.push(...j.items);
  }
  const items = [];
  for (const c of canales) {
    const s = c.statistics;
    items.push({ nombre: c.snippet.title, valor: fmt(s.subscriberCount), unidad: 'suscriptores', detalle: `${fmt(s.viewCount)} vistas en total · ${fmt(s.videoCount)} videos`, num: +s.viewCount, link: 'https://www.youtube.com/channel/' + c.id });
    // Últimos videos con sus vistas.
    const up = 'UU' + c.id.slice(2);
    const pl = await (await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=5&playlistId=${up}&key=${E.YOUTUBE_KEY}`)).json();
    const vids = (pl.items || []).map(x => x.contentDetails.videoId).join(',');
    if (vids) {
      const v = await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics,snippet&id=${vids}&key=${E.YOUTUBE_KEY}`)).json();
      for (const x of v.items || []) items.push({ nombre: '· ' + x.snippet.title, valor: fmt(x.statistics.viewCount), unidad: 'vistas', detalle: `${fmt(x.statistics.likeCount)} me gusta · ${new Date(x.snippet.publishedAt).toLocaleDateString('es-AR')}`, sub: true, link: 'https://youtu.be/' + x.id });
    }
  }
  return { id: 'youtube', titulo: 'YouTube', icono: '▶️', items };
}

async function portales() {
  // Estado de cada portal. Y8 se lee de su página; CrazyGames y Playgama no tienen API pública:
  // su estado lo carga Claude en fuentes.json (con la fecha en que lo miró).
  const items = [], dd = f => f ? ' · visto el ' + f.slice(8, 10) + '/' + f.slice(5, 7) : '';
  const tipo = e => /rechaz|bloque|error/i.test(e) ? 'alerta' : /publicad|en vivo|live|aprobad/i.test(e) ? 'bien' : 'espera';
  for (const g of F.playgama || []) items.push({ nombre: 'Playgama · ' + g.nombre, valor: g.estado, estado: tipo(g.estado), detalle: (g.detalle || '') + dd(g.visto), link: g.link, portal: 'Playgama' });
  for (const g of F.crazygames || []) items.push({ nombre: 'CrazyGames · ' + g.nombre, valor: g.estado, estado: tipo(g.estado), detalle: (g.detalle || '') + dd(g.visto), link: g.link, portal: 'CrazyGames' });
  for (const g of F.y8 || []) {
    let ok = false, html = '';
    try { const r = await fetch(g.url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); ok = r.ok; html = ok ? await r.text() : ''; } catch (e) { }
    const jugadas = (html.match(/([\d.,]+)\s*(plays|partidas|jugadas)/i) || [])[1];
    items.push(ok ? { nombre: 'Y8 · ' + g.nombre, valor: jugadas ? jugadas + ' partidas' : 'Publicado', estado: 'bien', link: g.url, portal: 'Y8' }
      : { nombre: 'Y8 · ' + g.nombre, valor: g.estado || 'En revisión', estado: 'espera', detalle: (g.detalle || 'Todavía no está publicada') + dd(g.visto), portal: 'Y8' });
  }
  return { id: 'portales', titulo: 'Portales web', icono: '🌐', items, oculta: true }; // se muestra arriba, en fila
}

async function cults() {
  if (!E.CULTS_KEY || !F.cults3d.usuario) return pendiente('cults', 'Cults3D', '🧩', 'Falta tu usuario y la llave de la API de Cults3D (paso de permisos).');
  // Cults3D bloquea ("Access Denied"/429) si se le pregunta muy seguido: sin reintentos, y se le pregunta cada 2 h (ver CULTS_CADA abajo).
  const pedir = query => pedirUna(query);
  const pedirUna = async query => {
    const r = await fetch('https://cults3d.com/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 VikingZone-Tablero', Authorization: 'Basic ' + Buffer.from(F.cults3d.usuario + ':' + E.CULTS_KEY).toString('base64') }, body: JSON.stringify({ query }) });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch (e) { // Contestó una página web: digo qué fue (código y título), sin datos privados
      const titulo = (t.match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
      const porque = r.status === 401 ? 'la llave o el usuario no son válidos' : r.status === 403 ? (/just a moment|attention required|cloudflare|access denied/i.test(t) ? 'Cults3D bloqueó un rato la conexión (se le vuelve a preguntar en 3 horas; mientras, se muestra el dato anterior)' : 'Cults3D no dejó pasar (si sigue varias horas, revisar la llave)') : r.status >= 500 ? 'Cults3D está caído' : 'respuesta inesperada';
      throw new Error(`respondió ${r.status} con una página web ("${titulo.trim().slice(0, 60)}"): ${porque}`);
    }
    if (j.errors) throw new Error(j.errors.map(e => e.message).join('; ').slice(0, 200));
    return j.data.myself;
  };
  // Cults3D lo trae el servidor cada 2 h (~/vz-programados/traer-directo.php, 29/12/2026). En nov 2026 lo bloqueaba: si vuelve a pasar, la PC de Emanuel manda
  // lo crudo a tablero/cults-pc.php (firmado con la misma llave de Cults), que lo deja en cults-pc.json. Si está fresco, se usa eso.
  let pc = null; try { const st = fs.statSync(DIR + 'cults-pc.json'); if (Date.now() - st.mtimeMs < 8 * 3600e3) pc = JSON.parse(fs.readFileSync(DIR + 'cults-pc.json', 'utf8')); } catch (e) { }
  if (pc && pc.yo && pc.modelos && pc.ventas) return armarCults(pc.yo, pc.modelos, pc.ventas, pc.origen === 'servidor' ? null : pc.cuando);
  const yo = await pedir(`{ myself { user { nick creationsCount followersCount url } activityNotificationsBatch(limit: 60) { results { activity { verb createdAt actor { nick url } target { ... on Creation { name(locale: ES) url } } } } } } }`);
  // Modelos (descargas, vistas, me gusta) y ventas, de a 100.
  const modelos = [], ventas = [];
  for (let off = 0; off < 3000; off += 100) {
    const b = await pedir(`{ myself { creationsBatch(limit: 100, offset: ${off}) { results { downloadsCount viewsCount likesCount } } } }`);
    const r = b.creationsBatch.results; modelos.push(...r); if (r.length < 100) break;
  }
  for (let off = 0; off < 5000; off += 100) {
    const b = await pedir(`{ myself { salesBatch(limit: 100, offset: ${off}) { results { createdAt payedOutAt income { cents currency } buyer { nick url } orderCountry { code } creation { name(locale: ES) url } } } } }`);
    const r = b.salesBatch.results; ventas.push(...r); if (r.length < 100) break;
  }
  return armarCults(yo, modelos, ventas);
}
function armarCults(yo, modelos, ventas, desdePC) {
  const u = yo.user, mon = ventas[0]?.income.currency || 'EUR';
  const plata = n => (n / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + mon;
  const sum = (arr, k) => arr.reduce((t, x) => t + (x[k] || 0), 0);
  // Plata: Cults3D retiene cada venta un mes antes de liberarla.
  const hace1mes = new Date(); hace1mes.setMonth(hace1mes.getMonth() - 1);
  const sinPagar = ventas.filter(v => !v.payedOutAt), pagadas = ventas.filter(v => v.payedOutAt);
  const disponibles = sinPagar.filter(v => new Date(v.createdAt) <= hace1mes), retenidas = sinPagar.filter(v => new Date(v.createdAt) > hace1mes);
  const cents = arr => arr.reduce((t, v) => t + v.income.cents, 0);
  const ultPago = pagadas.map(v => v.payedOutAt).sort().pop();
  const iniMes = hoyISO().slice(0, 8) + '01';
  CULTS = { mon, mes: cents(ventas.filter(v => new Date(new Date(v.createdAt) - 3 * 3600e3).toISOString().slice(0, 10) >= iniMes)) / 100, disponible: cents(disponibles) / 100, retenido: cents(retenidas) / 100, cobrado: cents(pagadas) / 100 };
  const proxLibera = retenidas.map(v => v.createdAt).sort()[0];
  const fecha = iso => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  // Descargas recientes: gratis (de las notificaciones) y compras (de las ventas, con país).
  const IDIOMA = { AR: 'es', ES: 'es', MX: 'es', CL: 'es', CO: 'es', PE: 'es', UY: 'es', VE: 'es', EC: 'es', BO: 'es', PY: 'es', CR: 'es', BR: 'pt', PT: 'pt', FR: 'fr', BE: 'fr', LU: 'fr', DE: 'de', AT: 'de', CH: 'de', IT: 'it', NL: 'nl', PL: 'pl', JP: 'ja', CN: 'zh', KR: 'ko', RU: 'ru', CZ: 'cs', SE: 'sv', DK: 'da', NO: 'no', FI: 'fi', TR: 'tr', GR: 'el', HU: 'hu', RO: 'ro', UA: 'uk' };
  const recientes = [
    ...yo.activityNotificationsBatch.results.map(n => n.activity).filter(a => a.verb === 'free_download' && a.actor).map(a => ({ cuando: a.createdAt, quien: a.actor.nick, perfil: a.actor.url, modelo: a.target?.name || '', tipo: 'gratis', idioma: 'en' })),
    ...ventas.slice(0, 30).filter(v => v.buyer).map(v => ({ cuando: v.createdAt, quien: v.buyer.nick, perfil: v.buyer.url, modelo: v.creation?.name || '', tipo: plata(v.income.cents), pais: v.orderCountry?.code, idioma: IDIOMA[v.orderCountry?.code] || 'en' }))
  ].sort((a, b) => b.cuando.localeCompare(a.cuando)).slice(0, 8);
  const items = [
    { nombre: u.nick, valor: fmt(u.followersCount), unidad: 'seguidores', detalle: `${fmt(u.creationsCount)} modelos publicados`, link: u.url },
    { nombre: 'Descargas totales', valor: fmt(sum(modelos, 'downloadsCount')), num: sum(modelos, 'downloadsCount'), unidad: 'descargas', detalle: `${fmt(sum(modelos, 'viewsCount'))} vistas · ${fmt(sum(modelos, 'likesCount'))} me gusta · ${fmt(ventas.length)} ventas` },
    { nombre: '💶 Disponible para cobrar', valor: plata(cents(disponibles)), detalle: `${fmt(disponibles.length)} ventas con más de un mes (Cults3D ya las liberó)`, estado: cents(disponibles) > 0 ? 'bien' : undefined },
    { nombre: '⏳ Retenido (todavía no disponible)', valor: plata(cents(retenidas)), detalle: `${fmt(retenidas.length)} ventas del último mes${proxLibera ? ` · la próxima se libera el ${fecha(new Date(new Date(proxLibera).setMonth(new Date(proxLibera).getMonth() + 1)).toISOString())}` : ''}` },
    { nombre: '✅ Ya cobrado', valor: plata(cents(pagadas)), detalle: `${fmt(pagadas.length)} ventas${ultPago ? ` · último pago el ${fecha(ultPago)}` : ''}` },
  ];
  items.push({ nombre: recientes.length ? 'Últimas descargas' : 'Sin descargas recientes', valor: '', titulo: true });
  for (const r of recientes) items.push({ nombre: '· ' + r.quien + (r.pais ? ' ' + r.pais : ''), valor: r.tipo === 'gratis' ? 'gratis' : r.tipo, detalle: `${r.modelo} · ${fecha(r.cuando)}`, sub: true, agradecer: { nick: r.quien, perfil: r.perfil, idioma: r.idioma } });
  return { id: 'cults', titulo: 'Cults3D', icono: '🧩', items, cuando: { hasta: 'instante', nota: 'plata: Cults3D libera cada venta al mes' + (desdePC ? ' · datos traídos por tu PC el ' + new Date(desdePC).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '') } };
}

// Contadores de las apps (29/12/2026): ya no se le pregunta nada a abacus desde acá. contadores.mjs los junta de a poco y los deja en
// contadores.json; acá se lee ese archivo UNA vez. Lo que todavía no se leyó es null ("sin dato"), nunca 0.
let GUARDADOS = {}; try { GUARDADOS = JSON.parse(fs.readFileSync(DIR + 'contadores.json', 'utf8')); } catch (e) { }
const PEDIDOS = {};
// Contador propio (30/12/2026): vikingzone.app/contar/ deja sus números en contador-datos/. Las versiones nuevas de las apps suman ahí y las viejas
// en abacus; cada celu suma en uno solo, así que el total es la suma de los dos. CRUDOS guarda solo lo de abacus.
const DIR_PROPIO = TDIR + '../../contador-datos/', PROPIO = {};
const propio = k => { const a = (k.match(/-(\d{8})$/) || [])[1] || 'totales'; if (!(a in PROPIO)) { try { PROPIO[a] = JSON.parse(fs.readFileSync(DIR_PROPIO + a + '.json', 'utf8')); } catch (e) { PROPIO[a] = {}; } } return PROPIO[a][k] || 0; };
const contador = k => { PEDIDOS[k] = Date.now(); const g = GUARDADOS[k], v = g ? (CRUDOS[k] = g.v) : (CRUDOS[k] ?? null), p = propio(k); return v == null ? (p || null) : v + p; };
const guardarPedidos = () => { const f = DIR + 'contadores-pedidos.json'; let P = {}; try { P = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { }
  Object.assign(P, PEDIDOS); for (const k in P) if (Date.now() - P[k] > 3 * 864e5) delete P[k];
  fs.writeFileSync(f + '.nuevo', JSON.stringify(P)); fs.renameSync(f + '.nuevo', f); };

// Clics en el link de promoción (jugar.html): llegan al instante, mucho antes que las estadísticas de Google.
async function clics() {
  let fallas = 0;
  const items = [];
  const leer = async k => { const v = contador(k); if (v == null) fallas++; return v ?? 0; }; // totales: si falta, el último conocido
  const ayer = k => { const h = previo?.historial?.['clics|' + k] || {}; const ds = Object.keys(h).filter(d => d < hoyISO()).sort(); return ds.length ? h[ds[ds.length - 1]] : null; };
  let tot = 0;
  for (const de of (F.clics?.fuentes || ['youtube', 'tiktok', 'directo'])) {
    const [play, demo, visita] = await Promise.all(['play', 'demo', 'visita'].map(d => leer(`carrera-${de}-${d}`)));
    const n = play + demo + visita; tot += n; if (!n) continue;
    const nom = de[0].toUpperCase() + de.slice(1), a = ayer(nom), hoy = a == null ? null : n - a;
    items.push({ nombre: nom, valor: fmt(n), num: n, unidad: 'clics', detalle: `${fmt(play)} fueron a Google Play · ${fmt(demo)} a la demo${hoy != null ? ` · +${fmt(hoy)} hoy` : ''}` });
  }
  // Juego de la Carrera: cuántas carreras arrancan, terminan y se abandonan por modo, y dónde se va la gente (contadores del juego).
  // Juego de la Carrera, POR VERSIÓN: cada versión del juego cuenta aparte (carrera-v<N>-...). Se buscan las versiones desde la 68
  // mirando su marca de apertura (carrera-v<N>-abrio / -web-abrio). "Antes de la 68" son los contadores viejos sin número.
  const juegoPrev = (previo?.apps || []).find(x => x.juego)?.juego;
  if (juegoPrev?.versiones && Date.now() - (juegoPrev.leido || 0) < 3600e3) app('Carrera en Miniatura').juego = juegoPrev; // una vez por hora
  else try {
    const MODOS = [['n1', 'Nivel 1'], ['n2', 'Nivel 2'], ['n3', 'Nivel 3'], ['n4a5', 'Nivel 4-5'], ['n6mas', 'Nivel 6+'], ['batalla', 'Batalla'], ['libre', 'Carrera libre'], ['dos', 'Dos jugadores'], ['dia', 'Pista del día'], ['camp', 'Campeonato']];
    const LUG = ['menu_inicio', 'menu_paso1', 'menu_paso2', 'menu_paso3', 'menu_niveles', 'pausa', 'carrera', 'cuenta', 'fin', 'festejo', 'explotado', 'publi'];
    const leerVersion = async (v) => { // v: 'v68' o '' (viejos)
      const pre = v ? v + '-' : '', out = { filas: [], filasWeb: [], salidas: [] };
      for (const [w, dest] of [['', 'filas'], ['web-', 'filasWeb']]) {
        if (!v && w) continue; // los viejos no tenían web
        for (const [k, n] of MODOS) {
          const [l, t, a] = await Promise.all(['carrera_largo', 'carrera_termino', 'carrera_abandonada'].map(e => leer(`carrera-${pre}${w}${e}-${k}`)));
          if (l) out[dest].push({ modo: n, largan: l, terminan: t, abandonan: a });
        }
        for (const k of LUG) { const n = await leer(`carrera-${pre}${w}salida-${k}`); if (n) out.salidas.push({ lugar: (w ? 'Web · ' : '') + k.replace('menu_', 'menú ').replace('_', ' '), n }); }
      }
      out.salidas.sort((a, b) => b.n - a.n); return out;
    };
    const versiones = [];
    for (let n = 68, vacias = 0; vacias < 2 && n < 200; n++) {
      const [ap, apw] = await Promise.all([leer(`carrera-v${n}-abrio`), leer(`carrera-v${n}-web-abrio`)]);
      if (!ap && !apw) { vacias++; continue; } vacias = 0;
      versiones.push({ id: 'v' + n, nombre: 'Versión ' + n, aperturas: ap, aperturasWeb: apw, ...(await leerVersion('v' + n)) });
    }
    versiones.reverse(); // la más nueva primero
    const viejas = juegoPrev?.versiones?.find(x => x.id === 'antes') || { id: 'antes', nombre: 'Antes de la 68', ...(await leerVersion('')) };
    versiones.push(viejas);
    app('Carrera en Miniatura').juego = { versiones, leido: fallas ? 0 : Date.now() }; // si faltaron lecturas, se rearma en la próxima vuelta
  } catch (e) { console.log('juego carrera:', e.message); }
  if (!items.length) items.push({ nombre: 'Todavía nadie tocó el link', valor: '0', detalle: 'Cuenta los clics en ebogni.github.io/carrera/jugar.html?de=...', estado: 'espera' });
  if (fallas) items.push({ nombre: 'Juntando datos', valor: fallas + ' sin leer', detalle: 'Se van completando solos en unos minutos; lo que falta figura como sin dato', estado: 'espera', sub: true });
  return { id: 'clics', titulo: 'Clics en el link del juego', icono: '👆', items, total: tot };
}

// "Estoy viva": lo que avisan las apps desde el celu (sale en las versiones nuevas de la Carrera y el Truco).
// Instalaciones nuevas por canal (utm_source de Play) y celus que la abrieron hoy. Llega al instante.
const SERIES_VIVA = {};
async function viva() {
  let fallas = 0;
  const leer = k => { const v = contador(k); if (v == null) fallas++; return v; }; // null = todavía sin leer
  const dia = d => new Date(Date.now() - 3 * 3600e3 - d * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const apps = F.viva?.apps || [{ clave: 'carrera', nombre: 'Carrera en Miniatura' }, { clave: 'truco', nombre: 'Anotador de Truco' }];
  const canales = F.viva?.canales || ['organico', 'youtube', 'tiktok', 'directo', 'anotador_truco'];
  const NOM = { ...NOMBRE_CANAL, organico: 'Play sin link' };
  const items = []; let tot = 0;
  for (const a of apps) {
    const ks = [...Array(30).keys()].map(d => `${a.clave}-activo-${dia(d)}`);
    const vals = ks.map(leer);
    const hoy = vals[0], ayer = vals[1], serie = [];
    for (let d = 29; d >= 0; d--) serie.push({ fecha: dia(d).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'), n: vals[d] });
    SERIES_VIVA[a.nombre] = serie;
    const porCanal = [];
    const nCan = canales.map(c => leer(`${a.clave}-instalada-${c}`));
    canales.forEach((c, i) => { if (nCan[i]) porCanal.push([c, nCan[i]]); });
    const ins = porCanal.reduce((t, [, n]) => t + n, 0); tot += hoy;
    // Lo mismo, guardado en la tarjeta de la app (al instante).
    Object.assign(app(a.nombre), { clave: a.clave, promo: a.promo || null, abrieronHoy: hoy, abrieronAyer: ayer, nuevasAviso: ins,
      canales: [...porCanal].sort((x, y) => y[1] - x[1]).map(([c, n]) => ({ nombre: NOM[c] || c, n })) });
    // Uso por sección (si la app lo manda): celus distintos por día en cada sección, sumados en 7 y 30 días.
    if (a.usos?.length) {
      const usos = [];
      for (const [k, etiqueta] of a.usos) {
        const kk = [...Array(30).keys()].map(d => `${a.clave}-uso-${k}-${dia(d)}`);
        const vv = kk.map(leer);
        usos.push({ clave: k, nombre: etiqueta, hoy: vv[0] ?? 0, semana: vv.slice(0, 7).reduce((t, n) => t + (n || 0), 0), mes: vv.reduce((t, n) => t + (n || 0), 0) });
      }
      app(a.nombre).usos = usos.sort((x, y) => y.semana - x.semana || y.mes - x.mes);
    }
    items.push({ nombre: a.nombre, valor: hoy == null ? 'sin dato' : fmt(hoy), num: hoy, unidad: 'celus hoy',
      detalle: `Ayer ${ayer == null ? 'sin dato' : fmt(ayer)} · ${fmt(ins)} instalaciones nuevas desde que salió el aviso` });
    porCanal.sort((x, y) => y[1] - x[1]);
    for (const [c, n] of porCanal) items.push({ nombre: '· ' + (NOM[c] || c), valor: fmt(n), unidad: 'instalaciones', detalle: Math.round(n / ins * 100) + '% de las nuevas', sub: true });
  }
  if (!tot && items.every(i => !i.num)) items.push({ nombre: 'Esperando las versiones nuevas', valor: '—', detalle: 'Cuenta desde que la Carrera y el Truco con el aviso "estoy viva" estén en Play', estado: 'espera', sub: true });
  if (fallas) items.push({ nombre: 'Juntando datos', valor: fallas + ' sin leer', detalle: 'Se van completando solos en unos minutos; lo que falta figura como sin dato', estado: 'espera', sub: true });
  return { id: 'viva', titulo: 'Celus usando las apps (al instante)', icono: '💓', items, total: tot, series: SERIES_VIVA };
}

// De dónde llega la gente a la ficha de Play y cuántos instalan (informe de Play, con 1 o 2 días de atraso).
// Agrupa por UTM (youtube, tiktok, anotador_truco...) o, si no tiene, por fuente de Play (búsqueda, explorar...).
let TRAFICO_HASTA = null;
async function trafico(pkg, dias = 30) {
  if (!TOKG) return null;
  const hoy = new Date(Date.now() - 3 * 3600e3), desde = new Date(hoy - dias * 864e5).toISOString().slice(0, 10), filas = [];
  for (const m of [new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 1, 1)), hoy]) {
    const ym = m.getUTCFullYear() + String(m.getUTCMonth() + 1).padStart(2, '0');
    const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${F.playConsole.bucket}/o/${encodeURIComponent(`stats/store_performance/store_performance_${pkg}_${ym}_traffic_source.csv`)}?alt=media`, { headers: { Authorization: 'Bearer ' + TOKG } });
    if (!r.ok) continue;
    const b = Buffer.from(await r.arrayBuffer()), t = (b[0] === 0xff ? b.toString('utf16le') : b.toString('utf8')).replace(/^\ufeff/, '').trim().split(/\r?\n/);
    const csv = l => { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o.map(x => x.trim()); };
    const cab = csv(t[0]); for (const l of t.slice(1)) { const c = csv(l); filas.push(Object.fromEntries(cab.map((k, i) => [k, c[i]]))); }
  }
  if (!filas.length) return null;
  TRAFICO_HASTA = filas.map(f => f.Date || '').filter(Boolean).sort().pop() || TRAFICO_HASTA;
  const canales = {};
  for (const f of filas) {
    if ((f.Date || '') < desde) continue;
    const k = (f['UTM source'] || '').toLowerCase() || (f['Traffic source'] || 'Otro');
    const c = canales[k] ||= { visitas: 0, instalaciones: 0 };
    c.visitas += +(f['Store listing visitors'] || 0); c.instalaciones += +(f['Store listing acquisitions'] || 0);
  }
  return canales;
}
const NOMBRE_CANAL = { youtube: 'YouTube', tiktok: 'TikTok', directo: 'Link directo', anotador_truco: 'Desde el Anotador de Truco', 'Google Play search': 'Búsqueda en Play', 'Google Play explore': 'Explorar en Play', 'Third-party referrals': 'Otras páginas', Other: 'Otros' };
// Cuánto creció un número del historial en los últimos N días.
const crecio = (k, n, dias = 30) => { const h = HIST[k] || {}; const ds = Object.keys(h).sort(); const lim = new Date(Date.now() - dias * 864e5).toISOString().slice(0, 10); const base = ds.find(d => d >= lim); return base != null && n != null ? n - h[base] : null; };

async function conversion(secs) {
  const items = [], carrera = F.play.find(a => /carrera/.test(a.id)), tr = carrera ? await trafico(carrera.id) : null;
  const yt = secs.find(s => s.id === 'youtube')?.items.find(i => !i.sub && /Juegos/i.test(i.nombre));
  const clic = de => ['play', 'demo', 'visita'].reduce((t, d) => t + (contador(`carrera-${de}-${d}`) || 0), 0);
  const vistasYT = yt ? crecio('youtube|' + yt.nombre, yt.num) : null;
  const paso = (n, u) => n == null ? '—' : `${fmt(n)} ${u}`;
  const pct = (a, b) => a != null && b ? ` (${Math.round(a / b * 1000) / 10}%)` : '';
  for (const [k, vistas] of [['youtube', vistasYT], ['tiktok', null], ['directo', null]]) {
    const c = clic(k), p = tr?.[k];
    if (!c && !p && vistas == null) continue;
    items.push({ nombre: NOMBRE_CANAL[k], valor: p ? fmt(p.instalaciones) : '—', unidad: 'instalaciones',
      detalle: [vistas != null ? paso(vistas, 'vistas') : null, paso(c, 'clics') + pct(c, vistas), p ? paso(p.visitas, 'visitas a Play') + pct(p.visitas, c) : 'visitas a Play: esperando informe', p ? 'instalaron ' + fmt(p.instalaciones) + pct(p.instalaciones, p.visitas) : null].filter(Boolean).join(' → ') });
  }
  if (tr) for (const [k, c] of Object.entries(tr)) if (!['youtube', 'tiktok', 'directo', 'anotador_truco'].includes(k) && c.visitas)
    items.push({ nombre: NOMBRE_CANAL[k] || k, valor: fmt(c.instalaciones), unidad: 'instalaciones', detalle: `${fmt(c.visitas)} visitas a Play → instalaron ${fmt(c.instalaciones)}${pct(c.instalaciones, c.visitas)}`, sub: true });
  const cruz = tr?.anotador_truco;
  items.push({ nombre: '🔁 Promoción cruzada (Truco → Carrera)', valor: cruz ? fmt(cruz.instalaciones) : '—', unidad: cruz ? 'instalaciones' : '', detalle: cruz ? `${fmt(cruz.visitas)} visitas a la ficha desde la tarjeta del Truco → instalaron ${fmt(cruz.instalaciones)}${pct(cruz.instalaciones, cruz.visitas)}` : 'Todavía sin datos (sale cuando la versión nueva del Truco con la tarjeta esté en la calle)', estado: cruz ? undefined : 'espera' });
  if (!tr) items.push({ nombre: 'Informe de Play', valor: 'Esperando', detalle: 'Play arma el informe de visitas por canal de la Carrera unos días después de publicada', estado: 'espera', sub: true });
  return { id: 'conversion', titulo: 'Conversión por canal (últimos 30 días)', icono: '🎯', items, cuando: { hasta: TRAFICO_HASTA || 'instante', periodo: 'últimos 30 días', nota: TRAFICO_HASTA ? 'clics al instante; visitas e instalaciones del informe de Play' : 'clics al instante' } };
}

function rentabilidad() {
  const items = [];
  for (const a of Object.values(APPS)) {
    const usu = a.activas, porUsu = a.ganMes != null && usu ? a.ganMes / usu : null; // por usuario: solo AdMob, porque los usuarios son los de Play
    items.push({ nombre: a.nombre, valor: a.ganMes != null || a.ganWebMes ? usd((a.ganMes || 0) + (a.ganWebMes || 0)) : '—', unidad: 'este mes',
      detalle: `${usu != null ? fmt(usu) + ' usuarios activos' : 'usuarios activos: esperando informe'} · ${fmt(a.instalaciones ?? a.descargasMin)} descargas${porUsu != null ? ` · ${usd(porUsu)} por usuario` : ''}${a.ecpm != null ? ` · ${usd(a.ecpm)} cada 1000 anuncios` : ''}` });
  }
  return { id: 'rentabilidad', titulo: 'Rentabilidad por app', icono: '💵', items, cuando: { hasta: 'instante', periodo: 'este mes', nota: 'usuarios activos del informe de Play' } };
}

// 📋 Encuestas de las apps en camino: si la app tiene "encuesta": {"id": "<id de la planilla de respuestas>", "abiertas": [7, 8], "varias": [2]} (o solo el id) en fuentes.json > enCamino,
// se leen solas las respuestas (mismo permiso de Google que Sugerencias) y se muestran: cuántas, nuevas, lo más elegido y las últimas ideas.
async function encuesta(a) {
  if (!a.encuesta || !E.ADMOB_REFRESH_TOKEN) return [];
  const tok = TOKG || (TOKG = await tokenGoogle(E.GOOGLE_CLIENT_ID || F.admob.clientId, E.GOOGLE_CLIENT_SECRET, E.ADMOB_REFRESH_TOKEN));
  const idE = typeof a.encuesta === 'object' ? a.encuesta.id : a.encuesta;
  const link = 'https://docs.google.com/spreadsheets/d/' + idE;
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${idE}/values/A1:Z2000`, { headers: { Authorization: 'Bearer ' + tok } });
  const j = await r.json();
  if (!r.ok) return [{ nombre: 'Encuesta', valor: 'No pude leerla', sub: true, estado: 'espera', detalle: j.error?.message || String(r.status), link }];
  const [cab = [], ...filas] = j.values || [];
  const hoyAR = new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' });
  const nuevas = filas.filter(f => { const [d, m, y] = (f[0] || '').split(' ')[0].split('/'); return d && `${d.padStart(2, '0')}/${(m || '').padStart(2, '0')}/${y}` === hoyAR; }).length;
  const out = [{ nombre: 'Encuesta', valor: filas.length + (filas.length === 1 ? ' respuesta' : ' respuestas') + (nuevas > 0 ? ` (+${nuevas} hoy)` : ''), sub: true, estado: filas.length ? 'bien' : 'espera', detalle: filas.length ? 'Última: ' + (filas[filas.length - 1][0] || '') : 'Todavía nadie contestó', link }];
  if (!filas.length) return out;
  // Columnas: "abiertas" = respuestas de texto libre, "varias" = casillas de varias opciones (separadas por coma). Números = número de pregunta (1 = primera).
  // Si no vienen, se adivina por el título (idea, qué te pasó, comentario, contanos, sugerencia = abierta).
  const cfg = typeof a.encuesta === 'object' ? a.encuesta : {};
  const abiertas = new Set(cfg.abiertas || []), varias = new Set(cfg.varias || []);
  const largas = [], cortas = [];
  for (let i = 1; i < cab.length; i++) {
    const vals = filas.map(f => (f[i] || '').trim()).filter(Boolean);
    if (!vals.length) continue;
    if (abiertas.has(i) || (!cfg.abiertas && /idea|qu[eé] te pas[oó]|comentario|contanos|sugerencia|algo m[aá]s/i.test(cab[i]))) { largas.push([cab[i], vals]); continue; }
    const cuenta = {};
    for (const v of vals) for (const o of (varias.has(i) ? v.split(/,\s*/) : [v])) cuenta[o] = (cuenta[o] || 0) + 1;
    cortas.push(cab[i].replace(/\?\s*$/, '') + '? ' + Object.entries(cuenta).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([o, n]) => `${o} (${n})`).join(', '));
  }
  if (cortas.length) out.push({ nombre: 'Lo más elegido', valor: '📊', sub: true, detalle: cortas.join(' · ') });
  for (const [preg, vals] of largas) out.push({ nombre: preg.length > 45 ? preg.slice(0, 44) + '…' : preg, valor: vals.length + (vals.length === 1 ? ' texto' : ' textos'), sub: true, detalle: vals.slice(-3).reverse().map(v => '“' + (v.length > 140 ? v.slice(0, 139) + '…' : v) + '”').join(' · ') });
  return out;
}

// 📊 Apps web con estadísticas propias (fuentes.json > estadisticas: [{nombre, api}]): personas, entradas y lo más usado.
const VIAS = { instagram: '📸 Instagram', tiktok: '🎵 TikTok', facebook: '📘 Facebook', threads: '🧵 Threads', google: '🔎 Google', youtube: '▶️ YouTube', whatsapp: '💬 WhatsApp', twitter: '🐦 X (Twitter)', telegram: '✈️ Telegram', buscador: '🔎 Otro buscador', 'otra web': '🌐 Otra web', portal: '🏠 Página principal', vik: '🔗 Link corto /vik', play: '▶️ App de Play', instalada: '📲 Instalada en el celu', directo: '⌨️ Directo (escrito o guardado)' };
const NOMBRE_VIA = n => VIAS[n] || (/-vik$/.test(n) ? (VIAS[n.slice(0, -4)] || n.slice(0, -4)) + ' (link /vik)' : /^familia/.test(n) ? '🧪 ' + n : n);
const PRECIO_NOMBRE = {"riel_m": "Riel de colgar para muebles flotantes", "placa_blanco": "Placa blanca 18 mm", "placa_color": "Placa de color 18 mm", "fondo": "Fondo 3 mm", "placa_melmdf": "Placa blanca sobre MDF 18 mm", "placa_melmdf_color": "Placa de color sobre MDF 18 mm", "placa_fib18": "Fibrofácil 18 mm", "placa_mdf": "Fibrofácil 15 mm", "placa_multi18": "Multilaminado 18 mm", "placa_multi15": "Multilaminado 15 mm", "fondo_crudo": "Fondo de fibrofácil 3 mm", "fondo_55": "Fondo de fibrofácil 5,5 mm", "canto_m": "Tapacanto", "bisagra": "Bisagra codo 0", "bisagra_suave": "Bisagra con cierre suave", "bisagra_push": "Bisagra sin resorte", "expulsor": "Expulsor push", "tira_led": "Cinta LED", "perfil_led": "Perfil de aluminio con difusor para LED", "neon_led": "Neón LED flexible", "fuente_led": "Fuente 12 V para LED", "llave_led": "Llave o sensor de mano para LED", "sensor_led": "Sensor de puerta para LED", "piston": "Pistón a gas para puerta rebatible", "perfil_alu": "Perfil de aluminio para marco de puerta", "vidrio": "Vidrio para puerta", "corredera": "Corredera telescópica", "corredera_oculta": "Corredera oculta con cierre suave", "corredera_push": "Corredera telescópica push", "manija": "Manija", "manija_barral": "Manija barral", "perfil_m": "Perfil tirador de aluminio", "perfil_tapa": "Tapa de perfil", "pata": "Pata niveladora", "zocalo_m": "Zócalo de aluminio", "clip_zocalo": "Clip de zócalo", "colgador": "Colgador de alacena", "soporte": "Soporte de estante", "escuadra": "Escuadra con tornillo y tarugo", "barral_m": "Barral de placard", "canasto": "Canasto especiero para cajón lateral", "riel_corr_m": "Riel superior e inferior para puertas corredizas", "ruedas_corr": "Juego de ruedas y guías para puerta corrediza (por hoja)", "tirador_corr": "Tirador embutido para puerta corrediza", "espejo": "Espejo para puerta", "pantalonero": "Pantalonero extraíble", "despensero": "Herraje de despensa extraíble (columna con canastos)", "tornilleria": "Tornillería y tarugos, por mueble", "mano_obra_pct": "Mano de obra y ganancia (% sobre materiales)"};
async function estadisticas() {
  const items = [];
  for (const a of F.estadisticas || []) {
    try {
      const [v, u] = await Promise.all([fetch(a.api + '?accion=visitas').then(r => r.json()), fetch(a.api + '?accion=usos').then(r => r.json())]);
      // Días de calendario, sin saltear los que no tuvieron visitas (antes "hoy" era el último día CON visitas, aunque fuera de hace una semana).
      const M = v.dias || {}, F0 = Object.keys(M).sort()[0], dias = []; for (let d = 89; d >= 0; d--) { const f = diaArg(d); if (F0 && f >= F0) dias.push([f, M[f] || { dispositivos: 0, entradas: 0 }]); }
      const hoy = M[hoyISO()] || null;
      const sem = dias.slice(-7).reduce((t, [, x]) => t + (x.entradas || 0), 0);
      const top = (u.semana && u.semana.length ? u.semana : u.total || []).slice(0, 8).map(([n, c]) => ({ nombre: String(n).replace(/^[^·]*·\s*/, ''), n: c }));
      Object.assign(app(a.nombre), { personasWeb: v.dispositivos || 0, entradasWeb: v.entradas || 0, entradasHoyWeb: hoy ? hoy.entradas : 0, personasHoyWeb: hoy ? hoy.dispositivos : 0, entradasSemWeb: sem, masUsado: top,
        serieWeb: dias.map(([f, x]) => ({ fecha: f, n: x.dispositivos || 0 })) });
      // 💬 Lo que contestan los carpinteros (PlacaGo, 27/12/2026): precios y % de mano de obra que comparten con permiso, medianas por país.
      if (a.precios) { try { const p = await fetch(a.api + '?accion=precios_resumen').then(r => r.json()); app(a.nombre).preciosGente = Object.entries(p.paises || {}).map(([pais, x]) => ({ pais, n: x.n || 0, resp: x.resp || {}, pct: x.pct || null, precios: Object.entries(x.precios || {}).map(([k, y]) => ({ nombre: PRECIO_NOMBRE[k] || k, ...y })).sort((x, y) => y.n - x.n) })).sort((x, y) => y.n - x.n); } catch (e) { } }
      // 🧪 Probadores (fuentes.json > probadores[nombre de la app]): a quién se le mandó el link con ?de=<clave> y si entró.
      const lista = F.probadores?.[a.nombre];
      if (Array.isArray(lista) || (v.lista || []).some(d => /^familia/i.test(d.origen || ''))) {
        const por = {};
        const esProb = o => (lista || []).some(p => String(p.de || '').toLowerCase() === o) || /^familia/.test(o);
        for (const d of v.lista || []) { if (!d.origen || !esProb(d.origen.toLowerCase())) continue; const o = (por[d.origen.toLowerCase()] ||= { equipos: 0, entradas: 0, ultima: '', primera: '', equipo: '' });
          o.equipos++; o.entradas += d.entradas || 0; if ((d.ultima || '') > o.ultima) { o.ultima = d.ultima || ''; o.equipo = d.equipo || ''; } if (!o.primera || (d.primera && d.primera < o.primera)) o.primera = d.primera || ''; }
        const prob = (lista || []).map(p => ({ ...p, uso: por[String(p.de || '').toLowerCase()] || null }));
        for (const [de, uso] of Object.entries(por)) if (!prob.some(p => String(p.de || '').toLowerCase() === de)) prob.push({ de, nombre: de, detalle: 'Entró con un link que no está en la lista', uso });
        app(a.nombre).probadores = prob;
      }
      // 📍 De dónde vienen (5/12/2026): entradas de los últimos 30 días por vía (Instagram, TikTok, link corto /vik…) y personas nuevas por su primer origen.
      const vias = Object.entries(v.vias || {}).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([n, c]) => ({ nombre: NOMBRE_VIA(n), n: c }));
      const nuevos = Object.entries(v.nuevos || {}).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([n, c]) => ({ nombre: NOMBRE_VIA(n), n: c }));
      Object.assign(app(a.nombre), { deDonde: vias, nuevosPor: nuevos });
      items.push({ nombre: a.nombre, valor: fmt(v.dispositivos || 0), num: v.dispositivos || 0, unidad: 'personas (equipos)', detalle: `${fmt(v.entradas || 0)} entradas en total · hoy ${fmt(hoy ? hoy.dispositivos : 0)} personas · ${fmt(sem)} entradas en 7 días` });
      for (const t of top) items.push({ nombre: '· ' + t.nombre, valor: fmt(t.n), unidad: 'usos', sub: true });
      for (const t of nuevos) items.push({ nombre: '📍 ' + t.nombre, valor: fmt(t.n), unidad: 'personas nuevas', sub: true });
    } catch (e) { items.push({ nombre: a.nombre, valor: 'Error', estado: 'espera', detalle: e.message }); }
  }
  // Página principal (vikingzone.app): de dónde llega la gente.
  try { const p = await fetch('https://vikingzone.app/visitas.php').then(r => r.json());
    // 🏠 Cuántos vieron la tarjeta de cada app en la portada y cuántos tocaron un botón (1/1/2027). Estas cinco no se contaban hasta el 31/12/2026.
    for (const a of F.viva?.apps || []) if (p.apps?.[a.clave] != null) app(a.nombre).portada = { vis: p.apps[a.clave] || 0, ent: p.clics?.[a.clave] || 0, desde: ['karton', 'bichos', 'relojito', 'qprint', 'pedigo'].includes(a.clave) ? '31/12' : '' };
    const vs = Object.entries(p.vias || {}).sort((x, y) => y[1] - x[1]);
    if (vs.length) { items.push({ nombre: '🏠 Página principal', valor: fmt(p.portal || 0), unidad: 'visitas', detalle: 'De dónde llegan (desde el 5/12/2026)' });
      for (const [n, c] of vs.slice(0, 8)) items.push({ nombre: '📍 ' + NOMBRE_VIA(n), valor: fmt(c), unidad: 'visitas', sub: true }); }
  } catch (e) { }
  if (!items.length) items.push({ nombre: 'Ninguna por ahora', valor: '—', estado: 'espera' });
  return { id: 'estadisticas', titulo: 'Apps web: personas y lo más usado', icono: '📊', items };
}

// Modelos de auto que pidieron los usuarios de AutoMatch y todavía no tienen foto en el catálogo (lista pública, sin datos de nadie)
async function autosPedidos(a) {
  if (!a.pedidosAutos) return [];
  const j = await (await fetch(a.pedidosAutos, { headers: { 'Cache-Control': 'no-cache' } })).json();
  const pend = (j.modelos || []).filter(m => !m.hecho);
  const out = [{ nombre: 'Autos a generar', valor: pend.length ? pend.length + (pend.length === 1 ? ' modelo' : ' modelos') : 'Ninguno', sub: true, estado: pend.length ? 'espera' : 'bien',
    detalle: pend.length ? 'Los pidieron usuarios y todavía no tienen foto. Se generan con el trabajo "autos-pedidos" en la PC.' : 'Todos los modelos que eligieron los usuarios ya tienen foto.' }];
  for (const m of pend.slice(0, 8)) out.push({ nombre: m.marca + ' ' + m.modelo, valor: m.personas + (m.personas === 1 ? ' persona' : ' personas'), sub: true, detalle: [m.tipo, m.anios.join(', '), m.colores.join(', ')].filter(Boolean).join(' · ') });
  return out;
}

async function enCamino() {
  // Apps nuevas que van por el protocolo (01 - Apps). No hay API: Claude actualiza fuentes.json > enCamino al cerrar cada paso.
  const dd = f => f ? ' · actualizado el ' + f.slice(8, 10) + '/' + f.slice(5, 7) : '';
  const items = [];
  for (const a of F.enCamino || []) {
    if (/producci|publicad/i.test(a.etapa)) continue; // ya salió a producción: tiene su propia tarjeta en "Tus apps"
    items.push({ nombre: a.nombre, valor: a.etapa, estado: /publicad/i.test(a.etapa) ? 'bien' : 'espera', detalle: a.que, link: a.link, web: a.web || F.web?.[a.nombre] });
    items.push({ nombre: 'Ahora', valor: a.paso, sub: true, detalle: (a.hecho ? 'Hecho: ' + a.hecho : '') + dd(a.visto) });
    try { items.push(...await encuesta(a)); } catch (e) { items.push({ nombre: 'Encuesta', valor: 'Error', sub: true, estado: 'espera', detalle: e.message }); }
    try { items.push(...await autosPedidos(a)); } catch (e) { items.push({ nombre: 'Autos a generar', valor: 'Error', sub: true, estado: 'espera', detalle: e.message }); }
  }
  if (!items.length) items.push({ nombre: 'Ninguna por ahora', valor: '—', estado: 'espera' });
  return { id: 'camino', titulo: 'Apps en camino', icono: '🛠️', items };
}

function pendiente(id, titulo, icono, txt) { return { id, titulo, icono, items: [{ nombre: 'Sin conectar', valor: '—', detalle: txt, estado: 'espera' }] }; }

// ---------- Armado ----------
const clv = E.TABLERO_CLAVE; if (!clv) { console.error('Falta el secreto TABLERO_CLAVE.'); process.exit(1); }
const K = await clave(clv);
let previo = null; try { previo = await descifrar(K, JSON.parse(fs.readFileSync(SALIDA, 'utf8'))); } catch (e) { }
// Permiso de Google renovado desde GitHub (trabajo "Tablero: renovar permiso de Google"): reemplaza a ADMOB_REFRESH_TOKEN.
try { const pg = await descifrar(K, JSON.parse(fs.readFileSync(DIR + 'permiso-google.json', 'utf8'))); if (pg.refresh) E.ADMOB_REFRESH_TOKEN = pg.refresh; } catch (e) { }
const secciones = [], errores = [];
// 🏪 MundoLEDs (14/12/2026): números del negocio con los enlaces que Emanuel carga en el tablero (mundoleds.json, lo guarda mundoleds.php).
// Por ahora YouTube (llave pública). Instagram/Facebook y la web se suman cuando haya permiso.
async function mundoleds() {
  let c = {}; try { c = JSON.parse(fs.readFileSync(DIR + 'mundoleds.json', 'utf8')); } catch (e) { }
  const items = [];
  const yt = String(c.youtube || '').trim();
  if (yt && E.YOUTUBE_KEY) {
    const h = (yt.match(/@([\w.\-]+)/) || [])[1], id = (yt.match(/channel\/(UC[\w-]{20,})/) || [])[1];
    const q = id ? `id=${id}` : h ? `forHandle=${encodeURIComponent('@' + h)}` : '';
    if (q) {
      const j = await (await fetch(`https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet&${q}&key=${E.YOUTUBE_KEY}`)).json();
      const ch = (j.items || [])[0];
      if (!ch) throw new Error('YouTube: no encontré el canal ' + yt + ' ' + JSON.stringify(j.error || '').slice(0, 120));
      const st = ch.statistics;
      items.push({ nombre: 'YouTube · suscriptores', valor: fmt(st.subscriberCount), unidad: 'suscriptores', num: +st.subscriberCount, red: 'youtube', link: 'https://www.youtube.com/channel/' + ch.id });
      items.push({ nombre: 'YouTube · vistas totales', valor: fmt(st.viewCount), unidad: 'vistas', num: +st.viewCount, red: 'youtube', detalle: fmt(st.videoCount) + ' videos' });
      const pl = await (await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=5&playlistId=UU${ch.id.slice(2)}&key=${E.YOUTUBE_KEY}`)).json();
      const vids = (pl.items || []).map(x => x.contentDetails.videoId).join(',');
      if (vids) {
        const v = await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics,snippet&id=${vids}&key=${E.YOUTUBE_KEY}`)).json();
        for (const x of v.items || []) items.push({ nombre: '· ' + x.snippet.title, valor: fmt(x.statistics.viewCount), unidad: 'vistas', detalle: new Date(x.snippet.publishedAt).toLocaleDateString('es-AR'), sub: true, red: 'youtube', link: 'https://youtu.be/' + x.id });
      }
    }
  }
  return { id: 'mundoleds', titulo: 'MundoLEDs', icono: '🏪', items, cuando: { hasta: 'instante' } };
}

// ⭐ Estrellas de las fichas de vikingzone.app (15/12/2026): ~/vz-votos.json lo llena /ficha/votos.php.
const FICHA_NOMBRE = { truco: 'Anotador de Truco', buraco: 'Buraco Loco', filakot: 'FilaKot 3D', carrera: 'Carrera en Miniatura', pasaled: 'PasaLED', automatch: 'AutoMatch', profevik: 'Profe Vik', placago: 'PlacaGo', bocon: '¡Bocón!', tatamigo: 'TatamiGo' };
async function votosFichas() {
  let d = {}; try { d = JSON.parse(fs.readFileSync((process.env.HOME || '') + '/vz-votos.json', 'utf8')); } catch (e) { }
  const items = [];
  for (const [k, nom] of Object.entries(FICHA_NOMBRE)) {
    const x = d[k] || {}, v = Object.values(x.v || {}), n = v.length, prom = n ? Math.round(v.reduce((a, b) => a + b, 0) / n * 10) / 10 : 0;
    const o = { n, prom, compartir: x.compartir || 0, play: x.play || 0 };
    if (n || o.compartir || o.play) { app(nom).votos = o; items.push({ nombre: nom, valor: n ? '★ ' + String(prom).replace('.', ',') : '—', num: n, unidad: n + ' votos', detalle: `${o.compartir} compartieron · ${o.play} fueron a Play` }); }
  }
  return { id: 'votos', titulo: 'Estrellas en la web', icono: '⭐', items, cuando: { hasta: 'instante' } };
}

const HIST = (previo && previo.historial) || {};
const CRUDOS = { ...((previo && previo.clicsCrudos) || {}) };
// Refrescar UNA tarjeta (botón ↻ del tablero): FUENTE=<id>. Las demás quedan con su dato anterior tal cual.
const FUENTE = (E.FUENTE || '').trim().replace(/^todo$/, ''); // "todo" (lo deja subir-fuentes) = juntar todo de nuevo
const IDS = { AdMob: 'admob', 'Playgama Ad': 'playgamaad', AdSense: 'adsense', 'Google Play': 'play', YouTube: 'youtube', Clics: 'clics', 'Estoy viva': 'viva', Portales: 'portales', Cults3D: 'cults', 'Apps en camino': 'camino', Sugerencias: 'sugerencias', 'Estadísticas web': 'estadisticas', MundoLEDs: 'mundoleds', 'Estrellas en la web': 'votos' };
const corre = id => !FUENTE || FUENTE === id || (FUENTE === 'conversion' && (id === 'play' || id === 'clics')) || (FUENTE === 'rentabilidad' && (id === 'play' || id === 'admob' || id === 'adsense' || id === 'playgamaad'));
if (FUENTE && previo) { // arranco desde lo anterior para no perder la plata ni las apps
  for (const a of previo.apps || []) Object.assign(app(a.nombre), a, { nombre: canon(a.nombre) });
  PLATA = previo.plata || null;
}
if (previo && previo.cults) CULTS = CULTS || previo.cults;
for (const k of Object.keys(COLOR_RED)) PUBWEB[k] = (previo?.publicidadWeb || []).find(x => x.id === k) || baseRed(k); // si hoy falla, queda el último dato bueno
// Cults3D: se le pregunta como mucho cada 2 h (cada 10 min lo bloqueaba); si falla, se espera 3 h. El ↻ de su tarjeta fuerza.
const CULTS_CADA = 2 * 3600e3, CULTS_ESPERA_ERROR = 3 * 3600e3;
let cultsProximo = (previo && previo.cultsProximo) || 0;
const cultsPCnuevo = () => { try { return fs.statSync(DIR + 'cults-pc.json').mtimeMs > ((previo && previo.cultsPCvisto) || 0); } catch (e) { return false; } };
let cultsPCvisto = (previo && previo.cultsPCvisto) || 0; try { cultsPCvisto = Math.max(cultsPCvisto, fs.statSync(DIR + 'cults-pc.json').mtimeMs); } catch (e) { }
for (const [n, f] of [['AdMob', admob], ['Playgama Ad', playgamaAd], ['AdSense', adsense], ['Google Play', play], ['YouTube', youtube], ['Clics', clics], ['Estoy viva', viva], ['Portales', portales], ['Cults3D', cults], ['Apps en camino', enCamino], ['Estadísticas web', estadisticas], ['Sugerencias', sugerencias], ['MundoLEDs', mundoleds], ['Estrellas en la web', votosFichas]]) {
  if (!corre(IDS[n])) { const p = previo && previo.secciones.find(s => s.id === IDS[n]); if (p) { secciones.push(p); continue; } }
  if (n === 'Cults3D' && FUENTE !== 'cults' && Date.now() < cultsProximo && !cultsPCnuevo()) { const p = previo && previo.secciones.find(s => s.id === 'cults'); if (p) { secciones.push(p); continue; } }
  const t0 = Date.now();
  if (n === 'Cults3D') cultsProximo = Date.now() + CULTS_ESPERA_ERROR; // si sale bien se corrige abajo
  try { const sec = await f(); if (n === 'Cults3D') cultsProximo = Date.now() + CULTS_CADA; console.log(`${n}: ${((Date.now() - t0) / 1000).toFixed(1)} s`); sec.buscado = new Date().toISOString(); sec.cuando ||= { hasta: 'instante' }; secciones.push(sec); } catch (e) { errores.push(n + ': ' + e.message); const p = previo && previo.secciones.find(s => s.id === IDS[n]); if (p) secciones.push({ ...p, viejo: true, error: e.message }); }
}
// 🎮 Partidas en Playgama (1/1/2027): playgama-juegos.json, en esta carpeta privada: { cuando, juegos: { nombre: { personas, dias: { fecha: partidas } } } }.
try { const g = JSON.parse(fs.readFileSync(DIR + 'playgama-juegos.json', 'utf8').replace(/^\uFEFF/, '')), c = new Date(new Date(g.cuando) - 3 * 3600e3).toISOString();
  for (const [n, j] of Object.entries(g.juegos || {})) { const D = j.dias || {}, F0 = Object.keys(D).sort()[0], serie = []; if (!F0) continue;
    for (let d = 29; d >= 0; d--) { const f = diaArg(d); if (f >= F0) serie.push({ fecha: f, n: D[f] || 0 }); }
    app(n).playgama = { personas: j.personas || 0, partidas: serie.reduce((t, x) => t + x.n, 0), sem: serie.slice(-7).reduce((t, x) => t + x.n, 0), hoy: D[hoyISO()] || 0, serie, cuando: c.slice(8, 10) + '/' + c.slice(5, 7) + ' a las ' + c.slice(11, 16) }; }
} catch (e) { if (e.code !== 'ENOENT') errores.push('Partidas de Playgama: ' + e.message); }
// Lo que dejó la publicidad web, sumado a cada app (ganWebHoy / ganWebSem / ganWebMes) y en qué redes está cada una.
for (const a of Object.values(APPS)) { delete a.ganWebHoy; delete a.ganWebSem; delete a.ganWebMes; delete a.redesWeb; }
for (const r of Object.values(PUBWEB)) {
  for (const n of r.apps) (app(n).redesWeb ||= []).push({ id: r.id, corto: r.corto });
  for (const n of r.despues) (app(n).redesWeb ||= []).push({ id: r.id, corto: r.corto, despues: true });
  for (const x of r.porApp || []) { const a = app(x.nombre); a.ganWebHoy = (a.ganWebHoy || 0) + x.hoy; a.ganWebSem = (a.ganWebSem || 0) + x.sem; a.ganWebMes = (a.ganWebMes || 0) + x.mes; }
}
for (const [n, f] of [['Conversión', () => conversion(secciones)], ['Rentabilidad', rentabilidad]]) { const id = n === 'Conversión' ? 'conversion' : 'rentabilidad'; if (FUENTE && !corre(id) && !['play', 'admob', 'adsense', 'playgamaad', 'clics'].includes(FUENTE)) { const p = previo && previo.secciones.find(s => s.id === id); if (p) { secciones.splice(1, 0, p); continue; } } try { const sec = await f(); sec.buscado = new Date().toISOString(); secciones.splice(1, 0, sec); } catch (e) { errores.push(n + ': ' + e.message); } }
// Historial diario para ver cómo crece cada número (se guarda el último valor de cada día, 90 días).
const hist = HIST, dia = hoyISO();
for (const s of secciones) for (const it of s.items) if (it.num != null && !it.sub) { const k = s.id + '|' + it.nombre; (hist[k] ||= {})[dia] = it.num; const ks = Object.keys(hist[k]).sort(); while (ks.length > 90) delete hist[k][ks.shift()]; }
// 🩺 Salud: lo que puede dejar una app sin plata sin que te enteres (hoy: aprobación de AdMob).
{
  const EST = { APPROVED: ['Anuncios OK', 'bien', 'AdMob la aprobó y muestra anuncios'], IN_REVIEW: ['En revisión', 'espera', 'AdMob la está revisando; mientras tanto puede no mostrar anuncios'], ACTION_REQUIRED: ['Sin anuncios', 'alerta', 'AdMob la rechazó: entrá al Centro de políticas de AdMob y pedí otra revisión'] };
  const enPlay = n => (F.play || []).some(p => p.nombre === n);
  if (SALUD_ADMOB) {
    const items = SALUD_ADMOB.filter(x => enPlay(x.nombre)).map(x => { let e = EST[x.estado] || [x.estado, 'espera', '']; if (APPS[x.nombre]?.noFigura && x.estado !== 'APPROVED') e = ['Sin anuncios todavía', 'espera', 'AdMob la aprueba cuando la app esté publicada en Play']; app(x.nombre).salud = { valor: e[0], estado: e[1], detalle: e[2] }; return { nombre: x.nombre, valor: e[0], estado: e[1], detalle: e[2], link: 'https://admob.google.com/v2/policycenter' }; });
    secciones.push({ id: 'salud', titulo: 'Salud de las apps', icono: '🩺', items, buscado: new Date().toISOString(), cuando: { hasta: 'instante', nota: 'aprobación de anuncios en AdMob' } });
  } else { const p = previo && previo.secciones.find(x => x.id === 'salud'); if (p) secciones.push(p); }
}
// Celus por día: el historial se rehace con lo que dice el contador (antes quedaban ceros falsos de cuando no contestaba).
for (const [n, sr] of Object.entries(secciones.find(s => s.id === 'viva')?.series || {})) { const h = (hist['viva|' + n] ||= {}); for (const x of sr) if (x.n != null) { if (x.n || h[x.fecha] != null) h[x.fecha] = x.n; } else delete h[x.fecha]; }
guardarPedidos();
// 🔵 PasaLED: cómo le va a la gente con los carteles Bluetooth (BETA). Los guarda vikingzone.app/pasaled-ble/ y acá se lee el resumen del disco.
try { const { execFileSync } = await import('child_process'); const m = JSON.parse(execFileSync('php', [TDIR + '../pasaled-ble/index.php', 'json'], { encoding: 'utf8', timeout: 20000, maxBuffer: 40e6 }));
  app('PasaLED').carteles = m.slice(0, 40).map(x => ({ modelo: x.modelo, compatible: x.compatible, bien: x.bien, mal: x.mal, no: x.no, ultimo: x.ultimo, informes: x.informes.slice(-5).reverse().map(i => ({ fecha: i.fecha, resultado: i.resultado, celu: i.celu, comentario: i.comentario, contacto: i.contacto, error: i.error })) }));
} catch (e) { console.log('Carteles Bluetooth: ' + e.message); }
const avisos = [];
{ const sg = secciones.find(x => x.id === 'sugerencias'); if (sg?.nuevas > 0) avisos.push(`💡 ${sg.nuevas} sugerencia${sg.nuevas > 1 ? 's' : ''} nueva${sg.nuevas > 1 ? 's' : ''} desde las apps`); }
for (const s of secciones) for (const it of s.items) if (it.estado === 'alerta') avisos.push(`${s.titulo}: ${it.nombre} — ${it.valor}`);
if (PLATA) { const prom = PLATA.serie.slice(6, 13).reduce((t, x) => t + x.gan, 0) / 7; if (prom > 0.05 && PLATA.ayer < prom * 0.5) avisos.push(`Ayer ganaste ${usd(PLATA.ayer)}, menos de la mitad de lo normal (${usd(prom)} por día).`); }
const descargas = secciones.find(s => s.id === 'play')?.items.reduce((t, it) => t + (it.num || 0), 0) ?? null;
if (descargas != null) (hist['total|descargas'] ||= {})[dia] = descargas;
if (PLATA) (hist['total|mes'] ||= {})[dia] = PLATA.mes;
for (const a of Object.values(APPS)) { if (a.instalaciones != null) (hist['app|' + a.nombre + '|ins'] ||= {})[dia] = a.instalaciones; if (a.ganMes != null || a.ganWebMes) (hist['app|' + a.nombre + '|gan'] ||= {})[dia] = (a.ganMes || 0) + (a.ganWebMes || 0); }
// ¿Anda el permiso del botón ↻? (solo se prueba, nunca se muestra)
let botonRefrescar = 'sin permiso cargado';
if (E.TABLERO_DISPARAR) { try { const r = await fetch('https://api.github.com/repos/ebogni/ebogni.github.io/actions/workflows/tablero.yml', { headers: { Authorization: 'Bearer ' + E.TABLERO_DISPARAR, Accept: 'application/vnd.github+json', 'User-Agent': 'tablero' } }); botonRefrescar = r.ok ? 'listo' : 'el permiso no sirve (' + r.status + ')'; } catch (e) { botonRefrescar = 'no se pudo probar'; } }
// ¿El mismo permiso sirve para largar la Promoción (repo apps-android)? Botón "Armar publicación" de cada app.
let botonPromo = 'sin permiso cargado';
if (E.TABLERO_DISPARAR) { try { const r = await fetch('https://api.github.com/repos/ebogni/apps-android/actions/workflows/promo.yml', { headers: { Authorization: 'Bearer ' + E.TABLERO_DISPARAR, Accept: 'application/vnd.github+json', 'User-Agent': 'tablero' } }); botonPromo = r.ok ? 'listo' : 'el permiso no llega a apps-android (' + r.status + ')'; } catch (e) { botonPromo = 'no se pudo probar'; } }
// ---------- Resumen de TODOS los ingresos (arriba de todo en el tablero), en dólares ----------
let cot = (previo && previo.ingresos && previo.ingresos.cotizacion) || null;
try { const r = await fetch('https://api.frankfurter.app/latest?from=EUR&to=USD'); const j = await r.json(); if (j.rates && j.rates.USD) cot = { EUR: j.rates.USD, fecha: j.date }; } catch (e) { }
const aUSD = (n, mon) => n == null ? null : mon === 'USD' ? n : cot && cot[mon] ? n * cot[mon] : null;
const fuentesPlata = [];
if (PLATA) fuentesPlata.push({ id: 'admob', nombre: 'AdMob (apps)', icono: '📱', mesUSD: PLATA.mes, hoyUSD: PLATA.hoy, cobrarUSD: PLATA.saldo, nota: PLATA.saldo != null ? `mínimo de cobro US$ ${PLATA.umbral}` : '' });
for (const r of Object.values(PUBWEB)) fuentesPlata.push({ id: r.id, nombre: r.nombre, icono: r.icono, mesUSD: r.mes || 0, hoyUSD: r.hoy || 0, cobrarUSD: r.saldo || 0, sinConectar: !r.conectado, nota: r.conectado ? (r.umbral ? `mínimo de cobro US$ ${r.umbral}` : '') : 'sin conectar' });
if (CULTS) fuentesPlata.push({ nombre: 'Cults3D (modelos 3D)', icono: '🧩', mes: CULTS.mes, mon: CULTS.mon, mesUSD: aUSD(CULTS.mes, CULTS.mon), cobrarUSD: aUSD(CULTS.disponible + CULTS.retenido, CULTS.mon), nota: `${CULTS.disponible.toFixed(2)} ${CULTS.mon} disponibles · ${CULTS.retenido.toFixed(2)} retenidos` });
for (const [k, n] of [['playgama', 'Playgama'], ['crazygames', 'CrazyGames'], ['y8', 'Y8']]) {
  const g = (F[k] || []).reduce((t, x) => t + (x.gananciaMesUSD || 0), 0), c = (F[k] || []).reduce((t, x) => t + (x.paraCobrarUSD || 0), 0);
  fuentesPlata.push({ nombre: n + ' (portal)', icono: '🎮', mesUSD: g, cobrarUSD: c, nota: (F[k] || []).some(x => x.gananciaMesUSD != null) ? 'cargado a mano' : 'todavía sin ingresos' });
}
const sumar = k => fuentesPlata.reduce((t, x) => t + (x[k] || 0), 0);
const INGRESOS = { mesUSD: sumar('mesUSD'), cobrarUSD: sumar('cobrarUSD'), fuentes: fuentesPlata, cotizacion: cot };
(hist['total|ingresos'] ||= {})[dia] = INGRESOS.mesUSD;
// Gestor de publicaciones (PC): deja publicaciones-pc.json en esta carpeta privada (PC\gestor\subir-estado.ps1). Va cifrado con el resto.
let PUBLI = null; try { PUBLI = JSON.parse(fs.readFileSync(DIR + 'publicaciones-pc.json', 'utf8')); } catch (e) { }
// 🖨️ Pedidos 3D (22/12/2026): los manda la PC (04 - Herramientas\Pedidos 3D) a esta carpeta privada. Van cifrados con el resto.
let PED3D = (previo && previo.pedidos3d) || null; try { PED3D = JSON.parse(fs.readFileSync(DIR + 'pedidos3d-pc.json', 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code !== 'ENOENT') errores.push('Pedidos 3D: ' + e.message); }
// Vistas de YouTube de cada publicación (16/12/2026): las de Facebook las trae la PC (gestor.py, campo fb_vistas).
if (PUBLI?.publicaciones?.length && E.YOUTUBE_KEY) {
  try {
    const ids = [...new Set(PUBLI.publicaciones.map(x => x.yt_id).filter(Boolean))];
    for (let i = 0; i < ids.length; i += 50) {
      const j = await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(i, i + 50).join(',')}&key=${E.YOUTUBE_KEY}`)).json();
      const st = Object.fromEntries((j.items || []).map(v => [v.id, v.statistics]));
      for (const x of PUBLI.publicaciones) if (st[x.yt_id]) { x.yt_vistas = +st[x.yt_id].viewCount || 0; x.yt_likes = +st[x.yt_id].likeCount || 0; }
    }
  } catch (e) { console.log('Vistas de YouTube: ' + e.message); }
}
if (PUBLI?.salud && PUBLI.salud.ok === false) for (const p of PUBLI.salud.problemas || []) avisos.push('Publicaciones: ' + p.que + ' → ' + p.arreglo);
{ const jp = (previo?.apps || []).find(x => x.juego)?.juego; if (jp?.versiones && !Object.values(APPS).some(a => a.juego)) app('Carrera en Miniatura').juego = jp; } // si esta vuelta no leyó los contadores
const datos = { v: 2, publicaciones: PUBLI, pedidos3d: PED3D, proyectos: F.proyectos || [], ingresos: INGRESOS, cults: CULTS, publicidadWeb: Object.values(PUBWEB), apps: Object.values(APPS).sort((a, b) => ((b.ganMes || 0) + (b.ganWebMes || 0)) - ((a.ganMes || 0) + (a.ganWebMes || 0)) || (b.instalaciones || b.descargasMin || 0) - (a.instalaciones || a.descargasMin || 0)), actualizado: new Date().toISOString(), plata: PLATA, descargas, avisos, secciones, errores, historial: hist, clicsCrudos: CRUDOS, disparar: E.TABLERO_DISPARAR || null, promoListo: botonPromo === 'listo', cultsProximo, cultsPCvisto };
fs.writeFileSync(SALIDA, JSON.stringify(await cifrar(K, datos)));
// PasaLED versión web: cuando la app aparece en Google Play, la página de descarga (pasaled/) pasa a mostrar el botón de Play.
try {
  // Si falta el archivo (pasó del 20/11 al 10/12/2026: la página quedó ofreciendo la versión vieja), se crea en vez de callarse.
  const EW = TDIR + '../pasaled/estado-web.json';
  let ew; try { ew = JSON.parse(fs.readFileSync(EW, 'utf8')); } catch (e) { ew = { enPlay: false, bloquear: false }; console.log('Faltaba pasaled/estado-web.json: lo creo.'); }
  if (!ew.enPlay) {
    const r = await fetch('https://play.google.com/store/apps/details?id=com.ebogni.pasaled&hl=es', { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (r.status === 200 && (await r.text()).includes('com.ebogni.pasaled')) { ew.enPlay = true; ew.enPlayDesde = new Date().toISOString(); fs.writeFileSync(EW, JSON.stringify(ew, null, 1)); console.log('PasaLED ya está en Play: la página de descarga pasa a Play.'); }
  }
} catch (e) { console.log('No pude revisar si PasaLED está en Play:', e.message); try { fs.writeFileSync(TDIR + 'pasaled-error.txt', new Date().toISOString() + ' ' + e.message); } catch (_) { } }
// Estado público (sin números): qué fuentes andan, para revisar fallas sin abrir el tablero.
fs.writeFileSync(TDIR + 'estado.json', JSON.stringify({ actualizado: datos.actualizado, botonRefrescar, botonPromo, fuentes: secciones.map(s => ({ fuente: s.titulo, estado: s.viejo ? 'error (muestra el dato anterior)' : s.items[0]?.nombre === 'Sin conectar' ? 'sin conectar' : 'ok', notas: s.items.filter(i => i.estado === 'espera' && i.nombre !== 'Sin conectar').map(i => i.nombre + ': ' + (i.detalle || i.valor)).concat(s.id === 'play' ? [`${s.items.filter(i => i.unidad === 'instalaciones').length} apps con instalaciones exactas`] : []) })), errores }, null, 1));
console.log('Listo:', secciones.map(s => s.titulo).join(', '), errores.length ? '| errores: ' + errores.join(' / ') : '');
