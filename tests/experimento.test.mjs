import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isolate } from './helpers.mjs';
const dir = isolate();
const E = await import('../experimento.js');

// serie diaria sintética con alfa y beta conocidos
function serie({ alpha = 0, beta = 1, n = 200, seed = 1 }) {
  let s = seed; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const d0 = Math.floor(Date.parse('2027-01-01') / 86400e3); let eq = 100000, spy = 100000; const out = [];
  for (let i = 0; i < n; i++) { const m = 0.0004 + 0.01 * g(); spy *= 1 + m; eq *= 1 + alpha + beta * m + 0.002 * g(); out.push({ d: d0 + i, equity: eq, spy }); }
  return out;
}
test('alfa y beta se recuperan de una serie sintética', () => {
  const r = E.alphaT(serie({ alpha: 0.0005, beta: 0.8, n: 800 }));
  assert.ok(Math.abs(r.beta - 0.8) < 0.1, `beta ${r.beta}`);
  assert.ok(r.alphaAnnPct > 5 && r.t > 2, `alfa ${r.alphaAnnPct} t ${r.t}`);
});
test('sin ventaja real el estadístico t no es significativo', () => {
  assert.ok(Math.abs(E.alphaT(serie({ alpha: 0, n: 250, seed: 7 })).t) < 3);
});
test('con pocas sesiones el veredicto es «En curso» y nada se da por válido', () => {
  const rep = E.experimentReport({ perf: { trades: {} }, daily: serie({ n: 30 }), now: Date.parse('2027-02-15'), indexReturns: { 'S&P 500': 1, 'IBEX 35': 1 } });
  assert.equal(rep.evaluation.verdict, 'En curso');
  assert.ok(rep.evaluation.criteria.every((c) => c.status === 'pendiente'));
});
test('un cambio de código después de la congelación marca el experimento como contaminado', () => {
  const log = path.join(dir, 'data', 'experimento-log.json');
  const t0 = Date.parse('2026-12-20'), t1 = Date.parse('2027-02-01');
  fs.writeFileSync(log, JSON.stringify({ entries: [
    { t: t0, hash: 'aaaa', files: { 'rules.js': '1' }, changed: ['(primer registro)'] },
    { t: t1, hash: 'bbbb', files: { 'rules.js': '2' }, changed: ['rules.js'] },
  ] }));
  // trackChanges añadirá además la huella real actual; basta con que se detecte la entrada posterior a la congelación
  const rep = E.experimentReport({ perf: { trades: {} }, daily: [], now: Date.parse('2027-02-02') });
  assert.equal(rep.code.contaminated, true);
});
test('la calibración se congela solo después del día de congelación', () => {
  assert.equal(E.isFrozen(Date.parse('2026-12-15')), false);
  assert.equal(E.isFrozen(Date.parse('2027-01-03T23:00:00Z')), false); // congelación movida al 3-ene (permanencia de las órdenes iniciales)
  assert.equal(E.isFrozen(Date.parse('2027-01-04T00:00:00Z')), true);
});
