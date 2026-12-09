import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isolate } from './helpers.mjs';
const dir = isolate();
const mk = (t, mom) => ({ generatedAt: t, years: 10, markets: { 'S&P 500': { adjust: { momMult: mom }, symbols: 1 } }, profiles: {} });
fs.writeFileSync(path.join(dir, 'data', 'calibracion.json'), JSON.stringify(mk(Date.parse('2026-12-28'), 0.75)));
fs.writeFileSync(path.join(dir, 'data', 'calibracion-candidata.json'), JSON.stringify(mk(Date.parse('2027-03-01'), 1.1)));
const realNow = Date.now; Date.now = () => Date.parse('2027-03-10');
const E = await import('../evidencia.js');
const Mm = await import('../mandato.js');
test.after(() => { Date.now = realNow; });

test('con el experimento congelado la cartera principal usa la calibración congelada', () => {
  assert.equal(E.calibFor('S&P 500').momMult, 0.75);
  assert.equal(E.calibStatus().frozen, true);
});
test('una cartera con calibracion.continua usa la más reciente, aunque sea la candidata', () => {
  Mm.useLaneMandate({ calibracion: { continua: true } });
  assert.equal(E.calibFor('S&P 500').momMult, 1.1);
  Mm.useMainMandate();
  assert.equal(E.calibFor('S&P 500').momMult, 0.75);
});
test('calibracion.usar=false la desactiva', () => {
  Mm.useLaneMandate({ calibracion: { usar: false } });
  assert.equal(E.calibFor('S&P 500').active, false);
  Mm.useMainMandate();
});
