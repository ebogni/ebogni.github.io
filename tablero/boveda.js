// 🔐 Bóveda: todo se cifra y se descifra ACÁ (PBKDF2-SHA256 600.000 vueltas + AES-GCM 256). Al servidor va solo el paquete cifrado.
'use strict';
const $ = id => document.getElementById(id), te = new TextEncoder(), IT = 600000, MIN = 14;
const b64 = u => { let s = ''; for (const x of new Uint8Array(u)) s += String.fromCharCode(x); return btoa(s); };
const deb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = u => [...new Uint8Array(u)].map(x => x.toString(16).padStart(2, '0')).join('');
let K = null, sal = null, paquete = '', rev = '', claves = [], editando = null, reloj = null, relojMsg = null;
const PANELES = ['espera', 'sinTablero', 'crear', 'abrir', 'lista', 'editar'];
function panel(p) { PANELES.forEach(x => $(x).hidden = x !== p); $('cerrar').hidden = !K; }
function decir(t, mal) { const m = $('msg'); m.textContent = t; m.className = mal ? 'mal' : ''; m.hidden = false; clearTimeout(relojMsg); relojMsg = setTimeout(() => m.hidden = true, mal ? 9000 : 3500); }
async function pedir(que, datos = '') {
  const g = localStorage.getItem('tablero-k'); if (!g) throw new Error('Primero entrá al tablero');
  const t = String(Math.floor(Date.now() / 1000)), r0 = que === 'guardar' ? rev : '';
  const mk = await crypto.subtle.importKey('raw', deb64(g), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const firma = hex(await crypto.subtle.sign('HMAC', mk, te.encode(`boveda|${que}|${t}|${r0}|` + hex(await crypto.subtle.digest('SHA-256', te.encode(datos))))));
  const r = await fetch('boveda.php', { method: 'POST', cache: 'no-store', body: new URLSearchParams({ que, t, rev: r0, datos, firma }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(r.status === 403 ? 'La llave del tablero de este dispositivo ya no sirve: salí del tablero y volvé a entrar' : j.error || 'El servidor dijo ' + r.status); e.codigo = r.status; throw e; }
  return j;
}
async function derivar(frase, s, it) {
  const base = await crypto.subtle.importKey('raw', te.encode(frase.normalize('NFKC').trim()), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: it, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function guardar(nuevas) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const d = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, K, te.encode(JSON.stringify(nuevas)));
  const p = JSON.stringify({ v: 1, it: IT, sal: b64(sal), iv: b64(iv), d: b64(d) });
  const j = await pedir('guardar', p); rev = j.rev; paquete = p; claves = nuevas;
}
function cerrar() { K = null; claves = []; editando = null; $('items').textContent = ''; ['f0', 'f1', 'f2', 'eN', 'eU', 'eC', 'eO'].forEach(x => $(x).value = ''); clearTimeout(reloj); iniciar(); }
function vivo() { if (!K) return; clearTimeout(reloj); reloj = setTimeout(cerrar, 5 * 60000); }
['click', 'keydown', 'touchstart'].forEach(e => document.addEventListener(e, vivo, { passive: true }));
addEventListener('pagehide', () => { K = null; claves = []; $('items').textContent = ''; });
addEventListener('pageshow', e => { if (e.persisted) cerrar(); });
function el(tag, txt, cls) { const x = document.createElement(tag); if (txt) x.textContent = txt; if (cls) x.className = cls; return x; }
function boton(txt, fn, cls) { const b = el('button', txt, cls); b.type = 'button'; b.onclick = () => fn(b); return b; }
function pintar() {
  const c = $('items'); c.textContent = '';
  if (!claves.length) c.append(el('p', 'Todavía no guardaste ninguna clave.'));
  [...claves].sort((a, b) => (a.c ? 1 : 0) - (b.c ? 1 : 0) || a.n.localeCompare(b.n, 'es')).forEach(k => {
    const d = el('section', '', 'card it'); d.append(el('b', k.n));
    if (k.u) d.append(el('small', 'Usuario: ' + k.u));
    if (k.o) d.append(el('small', k.o));
    if (!k.c) d.append(el('small', 'Falta cargarla', 'falta'));
    const v = el('div', '', 'val'); v.hidden = true; if (k.c) d.append(v);
    const b = el('div', '', 'bots');
    if (k.c) {
      b.append(boton('👁 Ver', x => { v.hidden = !v.hidden; v.textContent = v.hidden ? '' : k.c; x.textContent = v.hidden ? '👁 Ver' : 'Ocultar'; }));
      b.append(boton('Copiar', async () => { try { await navigator.clipboard.writeText(k.c); decir('Clave copiada'); } catch (e) { decir('No pude copiar: tocá Ver y copiala a mano', true); } }));
    }
    b.append(boton(k.c ? 'Editar' : 'Cargar la clave', () => abrirEditor(k), k.c ? '' : 'si')); d.append(b); c.append(d);
  });
  panel('lista');
}
function abrirEditor(k) {
  editando = k; $('edTit').textContent = k ? 'Editar' : 'Agregar una clave';
  $('eN').value = k ? k.n : ''; $('eU').value = k ? k.u : ''; $('eC').value = k ? k.c : ''; $('eO').value = k ? k.o : '';
  $('bor').hidden = !k; $('bor').textContent = 'Borrar'; panel('editar'); (k ? $('eC') : $('eN')).focus(); scrollTo(0, 0);
}
function inventar() { // 16 caracteres sin los que se confunden (0 y O, 1 y l), en grupos de 4 para tipearla fácil
  const L = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = '';
  while (s.length < 16) { const x = crypto.getRandomValues(new Uint8Array(1))[0]; if (x < 248) s += L[x % 31]; }
  return s.match(/.{4}/g).join('-');
}
async function ocupado(b, fn) { const t = b.textContent; b.disabled = true; b.textContent = 'Un momento…'; try { await fn(); } catch (e) { decir(e.message || 'No se pudo', true); } finally { b.disabled = false; b.textContent = t; } }
$('nueva').onclick = () => abrirEditor(null); $('can').onclick = pintar; $('cerrar').onclick = cerrar; $('gen').onclick = () => { $('eC').value = inventar(); };
$('gua').onclick = () => ocupado($('gua'), async () => {
  const n = $('eN').value.trim(); if (!n) { $('eN').focus(); throw new Error('Poné de qué es la clave'); }
  const k = { id: editando ? editando.id : hex(crypto.getRandomValues(new Uint8Array(8))), n, u: $('eU').value.trim(), c: $('eC').value, o: $('eO').value.trim(), t: new Date().toISOString() };
  await guardar(editando ? claves.map(x => x.id === k.id ? k : x) : [...claves, k]); pintar(); decir('Guardada');
});
$('bor').onclick = () => { if ($('bor').textContent === 'Borrar') { $('bor').textContent = '¿Seguro? Tocá otra vez'; return; }
  ocupado($('bor'), async () => { await guardar(claves.filter(x => x.id !== editando.id)); pintar(); decir('Borrada'); }); };
$('verF').onclick = () => ['f1', 'f2'].forEach(x => $(x).classList.toggle('oculta')); $('verF0').onclick = () => $('f0').classList.toggle('oculta');
$('bCrear').onclick = () => ocupado($('bCrear'), async () => {
  const a = $('f1').value.normalize('NFKC').trim(), b = $('f2').value.normalize('NFKC').trim();
  if (a.length < MIN) throw new Error(`La frase tiene que tener al menos ${MIN} letras: probá con 4 palabras`);
  if (a !== b) throw new Error('Las dos frases no son iguales');
  sal = crypto.getRandomValues(new Uint8Array(16)); K = await derivar(a, sal, IT);
  const base = (n, u, o) => ({ id: hex(crypto.getRandomValues(new Uint8Array(8))), n, u, c: '', o, t: new Date().toISOString() });
  try { await guardar([base('Exhale · Windows de la mini PC', 'USUARIO', 'Servidor del centro'), base('Exhale · RustDesk de la mini PC', '', 'Para ver la pantalla a distancia')]); }
  catch (e) { K = null; throw e; }
  $('f1').value = $('f2').value = ''; vivo(); pintar(); decir('Bóveda creada');
});
$('bAbrir').onclick = () => ocupado($('bAbrir'), async () => {
  const p = JSON.parse(paquete); sal = deb64(p.sal); const k = await derivar($('f0').value, sal, p.it); let t;
  try { t = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deb64(p.iv) }, k, deb64(p.d)); } catch (e) { throw new Error('Esa no es la frase'); }
  claves = JSON.parse(new TextDecoder().decode(t)); K = k; $('f0').value = ''; vivo(); pintar();
});
$('f0').onkeydown = e => { if (e.key === 'Enter') $('bAbrir').click(); }; $('f2').onkeydown = e => { if (e.key === 'Enter') $('bCrear').click(); };
async function iniciar() {
  panel('espera'); if (window.top !== window.self) return;
  let g = null; try { g = localStorage.getItem('tablero-k'); } catch (e) {}
  if (!g) { panel('sinTablero'); return; }
  try { const j = await pedir('leer'); paquete = j.datos; rev = j.rev; panel(paquete ? 'abrir' : 'crear'); $(paquete ? 'f0' : 'f1').focus(); }
  catch (e) { if (e.codigo === 403) panel('sinTablero'); else $('espera').firstChild.textContent = 'No pude abrir la bóveda: recargá la página.'; decir(e.message, true); }
}
iniciar();
