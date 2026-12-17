<?php
// Botón "📣 Armar publicación" del tablero: deja el pedido para la PC de Emanuel (que arma y manda la promoción).
// Solo se acepta firmado con la llave del tablero. La PC pregunta ?hay=1 cada minuto, lo retira por SSH y avisa en estado-promo.json.
header('Content-Type: text/plain'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$f = "$base/pedido-promo.json";
// Cola (16/12/2026): antes había un solo lugar y cada pedido pisaba al anterior (se perdían Bocón y Buraco si después pedía otra).
function cola($f) { $p = @json_decode(@file_get_contents($f), true) ?: []; if (isset($p['app'])) $p = ['cola' => [$p]]; return $p['cola'] ?? []; }
if (isset($_GET['hay'])) { $c = cola($f); exit($c ? $c[0]['app'] : ''); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); exit('no'); }
$app = (string)($_POST['app'] ?? '');
if (!preg_match('/^[a-z]{3,20}$/', $app)) { http_response_code(400); exit('app'); }
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) { http_response_code(500); exit('sin clave'); }
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
if (!hash_equals(hash_hmac('sha256', "promo|$app", $llave), strtolower((string)($_POST['firma'] ?? '')))) { http_response_code(403); exit('firma'); }
$h = fopen($f, 'c+'); flock($h, LOCK_EX); $c = cola($f);
if (!in_array($app, array_column($c, 'app'), true)) $c[] = ['app' => $app, 'cuando' => date('c')];
ftruncate($h, 0); rewind($h); fwrite($h, json_encode(['cola' => $c])); flock($h, LOCK_UN); fclose($h);
file_put_contents(__DIR__ . '/estado-promo.json', json_encode(['estado' => 'pedido', 'app' => $app, 'cuando' => time()]));
echo 'ok ' . count($c);
