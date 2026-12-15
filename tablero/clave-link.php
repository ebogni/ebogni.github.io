<?php
// "🔑 Cambiar la clave del tablero" (15/12/2026): desde un dispositivo que ya entró (firmado con la llave actual del tablero)
// se arma un código de un solo uso (30 min) para nueva-clave.php. Sirve si se olvidó la clave pero algún celu o PC sigue adentro.
header('Content-Type: text/plain'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); exit('no'); }
$t = (string)($_POST['t'] ?? '');
if (!preg_match('/^\d{10,13}$/', $t) || abs(time() - intval(substr($t, 0, 10))) > 600) { http_response_code(400); exit('hora'); }
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) { http_response_code(500); exit('sin clave'); }
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
if (!hash_equals(hash_hmac('sha256', "clave|$t", $llave), strtolower((string)($_POST['firma'] ?? '')))) { http_response_code(403); exit('firma'); }
$cod = bin2hex(random_bytes(16));
file_put_contents("$base/.codigo-clave", $cod); chmod("$base/.codigo-clave", 0600);
echo $cod;
