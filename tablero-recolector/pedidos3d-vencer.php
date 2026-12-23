<?php
// Pedidos 3D: vence y da por caídos los presupuestos sin respuesta (Emanuel, 23/12/2026). Sin IA: lo corre ejecutar.sh una vez por hora.
// Día 7 desde que se mandó (o desde la última vez que el cliente contestó): vencido. Día 15: caído. `vence` y `cae` en el pedido mandan.
// No le escribe a nadie: deja el aviso en pedidos3d-avisos.json, que la PC pasa por Telegram y a la IA que siga el pedido.
if (PHP_SAPI !== 'cli') exit;
date_default_timezone_set('America/Argentina/Buenos_Aires');
$dir = $argv[1] ?? __DIR__; $ahora = isset($argv[2]) ? strtotime($argv[2]) : time();
$f = "$dir/pedidos3d-web.json"; $fa = "$dir/pedidos3d-avisos.json"; umask(077);
if (!is_file($f)) exit;
$lk = fopen("$f.lock", 'c'); flock($lk, LOCK_EX);
$s = json_decode(file_get_contents($f)); // como objetos: con arrays, los {} vacíos se guardarían como []
if (!is_object($s) || !isset($s->v) || !is_object($s->pedidos ?? null)) { echo "Pedidos 3D: no pude leer lo guardado\n"; exit(1); }
$nuevos = [];
foreach ($s->pedidos as $id => $p) {
  if (empty($p->enviado) || !preg_match('/Enviado|Pendiente/u', $p->est ?? '')) continue;
  $ref = max(strtotime($p->enviado), strtotime($p->contesto ?? '') ?: 0);
  $vence = strtotime($p->vence ?? '') ?: $ref + 7 * 86400; $cae = strtotime($p->cae ?? '') ?: $ref + 15 * 86400;
  $tipo = $ahora >= $cae ? 'caido' : ($ahora >= $vence && (strtotime($p->vencido ?? '') ?: 0) < $ref ? 'vencido' : '');
  if (!$tipo) continue;
  if ($tipo === 'caido') { $p->est = '❌ Caído / Rechazado'; $p->cayo = date('c', $ahora); } else $p->vencido = date('c', $ahora);
  $nuevos[] = ['id' => $id . '-' . $tipo . '-' . date('Ymd', $ref), 'tipo' => $tipo, 'pedido' => (string)$id, 'cliente' => $p->cli ?? '', 'que' => trim(($p->cant ?? '') . ' × ' . ($p->que ?? ''), ' ×'), 'cuando' => date('c', $ahora), 'cae' => date('c', $cae)];
}
if (!$nuevos) exit;
$s->v++;
$json = json_encode($s, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
$av = array_slice(array_merge(@json_decode(@file_get_contents($fa), true) ?: [], $nuevos), -200);
if (!$json || file_put_contents("$fa.tmp", json_encode($av, JSON_UNESCAPED_UNICODE)) === false) exit(1);
copy($f, "$f.anterior");
if (file_put_contents("$f.tmp", $json) !== strlen($json) || !rename("$f.tmp", $f) || !rename("$fa.tmp", $fa)) { echo "Pedidos 3D: no pude guardar\n"; exit(1); }
foreach ($nuevos as $n) echo "Pedidos 3D: {$n['tipo']} {$n['pedido']}\n";
