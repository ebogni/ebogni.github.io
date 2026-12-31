<?php
// Complemento de Chrome "MercadoLibre A MundoLeds ERP", para bajarlo desde otra PC. Lo sube solo la PC que ya lo tiene, si su versión es más nueva.
// Va firmado con la llave del tablero y se guarda fuera de la web: tiene direcciones del ERP, así que no va en el repositorio público.
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) { http_response_code(500); exit('{"error":"sin clave"}'); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); exit('{"error":"no"}'); }
$accion = (string)($_POST['accion'] ?? ''); $json = (string)($_POST['datos'] ?? '');
if (strlen($json) > 500000) { http_response_code(400); exit('{"error":"largo"}'); }
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
if (!hash_equals(hash_hmac('sha256', "mundoleds-complemento|$accion|$json", $llave), strtolower((string)($_POST['firma'] ?? '')))) { http_response_code(403); exit('{"error":"firma"}'); }
$archivo = "$base/mundoleds-complemento.json"; $marca = "$base/mundoleds-complemento.version";
if ($accion === 'leer') { if (!is_file($archivo)) { http_response_code(404); exit('{"error":"todavía no está"}'); } readfile($archivo); exit; }
$d = json_decode($json, true); $v = (string)($d['version'] ?? '');
if ($accion !== 'guardar' || !preg_match('/^\d+(\.\d+){1,3}$/', $v) || !is_array($d['archivos'] ?? null) || !isset($d['archivos']['manifest.json']) || count($d['archivos']) > 30) { http_response_code(400); exit('{"error":"datos"}'); }
foreach ($d['archivos'] as $n => $t) if (!preg_match('/^[A-Za-z0-9_-]+\.(js|json|txt)$/', (string)$n) || !is_string($t)) { http_response_code(400); exit('{"error":"archivo"}'); }
$ya = trim((string)@file_get_contents($marca));
if ($ya !== '' && version_compare($v, $ya, '<=')) exit(json_encode(['version' => $ya]));
$t = "$archivo.tmp"; file_put_contents($t, json_encode(['version' => $v, 'archivos' => $d['archivos']], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX); rename($t, $archivo); file_put_contents($marca, $v, LOCK_EX);
echo json_encode(['version' => $v]);
