// Permanencia mínima de 30 días de las órdenes iniciales de un reinicio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isolate } from './helpers.mjs';

const dir = isolate();
const T = Date.now();
process.env.ENFORCE_MARKET_HOURS = '0';
process.env.PRICES_FILE = path.join(dir, 'data', 'prices.json');
fs.writeFileSync(process.env.PRICES_FILE, JSON.stringify({ fx: { EUR: { rate: 1.1, ts: T } }, prices: { NVDA: [100, 100, 'yahoo', T, T], AAPL: [100, 100, 'yahoo', T, T] } }));
fs.writeFileSync(path.join(dir, 'data', 'ordenes-iniciales.json'), JSON.stringify({ id: 'x', t: T, lanes: true, orders: [{ symbol: 'NVDA', pct: 5 }] }));
const P = await import('../portfolio.js');
const I = await import('../inicio.js');

test('una orden inicial ejecutada no se puede vender durante 30 días; otros valores sí', () => {
  I.applyInitialOrders(T);
  const n = P.getSummary().positions.find((p) => p.symbol === 'NVDA');
  assert.ok(n && n.shares > 0, 'la orden inicial se ha ejecutado');
  assert.equal(P.getFlags().locks.NVDA, T + 30 * 86400e3);
  const r = P.placeOrder({ symbol: 'NVDA', side: 'sell', shares: 1 });
  assert.equal(r.ok, false); assert.match(r.error, /orden inicial/);
  assert.equal(P.placeOrder({ symbol: 'NVDA', side: 'buy', shares: 1 }).ok, true, 'ampliar sí se permite');
  assert.equal(P.placeOrder({ symbol: 'AAPL', side: 'buy', shares: 2 }).ok, true);
  assert.equal(P.placeOrder({ symbol: 'AAPL', side: 'sell', shares: 1 }).ok, true);
});

test('pasados los 30 días el gestor tiene libertad total', () => {
  assert.ok(P.lockedUntil('NVDA', T + 29 * 86400e3));
  assert.equal(P.lockedUntil('NVDA', T + 30 * 86400e3), null);
  P.getFlags().locks.NVDA = Date.now() - 1;
  assert.equal(P.placeOrder({ symbol: 'NVDA', side: 'sell', shares: 1 }).ok, true);
});

test('el reinicio borra las permanencias anteriores', () => {
  P.getFlags().locks = { NVDA: Date.now() + 86400e3 };
  P.resetPortfolio();
  assert.equal(P.lockedUntil('NVDA'), null);
});
