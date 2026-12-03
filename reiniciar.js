// Reinicia la cartera del gestor en la nube (flujo «Reiniciar cartera»).
//   node reiniciar.js <carpeta estado> <carpeta copias> --confirmar REINICIAR [--ordenes "AAPL 10; SAN.MC 5%"] [--lanes si|no]
// 1) guarda una copia completa de lo que hay (copias/reinicios/AAAA-MM-DD-HHMM, no se borra con la rotación de copias),
// 2) deja la cartera principal con el capital del mandato, sin posiciones, historial ni órdenes pendientes,
// 3) borra las carteras en paralelo (empiezan de nuevo con su propio capital),
// 4) guarda las órdenes iniciales en ordenes-iniciales.json: cada cartera las ejecuta una vez, en cuanto abra el mercado, antes de decidir nada.
// El marcador de aciertos, la calibración y el registro del experimento NO se tocan.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [estadoArg, copiasArg] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
try {
  if (opt('confirmar') !== 'REINICIAR') throw new Error('Falta la confirmación: escribe REINICIAR en el campo «confirmar».');
  if (!estadoArg || !copiasArg) throw new Error('Uso: node reiniciar.js <estado> <copias> --confirmar REINICIAR [--ordenes "..."] [--lanes si|no]');
  const estado = path.resolve(estadoArg), copias = path.resolve(copiasArg), data = path.join(estado, 'data');
  process.env.DATA_FILE = path.join(data, 'state.json'); // antes de importar el módulo de cartera
  const { parseOrders, INITIAL_ORDERS_FILE } = await import('./inicio.js');
  const orders = parseOrders(opt('ordenes', ''));
  const lanes = (opt('lanes', 'si') || 'si').toLowerCase() !== 'no';

  const stateFile = path.join(data, 'state.json');
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  const dir = path.join(copias, 'reinicios', stamp);
  const gz = (src, dst) => { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, zlib.gzipSync(fs.readFileSync(src), { level: 9 })); };
  let saved = 0;
  for (const f of ['state.json', 'scorecard.json']) { const src = path.join(data, f); if (fs.existsSync(src)) { gz(src, path.join(dir, f + '.gz')); saved++; } }
  const lanesDir = path.join(data, 'carteras');
  const laneFiles = fs.existsSync(lanesDir) ? fs.readdirSync(lanesDir).filter((f) => /^[a-z0-9-]+\.json$/.test(f)) : [];
  for (const f of laneFiles) { gz(path.join(lanesDir, f), path.join(dir, 'carteras', f + '.gz')); saved++; }
  if (!saved) console.log('::warning::No había estado previo que guardar.');
  console.log(`Copia previa al reinicio: reinicios/${stamp} (${saved} ficheros)`);

  const { resetPortfolio, getSummary, getInitialCash } = await import('./portfolio.js');
  resetPortfolio();
  for (const f of laneFiles) fs.rmSync(path.join(lanesDir, f), { force: true });
  fs.rmSync(INITIAL_ORDERS_FILE, { force: true });
  if (orders.length) {
    fs.writeFileSync(INITIAL_ORDERS_FILE, JSON.stringify({ id: new Date().toISOString(), t: Date.now(), orders, lanes }, null, 1));
  }
  const s = getSummary();
  console.log(`Cartera reiniciada: efectivo ${s.cash} US$ (capital ${getInitialCash()}), ${laneFiles.length} carteras paralelas borradas.`);
  console.log(orders.length ? `Órdenes iniciales (${lanes ? 'en todas las carteras' : 'solo en la principal'}), se ejecutan al abrir el mercado: ${orders.map((o) => o.symbol + ' ' + (o.pct != null ? o.pct + ' %' : o.shares)).join(', ')}` : 'Sin órdenes iniciales: el gestor decide desde cero.');
  process.exit(0);
} catch (e) { console.error('::error::' + e.message); process.exit(1); }
