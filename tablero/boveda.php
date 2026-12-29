<?php
// 🔐 Bóveda de claves de Emanuel (29/12/2026). Guarda UN paquete ya cifrado en el navegador con su frase maestra:
// la frase nunca llega al servidor, así que acá (ni en Hostinger) se puede leer nada.
// Leer y guardar exigen además la firma con la llave del tablero (la misma de hecho.php) y la hora, para que no se pueda repetir un pedido viejo.
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff');
function sale($x, $c = 200) { http_response_code($c); exit(json_encode($x)); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') sale(['error' => 'No'], 405);
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$f = "$base/boveda.json"; $copias = "$base/boveda-copias";
$que = (string)($_POST['que'] ?? ''); $t = (string)($_POST['t'] ?? ''); $datos = (string)($_POST['datos'] ?? ''); $rev = (string)($_POST['rev'] ?? '');
if (!in_array($que, ['leer', 'guardar'], true) || !ctype_digit($t) || abs(time() - (int)$t) > 600) sale(['error' => 'La hora de este dispositivo no coincide con la del servidor'], 400);
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) sale(['error' => 'Falta la clave del tablero en el servidor'], 500);
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
$firma = hash_hmac('sha256', "boveda|$que|$t|$rev|" . hash('sha256', $datos), $llave);
if (!hash_equals($firma, strtolower((string)($_POST['firma'] ?? '')))) { sleep(1); sale(['error' => 'Firma'], 403); }
$lock = fopen("$base/boveda.lock", 'c'); flock($lock, LOCK_EX);
$hoy = is_file($f) ? file_get_contents($f) : '';
$revHoy = $hoy === '' ? '' : hash('sha256', $hoy);
if ($que === 'leer') sale(['datos' => $hoy, 'rev' => $revHoy]);
$j = json_decode($datos, true);
if (strlen($datos) > 300000 || !is_array($j) || ($j['v'] ?? 0) !== 1 || ($j['it'] ?? 0) < 600000) sale(['error' => 'Datos'], 400);
foreach (['sal', 'iv', 'd'] as $c) if (!preg_match('#^[A-Za-z0-9+/]+=*$#', (string)($j[$c] ?? ''))) sale(['error' => 'Datos'], 400);
if ($rev !== $revHoy) sale(['error' => 'La bóveda cambió desde otro dispositivo. Cerrala y volvé a abrirla.'], 409);
if ($hoy !== '') { // Se guardan las últimas 30 versiones (también cifradas)
  if (!is_dir($copias)) mkdir($copias, 0700);
  file_put_contents("$copias/" . date('Ymd-His') . '-' . substr($revHoy, 0, 8) . '.json', $hoy);
  $v = glob("$copias/*.json"); sort($v); foreach (array_slice($v, 0, -30) as $x) unlink($x);
}
$tmp = "$f.tmp";
if (file_put_contents($tmp, $datos) !== strlen($datos)) sale(['error' => 'No se pudo guardar'], 500);
chmod($tmp, 0600);
if (!rename($tmp, $f)) sale(['error' => 'No se pudo guardar'], 500);
sale(['ok' => 1, 'rev' => hash('sha256', $datos)]);
