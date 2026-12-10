import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './helpers.mjs';
isolate();
const { partialCooling } = await import('../rules.js');

const now = Date.parse('2027-03-10T12:00:00Z');
const sell = (symbol, reason, hoursAgo) => ({ symbol, side: 'sell', reason, t: now - hoursAgo * 3600e3 });

test('tras una venta parcial no se vuelve a reducir el mismo valor en los días de pausa', () => {
  const orders = [sell('IDR.MC', 'Toma de beneficios: ganancia de +29 % (objetivo 27%)', 2)];
  assert.equal(partialCooling(orders, 'IDR.MC', now, 10), true);
  assert.equal(partialCooling(orders, 'OTRO', now, 10), false);
});
test('pasada la pausa vuelve a poder reducirse', () => {
  const orders = [sell('IDR.MC', 'Toma de beneficios: ganancia', 24 * 11)];
  assert.equal(partialCooling(orders, 'IDR.MC', now, 10), false);
});
test('cuentan las tres clases de venta parcial, pero no un stop-loss ni una compra', () => {
  for (const r of ['Sobrevalorada tras subir +30 %', 'Varios titulares de riesgo grave (2): x']) assert.equal(partialCooling([sell('A', r, 1)], 'A', now, 10), true, r);
  assert.equal(partialCooling([sell('A', 'Stop-loss: pérdida', 1)], 'A', now, 10), false);
  assert.equal(partialCooling([{ symbol: 'A', side: 'buy', reason: 'Toma de beneficios', t: now - 1000 }], 'A', now, 10), false);
});
test('con pausa 0 la protección está desactivada', () => {
  assert.equal(partialCooling([sell('A', 'Toma de beneficios', 1)], 'A', now, 0), false);
});
