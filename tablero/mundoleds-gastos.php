<?php
// Control de gastos de MundoLEDs en el tablero: guarda y devuelve las compras pagadas que falta anotar (las lee del ERP el plugin de Chrome).
// Leer y guardar va firmado con la llave del tablero, igual que mundoleds.php. Se guarda fuera de la web.
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$f = "$base/mundoleds-gastos.json";
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) { http_response_code(500); exit('{"error":"sin clave"}'); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); exit('{"error":"no"}'); }
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
$firma = strtolower((string)($_POST['firma'] ?? ''));
$accion = (string)($_POST['accion'] ?? '');
if ($accion === 'leer') {
  if (!hash_equals(hash_hmac('sha256', 'mundoleds-gastos|leer', $llave), $firma)) { http_response_code(403); exit('{"error":"firma"}'); }
  exit(@file_get_contents($f) ?: '{}');
}
if ($accion === 'guardar') {
  $json = (string)($_POST['datos'] ?? '');
  if (strlen($json) > 20000) { http_response_code(400); exit('{"error":"largo"}'); }
  if (!hash_equals(hash_hmac('sha256', "mundoleds-gastos|$json", $llave), $firma)) { http_response_code(403); exit('{"error":"firma"}'); }
  $d = json_decode($json, true);
  if (!is_array($d) || !is_array($d['pedidos'] ?? null)) { http_response_code(400); exit('{"error":"datos"}'); }
  $ok = file_put_contents($f, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
  if ($ok === false) { http_response_code(500); exit('{"error":"no pude guardar"}'); }
  exit('{"ok":1}');
}
http_response_code(400); echo '{"error":"accion"}';
