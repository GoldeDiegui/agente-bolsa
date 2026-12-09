import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const dir = tmpDir();
const estado = path.join(dir, 'estado'), copias = path.join(dir, 'copias'), data = path.join(estado, 'data');
fs.mkdirSync(path.join(data, 'carteras'), { recursive: true }); fs.mkdirSync(copias, { recursive: true });
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const run = (args) => execFileSync('node', args, { cwd: root, env: { ...process.env, DATA_FILE: path.join(data, 'state.json'), SITE_DIR: path.join(dir, 'site') }, encoding: 'utf8' });

// estado «previo» con contenido reconocible: una cartera principal con una orden y otra paralela
const principal = { cash: 12345, positions: {}, orders: [{ id: 1, symbol: 'TEST', side: 'buy', shares: 1, price: 1, t: 1, reason: 'previo' }], events: [], startT: 1, initialCash: 100000 };
fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify(principal));
fs.writeFileSync(path.join(data, 'carteras', 'prudente.json'), JSON.stringify({ ...principal, cash: 999 }));
fs.writeFileSync(path.join(data, 'scorecard.json'), JSON.stringify({ a: 1 }));
const antes = ['state.json', 'scorecard.json', 'carteras/prudente.json'].map((f) => sha(path.join(data, f)));

test('reiniciar exige la palabra de confirmación', () => {
  assert.throws(() => run(['reiniciar.js', estado, copias]), /confirmaci|Command failed/);
});
test('órdenes iniciales mal escritas no destruyen nada', () => {
  assert.throws(() => run(['reiniciar.js', estado, copias, '--confirmar', 'REINICIAR', '--ordenes', 'AAPL diez']));
  assert.equal(sha(path.join(data, 'state.json')), antes[0]);
});
test('reinicio: guarda copia previa, deja el efectivo inicial y borra las carteras paralelas', () => {
  run(['reiniciar.js', estado, copias, '--confirmar', 'REINICIAR', '--ordenes', 'AAPL 3', '--lanes', 'si']);
  const nuevo = JSON.parse(fs.readFileSync(path.join(data, 'state.json'), 'utf8'));
  assert.equal(nuevo.orders.length, 0);
  assert.equal(nuevo.cash, 100000);
  assert.equal(fs.existsSync(path.join(data, 'carteras', 'prudente.json')), false);
  assert.ok(fs.existsSync(path.join(data, 'ordenes-iniciales.json')));
  assert.equal(fs.readdirSync(path.join(copias, 'reinicios')).length, 1);
});
test('restaurar la copia previa devuelve todo idéntico y elimina las órdenes iniciales pendientes', () => {
  const nombre = fs.readdirSync(path.join(copias, 'reinicios'))[0];
  run(['copias.js', 'restaurar', copias, estado, nombre]);
  const despues = ['state.json', 'scorecard.json', 'carteras/prudente.json'].map((f) => sha(path.join(data, f)));
  assert.deepEqual(despues, antes);
  assert.equal(fs.existsSync(path.join(data, 'ordenes-iniciales.json')), false);
});
