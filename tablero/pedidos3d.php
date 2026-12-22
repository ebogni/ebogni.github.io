<?php
// Pedidos 3D del tablero (22/12/2026): guarda los pedidos nuevos y los cambios de estado. Leer y guardar va firmado con la llave del tablero.
// Se guarda fuera de la web (~/tablero-recolector/pedidos3d-web.json). La PC lo baja y pasa los estados al Gestor 3D.
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$f = "$base/pedidos3d-web.json";
$sale = function ($n, $m) { http_response_code($n); exit(json_encode(['error' => $m])); };
if ($_SERVER['REQUEST_METHOD'] !== 'POST') $sale(405, 'no');
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) $sale(500, 'sin clave');
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
$firma = strtolower((string)($_POST['firma'] ?? '')); $accion = (string)($_POST['accion'] ?? '');
$vale = function ($t) use ($llave, $firma) { return hash_equals(hash_hmac('sha256', $t, $llave), $firma); };
umask(077);
if ($accion === 'leer') {
  if (!$vale('pedidos3d|leer')) $sale(403, 'firma');
  exit(@file_get_contents($f) ?: '{"v":0,"estados":{},"pedidos":{}}');
}
if ($accion === 'guardar') {
  $json = (string)($_POST['datos'] ?? '');
  if (strlen($json) > 400000) $sale(400, 'largo');
  if (!$vale("pedidos3d|$json")) $sale(403, 'firma');
  $d = json_decode($json, true);
  if (!is_array($d) || !isset($d['v']) || !is_array($d['estados'] ?? null) || !is_array($d['pedidos'] ?? null)) $sale(400, 'datos');
  $lk = fopen("$f.lock", 'c'); flock($lk, LOCK_EX);
  $act = is_file($f) ? json_decode(file_get_contents($f), true) : ['v' => 0];
  if (!is_array($act)) $sale(500, 'lo guardado no se puede leer');
  if ((int)$d['v'] !== (int)($act['v'] ?? 0) + 1) $sale(409, 'version'); // otro aparato guardó antes: la página vuelve a leer y reintenta
  if (is_file($f)) copy($f, "$f.anterior");
  if (file_put_contents("$f.tmp", $json) !== strlen($json) || !rename("$f.tmp", $f)) $sale(500, 'no se pudo guardar');
  exit('{"ok":1}');
}
$sale(400, 'accion');
