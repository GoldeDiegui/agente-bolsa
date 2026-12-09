import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './helpers.mjs';
isolate();
const { healthReport } = await import('../salud.js');
const { defaults } = await import('../mandato.js');

const now = Date.parse('2027-03-10T12:00:00Z');
const M = defaults();
const base = () => ({
  now, M,
  quotes: [{ symbol: 'AAA', price: 10, ts: now - 600e3 }, { symbol: 'BBB', price: 20, ts: now - 600e3 }],
  held: [{ symbol: 'AAA' }],
  market: { total: 2, loaded: 2 }, analysis: { total: 2, analyzed: 2 }, data: { errors: {} },
  calib: { available: true, usable: true, generatedAt: now - 5 * 86400e3, markets: { 'S&P 500': { fundamentals: { factors: {}, covered: 400, dates: 100 } } } },
  summary: { cash: 50000, equity: 100000, positions: [{ symbol: 'AAA', shares: 100, weightPct: 10, sector: 'Tec', market: 'S&P 500' }] },
  orders: [],
});
const st = (rep, id) => rep.checks.find((c) => c.id === id)?.status;

test('con todo en orden el estado general es ok', () => assert.equal(healthReport(base()).status, 'ok'));
test('precios antiguos de una posición disparan error', () => {
  const i = base(); i.quotes[0].ts = now - 20 * 3600e3;
  const r = healthReport(i);
  assert.equal(st(r, 'precios-cartera'), 'error');
  assert.equal(r.status, 'error');
});
test('un error reciente de la SEC aparece como aviso', () => {
  const i = base(); i.data.errors = { 'comunicados SEC': { count: 3, last: 'HTTP 403', t: now - 3600e3 } };
  assert.equal(st(healthReport(i), 'fuentes-errores'), 'aviso');
});
test('una calibración sin fundamentales de la SEC se avisa con el motivo', () => {
  const i = base(); i.calib.markets['S&P 500'].fundamentals = { error: 'no se pudo descargar de la SEC: HTTP 403' };
  const c = healthReport(i).checks.find((x) => x.id === 'calibracion-sec');
  assert.equal(c.status, 'aviso'); assert.match(c.detail, /403/);
});
test('auditoría: efectivo negativo y posición sobre el límite duro son errores', () => {
  const i = base(); i.summary.cash = -50; i.summary.positions[0].weightPct = M.riesgo.maxPositionPct + 1;
  const r = healthReport(i);
  assert.equal(st(r, 'aud-basico'), 'error'); assert.equal(st(r, 'aud-peso'), 'error');
});
test('auditoría: vender y recomprar lo mismo en el mismo ciclo se detecta, y las órdenes manuales no cuentan', () => {
  const i = base();
  i.orders = [{ t: now - 1000, symbol: 'AAA', side: 'sell', total: 1000, reason: 'Stop-loss', by: 'agente' }, { t: now - 900, symbol: 'AAA', side: 'buy', total: 1000, reason: 'Tesis', by: 'agente' }];
  assert.equal(st(healthReport(i), 'aud-vende-recompra'), 'aviso');
  i.orders = i.orders.map((o) => ({ ...o, by: 'usuario' }));
  assert.equal(st(healthReport(i), 'aud-vende-recompra'), 'ok');
});
test('auditoría: mismo valor comprado dos veces el mismo día y compras minúsculas', () => {
  const i = base();
  i.orders = [1, 2].map((k) => ({ t: now - k * 1000, symbol: 'BBB', side: 'buy', total: 100, reason: 'Tesis', by: 'agente' }));
  const r = healthReport(i);
  assert.equal(st(r, 'aud-compra-repetida'), 'aviso'); assert.equal(st(r, 'aud-minusculas'), 'aviso');
});
test('el peso por mercado por encima del máximo es un aviso', () => {
  const i = base(); i.summary.positions[0].weightPct = M.riesgo.marketMaxPct + 5;
  assert.equal(st(healthReport(i), 'aud-mercado'), 'aviso');
});
