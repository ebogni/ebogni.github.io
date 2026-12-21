<?php
// 🔗 Conectar las redes de publicidad web al tablero (21/12/2026): Playgama Ad y AdSense.
// 1) El tablero manda un pedido firmado con su llave → se va a la página de permiso de esa red (Emanuel acepta ahí).
// 2) La red vuelve acá con un código de un solo uso → se cambia por el permiso y se guarda fuera de la web (permiso-<red>.json).
header('Cache-Control: no-store'); header('Referrer-Policy: no-referrer'); header('X-Frame-Options: DENY');
const VUELTA = 'https://vikingzone.app/tablero/conectar.php';
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
function pagina($t, $m, $c = 200) {
  http_response_code($c); header('Content-Type: text/html; charset=utf-8'); $t = htmlspecialchars($t); $m = htmlspecialchars($m);
  exit("<!doctype html><html lang=es><meta name=viewport content='width=device-width'><title>$t</title><body style='background:#12141b;color:#eef0f6;font:18px system-ui;text-align:center;padding:15vh 20px'><h1>$t</h1><p>$m</p><p><a style='color:#ffc53d' href='./'>Volver al tablero</a></p>");
}
$env = [];
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^([A-Z_]+)="?([^"\r\n]*)"?/', $l, $m)) $env[$m[1]] = stripcslashes($m[2]);
if (empty($env['TABLERO_CLAVE'])) pagina('No se pudo', 'Falta la clave del tablero en el servidor.', 500);
$fuentes = json_decode(preg_replace('/^\xEF\xBB\xBF/', '', (string)@file_get_contents("$base/fuentes.json")), true) ?: [];
$googleId = ($env['GOOGLE_CLIENT_ID'] ?? '') ?: ($fuentes['admob']['clientId'] ?? '');
$REDES = [
  'playgamaad' => ['nombre' => 'Playgama Ad', 'permiso' => 'https://ads.playgama.com/oauth/authorize', 'token' => 'https://ads.playgama.com/oauth/token', 'cliente' => '', 'extra' => ['scope' => 'mcp', 'resource' => 'https://ads.playgama.com/mcp'], 'canje' => ['resource' => 'https://ads.playgama.com/mcp']],
  // AdSense: permiso de solo lectura, aparte del de AdMob (así no se toca el que ya anda).
  'adsense' => ['nombre' => 'AdSense', 'permiso' => 'https://accounts.google.com/o/oauth2/v2/auth', 'token' => 'https://oauth2.googleapis.com/token', 'cliente' => $googleId, 'extra' => ['scope' => 'https://www.googleapis.com/auth/adsense.readonly', 'access_type' => 'offline', 'prompt' => 'consent', 'login_hint' => 'ebogni@gmail.com'], 'canje' => ['client_secret' => $env['GOOGLE_CLIENT_SECRET'] ?? '']],
];
$url64 = fn($b) => rtrim(strtr(base64_encode($b), '+/', '-_'), '=');
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $red = (string)($_POST['red'] ?? ''); $t = (string)($_POST['t'] ?? '');
  if (!isset($REDES[$red]) || !preg_match('/^\d{10}$/', $t) || abs(time() - intval($t)) > 300) pagina('No se pudo', 'El pedido venció. Volvé al tablero y tocá Conectar de nuevo.', 400);
  $llave = hash_pbkdf2('sha256', $env['TABLERO_CLAVE'], 'vikingzone-tablero-v1', 250000, 32, true);
  if (!hash_equals(hash_hmac('sha256', "conectar|$red|$t", $llave), strtolower((string)($_POST['firma'] ?? '')))) pagina('No se pudo', 'El pedido no salió del tablero.', 403);
  // Playgama no acepta la ficha fija (cliente-playgama.json): el tablero se anota como cliente recién cuando Emanuel toca Conectar.
  if ($red === 'playgamaad') {
    $ficha = @file_get_contents(__DIR__ . '/cliente-playgama.json'); $d = json_decode((string)$ficha, true) ?: []; unset($d['client_id']);
    $x = stream_context_create(['http' => ['method' => 'POST', 'timeout' => 20, 'ignore_errors' => true, 'header' => "Content-Type: application/json\r\nAccept: application/json", 'content' => json_encode($d, JSON_UNESCAPED_SLASHES)]]);
    $a = json_decode((string)@file_get_contents('https://ads.playgama.com/oauth/register', false, $x), true) ?: [];
    if (empty($a['client_id'])) pagina('No se pudo', 'Playgama no aceptó al tablero (' . substr(preg_replace('/[^\w ]/', '', (string)($a['error'] ?? 'sin respuesta')), 0, 60) . ').', 502);
    $REDES[$red]['cliente'] = $a['client_id'];
  }
  $estado = bin2hex(random_bytes(16)); $ver = $url64(random_bytes(48));
  file_put_contents("$base/.conectar.json", json_encode(['red' => $red, 'estado' => $estado, 'ver' => $ver, 'cliente' => $REDES[$red]['cliente'], 'hasta' => time() + 900])); chmod("$base/.conectar.json", 0600);
  setcookie('vzc', $estado, ['expires' => time() + 900, 'path' => '/tablero/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
  $q = ['response_type' => 'code', 'client_id' => $REDES[$red]['cliente'], 'redirect_uri' => VUELTA, 'state' => $estado, 'code_challenge' => $url64(hash('sha256', $ver, true)), 'code_challenge_method' => 'S256'] + $REDES[$red]['extra'];
  header('Location: ' . $REDES[$red]['permiso'] . '?' . http_build_query($q), true, 303); exit;
}
$g = json_decode((string)@file_get_contents("$base/.conectar.json"), true) ?: [];
$estado = (string)($_GET['state'] ?? '');
if (!$g || $g['hasta'] < time() || !hash_equals($g['estado'], $estado) || !hash_equals($g['estado'], (string)($_COOKIE['vzc'] ?? ''))) pagina('No se pudo', 'El pedido venció. Volvé al tablero y tocá Conectar de nuevo.', 400);
@unlink("$base/.conectar.json"); $r = $REDES[$g['red']]; $r['cliente'] = $g['cliente'];
if (isset($_GET['error'])) pagina('No se conectó', $r['nombre'] . ' no dio el permiso (' . substr(preg_replace('/[^\w ]/', '', (string)$_GET['error']), 0, 60) . ').', 400);
if ($g['red'] === 'playgamaad' && isset($_GET['iss']) && $_GET['iss'] !== 'https://ads.playgama.com') pagina('No se pudo', 'La respuesta no vino de Playgama.', 400);
$ctx = stream_context_create(['http' => ['method' => 'POST', 'timeout' => 20, 'ignore_errors' => true, 'header' => "Content-Type: application/x-www-form-urlencoded\r\nAccept: application/json",
  'content' => http_build_query(['grant_type' => 'authorization_code', 'code' => (string)($_GET['code'] ?? ''), 'redirect_uri' => VUELTA, 'client_id' => $r['cliente'], 'code_verifier' => $g['ver']] + $r['canje'])]]);
$j = json_decode((string)@file_get_contents($r['token'], false, $ctx), true) ?: [];
if (empty($j['access_token']) || ($g['red'] === 'adsense' && empty($j['refresh_token']))) pagina('No se pudo', $r['nombre'] . ' no entregó el permiso (' . substr(preg_replace('/[^\w ]/', '', (string)($j['error'] ?? 'sin respuesta')), 0, 60) . ').', 502);
$p = ['refresh' => $j['refresh_token'] ?? '', 'acceso' => $j['access_token'], 'vence' => (time() + intval($j['expires_in'] ?? 3600)) * 1000, 'cliente' => $r['cliente'], 'fecha' => date('c')];
$f = "$base/permiso-{$g['red']}.json"; file_put_contents($f, json_encode($p)); chmod($f, 0600);
@file_put_contents("$base/refrescar.pedido", $g['red']);
pagina('✓ ' . $r['nombre'] . ' conectada', 'En 1 o 2 minutos el tablero ya la muestra en Ganancias.');
