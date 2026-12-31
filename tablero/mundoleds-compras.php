<?php
// Compras de MundoLEDs pedidas desde el tablero. El tablero deja el pedido y el plugin de Chrome de la PC lo trabaja (busca, compara, carga el ERP).
// Todo va firmado con la llave del tablero. Se guarda fuera de la web. 'poner' cambia solo los campos que llegan de ese pedido.
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) { http_response_code(500); exit('{"error":"sin clave"}'); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); exit('{"error":"no"}'); }
$accion = (string)($_POST['accion'] ?? ''); $json = (string)($_POST['datos'] ?? '');
if (strlen($json) > 60000) { http_response_code(400); exit('{"error":"largo"}'); }
$llave = hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true);
if (!hash_equals(hash_hmac('sha256', "mundoleds-compras|$accion|$json", $llave), strtolower((string)($_POST['firma'] ?? '')))) { http_response_code(403); exit('{"error":"firma"}'); }
$d = json_decode($json, true);
if (!is_array($d) || !in_array($accion, ['leer', 'latido', 'poner', 'borrar'], true)) { http_response_code(400); exit('{"error":"datos"}'); }
$h = fopen("$base/mundoleds-compras.json", 'c+'); if (!$h) { http_response_code(500); exit('{"error":"no pude abrir"}'); }
flock($h, LOCK_EX);
$t = json_decode(stream_get_contents($h) ?: '', true) ?: []; $t += ['items' => [], 'latido' => 0];
if ($accion === 'latido') {
  $t['latido'] = (int)(microtime(true) * 1000);
  // Si hay varias PC con el complemento, trabaja una sola; si deja de contestar 150 segundos, sigue otra. Así no se carga dos veces el mismo pedido.
  $pc = substr((string)($d['pc'] ?? ''), 0, 40);
  if ($pc !== '' && (($t['pc'] ?? '') === $pc || ($t['pcHasta'] ?? 0) < time())) { $t['pc'] = $pc; $t['pcHasta'] = time() + 150; }
}
if ($accion === 'poner' || $accion === 'borrar') {
  $id = (string)($d['id'] ?? ''); if (!preg_match('/^c\d{10,16}$/', $id)) { http_response_code(400); exit('{"error":"id"}'); }
  if ($accion === 'borrar') unset($t['items'][$id]);
  elseif (isset($t['items'][$id]) || isset($d['q'])) $t['items'][$id] = array_merge($t['items'][$id] ?? [], $d); // Un aviso tardío no revive un pedido quitado.
  uasort($t['items'], fn($a, $b) => ($b['creado'] ?? 0) <=> ($a['creado'] ?? 0)); $t['items'] = array_slice($t['items'], 0, 40, true);
}
if ($accion !== 'leer') { rewind($h); ftruncate($h, 0); fwrite($h, json_encode($t, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)); fflush($h); }
flock($h, LOCK_UN);
$t['complemento'] = trim((string)@file_get_contents("$base/mundoleds-complemento.version")); $t['items'] = (object)$t['items']; echo json_encode($t, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
