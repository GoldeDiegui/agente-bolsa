import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './helpers.mjs';
isolate();
const { parseOrders } = await import('../inicio.js');

test('órdenes iniciales: acciones y porcentajes', () => {
  assert.deepEqual(parseOrders('AAPL 10; san.mc 5%; MSFT 2,5 %'), [
    { symbol: 'AAPL', shares: 10 }, { symbol: 'SAN.MC', pct: 5 }, { symbol: 'MSFT', pct: 2.5 },
  ]);
});
test('órdenes iniciales: lista vacía es válida', () => assert.deepEqual(parseOrders(''), []));
test('órdenes iniciales: formato incorrecto se rechaza con la línea defectuosa', () => {
  assert.throws(() => parseOrders('AAPL diez'), /AAPL diez/);
  assert.throws(() => parseOrders('AAPL 2,5'), /entero/);
  assert.throws(() => parseOrders('AAPL 0%'), /rango/);
});
test('órdenes iniciales: los porcentajes no pueden sumar más de 100', () => {
  assert.throws(() => parseOrders('A 60%; B 50%'), /suman/);
});
