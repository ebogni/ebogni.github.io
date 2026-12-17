<?php
// La PC (Servidor\pedidos-tablero.ps1) saca de la cola el pedido que ya tomó: php ~/tablero-recolector/sacar-promo.php <app>
$f = __DIR__ . '/pedido-promo.json'; $app = $argv[1] ?? '';
$h = fopen($f, 'c+'); flock($h, LOCK_EX);
$p = json_decode(stream_get_contents($h) ?: '{}', true) ?: []; if (isset($p['app'])) $p = ['cola' => [$p]];
$c = array_values(array_filter($p['cola'] ?? [], fn($x) => $x['app'] !== $app));
ftruncate($h, 0); rewind($h); fwrite($h, json_encode(['cola' => $c])); flock($h, LOCK_UN);
echo 'quedan ' . count($c);
