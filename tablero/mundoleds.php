<?php
// Sección MundoLEDs del tablero: guarda y devuelve los enlaces del negocio (redes, web, Google Maps, WhatsApp).
// Leer y guardar va firmado con la llave del tablero (la misma con la que se abren los datos). Se guarda fuera de la web.
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$f = "$base/mundoleds.json";
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) { http_response_code(500); exit('{"error":"sin clave"}'); }
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
$firma = strtolower((string)($_POST['firma'] ?? ''));
$accion = (string)($_POST['accion'] ?? '');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); exit('{"error":"no"}'); }
if ($accion === 'leer') {
  if (!hash_equals(hash_hmac('sha256', 'mundoleds|leer', $llave), $firma)) { http_response_code(403); exit('{"error":"firma"}'); }
  exit(@file_get_contents($f) ?: '{}');
}
if ($accion === 'guardar') {
  $json = (string)($_POST['datos'] ?? '');
  if (strlen($json) > 8000) { http_response_code(400); exit('{"error":"largo"}'); }
  if (!hash_equals(hash_hmac('sha256', "mundoleds|$json", $llave), $firma)) { http_response_code(403); exit('{"error":"firma"}'); }
  $d = json_decode($json, true);
  if (!is_array($d)) { http_response_code(400); exit('{"error":"datos"}'); }
  $ok = [];
  foreach (['instagram','facebook','tiktok','youtube','web','maps','whatsapp','mercadolibre','otros'] as $k) $ok[$k] = trim(mb_substr((string)($d[$k] ?? ''), 0, 1500));
  $ok['actualizado'] = date('c');
  file_put_contents($f, json_encode($ok, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
  exit(json_encode(['ok' => 1, 'actualizado' => $ok['actualizado']]));
}
http_response_code(400); echo '{"error":"accion"}';
