import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './helpers.mjs';
isolate();
const { costsFor, halfSpreadBps, costSummary } = await import('../costs.js');

const us = { symbol: 'TESTUS', market: 'S&P 500', price: 100, priceNative: 100 };
const es = { symbol: 'TESTES.MC', market: 'IBEX 35', price: 110, priceNative: 100 }; // 1 € = 1,10 US$

test('el impuesto sobre transacciones financieras solo se cobra al comprar acciones españolas', () => {
  assert.ok(costsFor({ symbol: es.symbol, side: 'buy', shares: 100, q: es }).tax > 0);
  assert.equal(costsFor({ symbol: es.symbol, side: 'sell', shares: 100, q: es }).tax, 0);
  assert.equal(costsFor({ symbol: us.symbol, side: 'buy', shares: 100, q: us }).tax, 0);
});
test('la comisión de cambio de divisa solo aplica al IBEX', () => {
  assert.ok(costsFor({ symbol: es.symbol, side: 'buy', shares: 100, q: es }).fx > 0);
  assert.equal(costsFor({ symbol: us.symbol, side: 'buy', shares: 100, q: us }).fx, 0);
});
test('comprar paga por encima del precio y vender cobra por debajo (deslizamiento)', () => {
  assert.ok(costsFor({ symbol: us.symbol, side: 'buy', shares: 10, q: us }).exec > us.price);
  assert.ok(costsFor({ symbol: us.symbol, side: 'sell', shares: 10, q: us }).exec < us.price);
});
test('una orden límite se ejecuta sin deslizamiento', () => {
  const c = costsFor({ symbol: us.symbol, side: 'buy', shares: 10, q: us, limitFill: true });
  assert.equal(c.exec, us.price);
  assert.equal(c.slip, 0);
});
test('la comisión respeta el mínimo en órdenes pequeñas', () => {
  const c = costsFor({ symbol: us.symbol, side: 'buy', shares: 1, q: us });
  assert.ok(c.fee >= 1);
});
test('los tramos del diferencial son monótonos: más liquidez, menos diferencial', () => {
  const xs = [1e6, 1e7, 5e7, 2e8, 1e9].map(halfSpreadBps);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] <= xs[i - 1]);
});
test('el resumen de costes suma las partidas', () => {
  const s = costSummary([{ fee: 2, slip: 1, fxCost: 0.5, tax: 3 }], [{ type: 'dividend', tax: 4 }], 100000);
  assert.equal(s.total, 10.5);
  assert.equal(s.pctOfCapital, 0.011);
});
