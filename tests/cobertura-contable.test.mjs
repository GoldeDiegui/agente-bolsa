// Exclusión del IBEX 35 en el lado del agente bursátil (defensa en profundidad), ausencia de efecto cuando no se cumplen los requisitos,
// e integridad de carteras y reglas. Cruza deliberadamente las constantes del puente con las del agente contable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isolate } from './helpers.mjs';

const dir = isolate();
const AHORA = Date.now();
const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/fundamentales-muestra.json', import.meta.url), 'utf8'));
for (const v of Object.values(fx.fundamentals)) v.fetchedAt = AHORA - 3600e3;
process.env.FUNDAMENTALS_FILE = path.join(dir, 'data', 'fundamentals.json');
fs.writeFileSync(process.env.FUNDAMENTALS_FILE, JSON.stringify(fx));
const datos = path.join(dir, 'contable-datos'); fs.mkdirSync(path.join(datos, 'integracion'), { recursive: true });

const { M } = await import('../mandato.js');
const F = await import('../fundamentals.js');
await F.runFundamentalsBudget({ getWatched: () => [], getShortlist: () => [] }, 0);
const { analyze, clearAnalysisCache } = await import('../analysis.js');
const P = await import('../contable-puente.js');
const U = await import('../contable/src/universo.js');

const ev = () => ({ metrica: 'ndEbitda', valor: 3.4, unidad: 'veces', moneda: null, periodo: '2025-12-31', publicadoEn: '2026-02-10', fuente: 'sec', formula: 'deudaNeta / ebitda', estado: 'calculado', confianza: 'alta' });
const sen = (id, tipo, grupo) => ({ id, tipo, dimension: 'solvencia', grupo, severidad: 'alta', unidades: 1, confianza: 'alta', estado: 'calculado', verificacion: 'verificada_en_fuente_oficial', texto: id, motivoRevision: null, evidencia: [ev()] });
const doc = (simbolo, extra = {}) => ({ esquema: 'senales-1', simbolo, generadoEn: new Date(AHORA - 3600e3).toISOString(), influyeEnDecisiones: false, disponible: true, apto: true, motivosNoApto: [], vigenteHasta: new Date(AHORA + 30 * 86400e3).toISOString().slice(0, 10), ejercicio: 'FY2025', moneda: 'USD', fuenteOficial: true, verificado: true, calidad: 'alto', limitaciones: [], senales: [sen('apalancamiento-alto', 'riesgo', 'a'), sen('conversion-baja', 'riesgo', 'b')], contrastes: {}, ...extra });
const escribir = (d) => { fs.writeFileSync(path.join(datos, 'integracion', `${d.simbolo}.json`), JSON.stringify(d)); P.limpiarCache(); clearAnalysisCache(); };
const conDatos = (fn) => { process.env.CONTABLE_DATOS_DIR = datos; P.limpiarCache(); clearAnalysisCache(); try { return fn(); } finally { delete process.env.CONTABLE_DATOS_DIR; P.limpiarCache(); clearAnalysisCache(); } };

test('las constantes de exclusión del puente y del agente contable coinciden', () => {
  assert.deepEqual([...P.MERCADOS_SIN_INFLUENCIA_CONTABLE].sort(), Object.keys(U.MERCADOS_EXCLUIDOS).sort());
});

test('IBEX 35: aunque exista un fichero de señales apto, el puente no lo aplica (por mercado de la empresa o del documento)', () => {
  const base = { verdict: 'Atractiva', score: 70, confidence: 0.8 }, p = M.contable;
  const normal = P.aplicarContable({ base, lectura: { doc: doc('X') }, p, decidir: () => 'Atractiva' });
  assert.equal(normal.estado, 'aplicado', 'control: el mismo documento sí se aplica a una empresa elegible');
  for (const args of [{ mercado: 'IBEX 35', lectura: { doc: doc('X') } }, { mercado: null, lectura: { doc: doc('X', { mercado: 'IBEX 35' }) } }]) {
    const r = P.aplicarContable({ base, p, decidir: () => 'Atractiva', ...args });
    assert.equal(r.estado, 'sin_informe'); assert.equal(r.excluido, true); assert.equal(r.integrado.score, 70); assert.equal(r.integrado.verdict, 'Atractiva'); assert.deepEqual(r.ajuste, { puntos: 0, riesgo: 0, fortaleza: 0, confianza: 0 });
    assert.equal(P.razonesContables(r).length, 0);
  }
});

test('IBEX 35 en el análisis real: un valor del IBEX con señales aptas no cambia su análisis', () => {
  const ibex = JSON.parse(fs.readFileSync(new URL('../universe.json', import.meta.url), 'utf8')).find((u) => u.market === 'IBEX 35')?.symbol;
  assert.ok(ibex);
  const sin = analyze(ibex);
  if (sin.score == null) return; // sin fundamentales de muestra para este valor no hay veredicto que comparar: la exclusión ya está probada arriba
  conDatos(() => { escribir(doc(ibex)); const a = analyze(ibex); assert.equal(a.score, sin.score); assert.equal(a.verdict, sin.verdict); assert.notEqual(a.integracion?.estado, 'aplicado'); });
});

test('requisitos no cumplidos (no apto, caducado, calidad baja, antiguo): la integración no modifica el análisis', () => {
  const base = analyze('AAPL'); assert.ok(base.score != null);
  conDatos(() => {
    const casos = { noApto: { apto: false, senales: [], motivosNoApto: ['sin fuente oficial'] }, caducado: { vigenteHasta: '2020-01-01' }, calidadBaja: { calidad: 'bajo' }, antiguo: { generadoEn: new Date(AHORA - 30 * 86400e3).toISOString() } };
    for (const [k, extra] of Object.entries(casos)) {
      escribir(doc('AAPL', extra)); const a = analyze('AAPL');
      assert.equal(a.score, base.score, k); assert.equal(a.verdict, base.verdict, k); assert.equal(a.confidence, base.confidence, k); assert.notEqual(a.integracion?.estado, 'aplicado', k);
    }
    fs.unlinkSync(path.join(datos, 'integracion', 'AAPL.json')); P.limpiarCache(); clearAnalysisCache();
    const a = analyze('AAPL'); assert.equal(a.score, base.score, 'sin fichero (ausencia de datos) el resultado es el mismo: la ausencia no puntúa');
  });
});

test('la integración contable sigue activa y las carteras y reglas permanecen intactas', () => {
  assert.equal(M.contable.activo, true);
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(new URL(`../${f}`, import.meta.url))).digest('hex');
  assert.equal(sha('carteras.json'), '43cc0a64c90d40a88f99b6611c2b5af37de1f3b72e9d25fd973dc037424953c8', 'carteras.json no debe cambiar con esta tarea');
  assert.equal(sha('mandato.json'), '0924c17341483db00c12d01cafa120fa76d2236fbee104094f9675017523f9d2', 'mandato.json no debe cambiar con esta tarea');
});
