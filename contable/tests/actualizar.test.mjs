import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Sin esperas reales en las pruebas (los limitadores y reintentos leen estas variables al cargarse el módulo)
process.env.CONTABLE_YAHOO_PER_MIN = '100000'; process.env.SEC_PER_MIN = '100000'; process.env.CONTABLE_ESPERA_MS = '1';
const { companyFactsSintetico, yahooSintetico, AHORA } = await import('./fixtures.mjs');
const { actualizar, recalcular, ordenarPrioridad, leerEstadoBursatil } = await import('../src/actualizar.js');
const { leerInforme, listarInformes, leerJson } = await import('../src/almacen.js');
const { validarInforme } = await import('../src/informe.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'contable-'));
const universo = [
  { simbolo: 'AAA', nombre: 'A Inc', mercado: 'S&P 500', sector: 'Tecnología', perfil: 'industrial', tasaLegal: 0.21, moneda: 'USD' },
  { simbolo: 'BBB.PA', nombre: 'B SA', mercado: 'Europa no IBEX', sector: 'Industria', perfil: 'industrial', tasaLegal: 0.25, moneda: 'EUR' },
  { simbolo: 'CCC', nombre: 'C Inc', mercado: 'S&P 500', sector: 'Industria', perfil: 'industrial', tasaLegal: 0.21, moneda: 'USD' },
];
const resp = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => (typeof j === 'string' ? j : JSON.stringify(j)), headers: { getSetCookie: () => ['a=b'] } });
function fetchFalso({ falla = [] } = {}) {
  const llamadas = [];
  const f = async (url) => {
    llamadas.push(url);
    if (url.includes('company_tickers')) return resp({ 0: { ticker: 'AAA', cik_str: 1 }, 1: { ticker: 'CCC', cik_str: 3 } });
    if (url.includes('companyfacts')) { if (falla.some((x) => url.includes(x))) return { ok: false, status: 500 }; return resp(companyFactsSintetico()); }
    if (url.includes('fc.yahoo.com')) return { ok: true, status: 200, headers: { getSetCookie: () => ['a=b'] } };
    if (url.includes('getcrumb')) return resp('crumbcrumb');
    if (url.includes('timeseries')) return resp({ timeseries: { result: yahooSintetico('BBB.PA') } });
    throw new Error('URL inesperada ' + url);
  };
  f.llamadas = llamadas; return f;
}

test('actualiza S&P con SEC e IBEX con Yahoo, valida y escribe índice', async () => {
  const dir = tmp(), fetchFn = fetchFalso();
  const r = await actualizar({ dir, universo, fetchFn, ahora: AHORA });
  assert.equal(r.errores.length, 0, JSON.stringify(r.errores));
  assert.equal(listarInformes(dir).length, 3);
  assert.ok(leerInforme('AAA', dir).fuentes.sec); assert.ok(!leerInforme('BBB.PA', dir).fuentes.sec);
  assert.equal(leerJson(path.join(dir, 'indice.json')).total, 3);
  for (const i of listarInformes(dir)) assert.ok(validarInforme(i).ok);
});
test('aislamiento de errores: si falla la SEC de un valor se degrada a Yahoo, se avisa y el resto sigue', async () => {
  const dir = tmp();
  const r = await actualizar({ dir, universo, fetchFn: fetchFalso({ falla: ['CIK0000000003'] }), ahora: AHORA });
  assert.equal(r.errores.length, 0);
  const c = leerInforme('CCC', dir);
  assert.ok(!c.fuentes.sec && c.fuentes.yahoo);
  assert.ok(c.calidadDatos.limitaciones.some((l) => /SEC/.test(l)));
  assert.ok(leerInforme('AAA', dir) && leerInforme('BBB.PA', dir));
});
test('aislamiento de errores: si fallan todas las fuentes de un valor, se registra y el resto sigue', async () => {
  const dir = tmp(), f = fetchFalso();
  const r = await actualizar({ dir, universo, fetchFn: async (u, i) => { if (u.includes('BBB.PA') && u.includes('timeseries')) return { ok: false, status: 404 }; return f(u, i); }, ahora: AHORA });
  assert.equal(r.errores.length, 1); assert.equal(r.errores[0].simbolo, 'BBB.PA');
  assert.ok(leerInforme('AAA', dir));
});
test('TTL: segunda ejecución no vuelve a descargar', async () => {
  const dir = tmp();
  await actualizar({ dir, universo, fetchFn: fetchFalso(), ahora: AHORA });
  const f2 = fetchFalso();
  const r = await actualizar({ dir, universo, fetchFn: f2, ahora: AHORA + 3600e3 });
  assert.equal(r.omitidas, 3); assert.equal(f2.llamadas.filter((u) => u.includes('companyfacts')).length, 0);
});
test('presupuesto: con tiempo agotado no procesa y lo registra', async () => {
  const r = await actualizar({ dir: tmp(), universo, fetchFn: fetchFalso(), presupuestoMs: -1, ahora: AHORA });
  assert.equal(r.procesadas, 0); assert.equal(r.sinTiempo, 3);
});
test('prioridad: posiciones, luego atractivas, luego nunca descargadas', () => {
  const o = ordenarPrioridad(universo, { posiciones: new Set(['CCC']), atractivas: new Set(['BBB.PA']) }, new Map([['AAA', 5]]));
  assert.deepEqual(o.map((u) => u.simbolo), ['CCC', 'BBB.PA', 'AAA']);
});
test('lee el estado del agente bursátil solo en lectura y reutiliza su caché de Yahoo', async () => {
  const est = tmp(); fs.mkdirSync(path.join(est, 'data')); fs.mkdirSync(path.join(est, 'site'));
  fs.writeFileSync(path.join(est, 'data', 'state.json'), JSON.stringify({ positions: { AAA: { shares: 3 }, ZZZ: { shares: 0 } } }));
  fs.writeFileSync(path.join(est, 'site', 'analyses.json'), JSON.stringify({ analyses: { BBB: { verdict: 'Atractiva' }, CCC: { verdict: 'Cara' } } }));
  fs.writeFileSync(path.join(est, 'data', 'fundamentals.json'), JSON.stringify({ statements: { 'BBB.PA': { fetchedAt: AHORA, currency: 'EUR', a: { '2023-12-31': { rev: 1100 } }, q: {} } } }));
  const antes = fs.readdirSync(est, { recursive: true }).sort().join();
  const e = leerEstadoBursatil(est);
  assert.deepEqual([...e.posiciones], ['AAA']); assert.ok(e.atractivas.has('BBB'));
  const dir = tmp(); await actualizar({ dir, dirEstado: est, universo, simbolos: ['BBB.PA'], fetchFn: fetchFalso(), ahora: AHORA });
  assert.equal(fs.readdirSync(est, { recursive: true }).sort().join(), antes, 'no escribe en el estado del agente bursátil');
  assert.ok(leerInforme('BBB.PA', dir).fuentes.yahoo);
});
test('recalcular offline reproduce los mismos informes y conserva la interpretación', async () => {
  const dir = tmp(); await actualizar({ dir, universo, fetchFn: fetchFalso(), ahora: AHORA });
  const a = leerInforme('AAA', dir); a.interpretacion = { origen: 'ia', hashCalculos: a.hashCalculos };
  fs.writeFileSync(path.join(dir, 'informes', 'AAA.json'), JSON.stringify(a));
  const r = recalcular({ dir, universo, ahora: AHORA });
  assert.equal(r.fallos.length, 0);
  const b = leerInforme('AAA', dir); assert.equal(b.hashCalculos, a.hashCalculos); assert.equal(b.interpretacion.vigente, true);
});
