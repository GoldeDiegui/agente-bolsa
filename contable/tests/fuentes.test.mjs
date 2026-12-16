import test from 'node:test';
import assert from 'node:assert/strict';
import { companyFactsSintetico, yahooSintetico, cacheRepoSintetica, metaIndustrial } from './fixtures.mjs';
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { normalizarTimeseries, normalizarCacheRepo, unirYahoo, urlTimeseries } from '../src/fuentes/yahoo.js';
import { fusionar } from '../src/fusion.js';
import { ESTADOS } from '../src/modelo.js';

test('SEC: anuales verificados con etiqueta y fecha de presentación', () => {
  const s = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' });
  const a = s.anual['2023-12-31'];
  assert.equal(a.ingresos.estado, ESTADOS.VERIFICADO); assert.equal(a.ingresos.tag, 'Revenues'); assert.ok(a.ingresos.presentado);
  assert.ok(Math.abs(a.ingresos.v - 1000 * 1.1 ** 4) < 1e-6);
});
test('SEC: el cuarto trimestre se obtiene por diferencia y se etiqueta', () => {
  const s = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' });
  const q4 = s.trimestral['2023-12-31']?.ingresos;
  assert.ok(q4, 'Q4 derivado');
  assert.equal(q4.estado, ESTADOS.CALCULADO); assert.equal(q4.formula, 'trimestre-por-diferencia');
});
test('SEC: la BPA y las acciones no se derivan por diferencia', () => {
  const s = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' });
  assert.equal(s.trimestral['2023-12-31']?.bpa, undefined);
});
test('SEC: detecta reexpresiones', () => {
  const s = normalizarCompanyFacts(companyFactsSintetico({ restate: true }), { obtenido: '2024-03-09' });
  assert.ok(s.reexpresiones.some((r) => r.concepto === 'ingresos' && r.fin === '2023-12-31'));
  assert.ok(Math.abs(s.anual['2023-12-31'].ingresos.v - 1000 * 1.1 ** 4 * 1.05) < 1e-6, 'se usa la versión vigente');
});
test('SEC: sin us-gaap devuelve null', () => assert.equal(normalizarCompanyFacts({ facts: {} }), null));
test('SEC: ignora formularios que no son 10-K/10-Q/20-F', () => {
  const j = companyFactsSintetico();
  for (const x of j.facts['us-gaap'].Revenues.units.USD) x.form = '8-K';
  assert.equal(normalizarCompanyFacts(j, { obtenido: '2024-03-09' }).anual['2023-12-31']?.ingresos, undefined);
});
test('Yahoo: mapeo de tipos a conceptos y estado proveedor', () => {
  const y = normalizarTimeseries(yahooSintetico(), { obtenido: '2024-03-09' });
  assert.equal(y.anual['2023-12-31'].ingresos.v, 1100); assert.equal(y.anual['2023-12-31'].ingresos.estado, ESTADOS.PROVEEDOR);
  assert.equal(y.moneda, 'EUR');
});
test('Yahoo: adaptador de la caché del repositorio', () => {
  const y = normalizarCacheRepo(cacheRepoSintetica());
  assert.equal(y.anual['2023-12-31'].ingresos.v, 1100); assert.equal(y.anual['2023-12-31'].flujoOperativo.v, 150);
  assert.equal(normalizarCacheRepo({}), null);
});
test('Yahoo: la petición complementaria solo pide los conceptos indicados', () => {
  const u = urlTimeseries('SAN.MC', ['capex']);
  assert.match(u, /annualPurchaseOfPPE/); assert.doesNotMatch(u, /CapitalExpenditure/); assert.doesNotMatch(u, /TotalRevenue/);
});
test('Yahoo: unir orígenes conserva lo del primero en caso de repetición', () => {
  const a = normalizarCacheRepo(cacheRepoSintetica()), b = normalizarTimeseries(yahooSintetico(), { obtenido: '2024-03-09' });
  const u = unirYahoo(a, b); assert.equal(u.anual['2023-12-31'].ingresos.v, 1100); assert.ok(u.anual['2023-12-31'].activos);
});
test('Fusión: SEC prevalece y Yahoo rellena huecos', () => {
  const sec = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' });
  const yahoo = normalizarTimeseries(yahooSintetico(), { obtenido: '2024-03-09' });
  const ds = fusionar({ sec, yahoo }, metaIndustrial);
  assert.equal(ds.anual[0].items.ingresos.fuente, 'sec');
});
test('Fusión: discrepancias >2% quedan registradas', () => {
  const sec = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' });
  const yahoo = { fuente: 'yahoo', obtenido: '2024-03-09', moneda: 'USD', trimestral: {}, anual: { '2023-12-31': { ingresos: { v: 5000, estado: ESTADOS.PROVEEDOR, fuente: 'yahoo', tag: 'x', obtenido: '2024-03-09' } } } };
  const ds = fusionar({ sec, yahoo }, metaIndustrial);
  assert.ok(ds.discrepancias.length >= 1);
});
test('Fusión: fechas de Yahoo a fin de mes se alinean con ±10 días', () => {
  const sec = normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' });
  const yahoo = { fuente: 'yahoo', obtenido: '2024-03-09', moneda: 'USD', trimestral: {}, anual: { '2024-01-02': { capex: { v: 55, estado: ESTADOS.PROVEEDOR, fuente: 'yahoo', tag: 'x', obtenido: '2024-03-09' } } } };
  const ds = fusionar({ sec, yahoo }, metaIndustrial);
  assert.equal(ds.anual.filter((p) => p.fin.startsWith('2024')).length, 0, 'no crea un periodo nuevo');
});
