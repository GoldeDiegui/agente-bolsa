import test from 'node:test';
import assert from 'node:assert/strict';
import { companyFactsSintetico, yahooSintetico, metaIndustrial, metaIbex, AHORA } from './fixtures.mjs';
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { normalizarTimeseries } from '../src/fuentes/yahoo.js';
import { construirInforme, validarInforme, resumenCompacto } from '../src/informe.js';
import { ESTADOS } from '../src/modelo.js';

const sec = (o) => normalizarCompanyFacts(companyFactsSintetico(o), { obtenido: '2024-03-09' });
const yahoo = () => normalizarTimeseries(yahooSintetico(), { obtenido: '2024-03-09' });

test('informe SEC válido, determinista y sin NaN', () => {
  const a = construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA }), b = construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA });
  assert.ok(validarInforme(a).ok, validarInforme(a).errores.join('\n'));
  assert.equal(a.hashCalculos, b.hashCalculos);
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(a)));
  assert.equal(a.interpretacion, null);
});
test('el hash no depende de la fecha de obtención', () => {
  const x = construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA });
  const s2 = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-10' });
  assert.equal(construirInforme({ sec: s2 }, metaIndustrial, { ahora: AHORA }).hashCalculos, x.hashCalculos);
});
test('IBEX con Yahoo: nivel de datos bajo, ausentes identificados, sin inventar', () => {
  const inf = construirInforme({ yahoo: yahoo() }, metaIbex, { ahora: AHORA });
  assert.ok(validarInforme(inf).ok);
  assert.equal(inf.calidadDatos.nivel, 'bajo');
  assert.ok(inf.calidadDatos.ausentes.includes('capex'));
  assert.ok(inf.calidadDatos.limitaciones.some((l) => /Yahoo/.test(l)));
  const m0 = inf.calculos.anual[0].metricas;
  assert.equal(m0.ndEbitda.estado, ESTADOS.AUSENTE); assert.equal(m0.ndEbitda.v, null);
});
test('el validador rechaza un cálculo sin fórmula y un original sin procedencia', () => {
  const inf = construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA });
  const mal = structuredClone(inf);
  mal.calculos.anual[0].metricas.margenNeto.formula = undefined;
  assert.equal(validarInforme(mal).ok, false);
  const mal2 = structuredClone(inf);
  delete mal2.datos.anual[0].items.ingresos.fuente;
  assert.equal(validarInforme(mal2).ok, false);
});
test('el validador rechaza una cifra estimada sin supuesto', () => {
  const inf = structuredClone(construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA }));
  const m = inf.calculos.anual[0].metricas.margenNeto; m.estado = ESTADOS.ESTIMADO; m.supuesto = undefined;
  assert.equal(validarInforme(inf).ok, false);
});
test('resumen compacto es solo lectura de lo calculado', () => {
  const inf = construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA });
  const r = resumenCompacto(inf); assert.equal(r.simbolo, 'SYN'); assert.equal(r.ratios.margenOperativo, 0.2);
});

// ---- anomalías ----
test('anomalías: pérdidas y patrimonio negativo se detectan con títulos sin dígitos', () => {
  const inf = construirInforme({ sec: sec({ margenOp: -0.1 }) }, metaIndustrial, { ahora: AHORA });
  const ids = inf.evaluacion.anomalias.map((a) => a.id);
  assert.ok(ids.includes('perdidas-recurrentes'), ids.join());
  for (const a of inf.evaluacion.anomalias) assert.doesNotMatch(a.titulo, /\d/);
});
test('anomalías: datos desactualizados si pasa mucho tiempo', () => {
  const inf = construirInforme({ sec: sec() }, metaIndustrial, { ahora: Date.parse('2026-06-01') });
  assert.ok(inf.evaluacion.anomalias.some((a) => a.id === 'datos-desactualizados'));
});
test('anomalías: reexpresión de cifras detectada', () => {
  const inf = construirInforme({ sec: sec({ restate: true }) }, metaIndustrial, { ahora: AHORA });
  assert.ok(inf.evaluacion.anomalias.some((a) => a.id === 'reexpresion-cifras'));
});
test('lo no evaluable se declara', () => {
  const inf = construirInforme({ sec: sec() }, metaIndustrial, { ahora: AHORA });
  assert.ok(inf.evaluacion.noEvaluable.length >= 3);
});
