import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isolate } from './helpers.mjs';
isolate();
const { defaults, validate, SCHEMA } = await import('../mandato.js');
const { loadLaneConfig, MAX_LANES } = await import('../carteras.js');

test('los valores por defecto del mandato son válidos y sin avisos', () => {
  const v = validate(defaults());
  assert.deepEqual(v.warnings, []);
});
test('mandato.json del repositorio no genera avisos', () => {
  const raw = JSON.parse(fs.readFileSync(new URL('../mandato.json', import.meta.url), 'utf8'));
  assert.deepEqual(validate(raw).warnings, []);
});
test('un valor fuera de rango se corrige y avisa', () => {
  const v = validate({ compras: { minOrderPct: 999 } });
  assert.ok(v.warnings.length > 0);
  assert.ok(v.values.compras.minOrderPct <= 20);
});
test('no hay rutas repetidas en el esquema', () => {
  const paths = SCHEMA.map((s) => s.path);
  assert.equal(new Set(paths).size, paths.length);
});
test('carteras.json: sin avisos y dentro del máximo de carteras paralelas', () => {
  const c = loadLaneConfig();
  assert.deepEqual(c.warnings, []);
  assert.ok(c.lanes.length <= MAX_LANES);
  for (const l of c.lanes) assert.deepEqual(validate(l.overrides).warnings, [], `cartera ${l.id}`);
});
