<?php
// Entrar al tablero con Google (15/12/2026): Google confirma quién es; si es una cuenta de Emanuel, se le da la llave del tablero.
// Cliente de Google: el mismo de las apps web de vikingzone.app (¡Bocón!). Solo estas cuentas pueden entrar:
const CUENTAS = ['ebogni@gmail.com', 'vikingzone3d@gmail.com'];
const CLIENTE = '342137547523-hfanug96mvpkiccharjlka3ua55s0cbl.apps.googleusercontent.com';
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
function sale($x, $c = 200) { http_response_code($c); exit(json_encode($x)); }
if ($_SERVER['REQUEST_METHOD'] !== 'POST') sale(['error' => 'no'], 405);
$cred = (string)($_POST['credential'] ?? '');
if (!preg_match('/^[\w\-]+\.[\w\-]+\.[\w\-]+$/', $cred)) sale(['error' => 'Falta el aviso de Google'], 400);
$ctx = stream_context_create(['http' => ['timeout' => 10, 'ignore_errors' => true]]);
$r = @file_get_contents('https://oauth2.googleapis.com/tokeninfo?id_token=' . urlencode($cred), false, $ctx);
$j = $r ? json_decode($r, true) : null;
if (!$j || isset($j['error_description']) || !isset($j['aud'])) sale(['error' => 'Google no lo confirmó'], 403);
$mail = strtolower($j['email'] ?? '');
$verificado = in_array($j['email_verified'] ?? '', ['true', true], true);
if ($j['aud'] !== CLIENTE || !in_array($j['iss'] ?? '', ['accounts.google.com', 'https://accounts.google.com'], true) || !$verificado || intval($j['exp'] ?? 0) < time()) sale(['error' => 'Google no lo confirmó'], 403);
if (!in_array($mail, CUENTAS, true)) { sleep(1); sale(['error' => "La cuenta $mail no tiene permiso"], 403); }
$base = explode('/domains/', __DIR__)[0] . '/tablero-recolector';
$clave = '';
foreach (@file("$base/.env") ?: [] as $l) if (preg_match('/^TABLERO_CLAVE="?([^"\r\n]*)"?/', $l, $m)) $clave = stripcslashes($m[1]);
if (!$clave) sale(['error' => 'sin clave'], 500);
sale(['llave' => base64_encode(hash_pbkdf2('sha256', $clave, 'vikingzone-tablero-v1', 250000, 32, true)), 'cuenta' => $mail]);
