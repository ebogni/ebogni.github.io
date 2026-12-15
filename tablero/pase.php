<?php
// Un solo login (15/12/2026): desde el tablero (ya adentro) se entra a las otras páginas de Emanuel sin su clave propia.
// El tablero manda un pase firmado con su llave; acá se verifica y se deja la sesión de esa página, y se la abre.
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$web = dirname(__DIR__);
$app = (string)($_POST['app'] ?? ''); $t = (string)($_POST['t'] ?? '');
function no($m, $c = 403) { http_response_code($c); header('Content-Type: text/plain; charset=utf-8'); exit($m); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') no('no', 405);
if (!preg_match('/^[a-z]{3,20}$/', $app) || !preg_match('/^\d{10}$/', $t) || abs(time() - intval($t)) > 300) no('pase vencido', 400);
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) no('sin clave', 500);
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
if (!hash_equals(hash_hmac('sha256', "pase|$app|$t", $llave), strtolower((string)($_POST['firma'] ?? '')))) no('firma');
if ($app === 'mundoled') { // Generador de videos de MundoLED: misma cookie que deja su propio login (api.php)
  require "$web/MundoLED/config.php";
  setcookie('mlk', hash_hmac('sha256', 'mundoled-sesion', CLAVE_HASH), ['expires' => time() + 3 * 365 * 86400, 'path' => '/MundoLED/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
  header('Location: /MundoLED/', true, 303); exit;
}
no('app desconocida', 400);
