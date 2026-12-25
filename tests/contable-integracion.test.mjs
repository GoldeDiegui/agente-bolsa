// Pruebas de la integración del agente contable en el agente bursátil. NO importan nada de contable/: las señales se construyen a mano según el contrato de datos
// (así se prueba también que el agente bursátil funciona solo con ficheros JSON y que, sin ellos, todo sigue igual).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isolate } from './helpers.mjs';

const dir = isolate();
const AHORA = Date.now();
// fundamentales de muestra: se «rejuvenecen» para que el análisis no los considere antiguos
const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/fundamentales-muestra.json', import.meta.url), 'utf8'));
for (const v of Object.values(fx.fundamentals)) v.fetchedAt = AHORA - 3600e3;
process.env.FUNDAMENTALS_FILE = path.join(dir, 'data', 'fundamentals.json');
fs.writeFileSync(process.env.FUNDAMENTALS_FILE, JSON.stringify(fx));
const datos = path.join(dir, 'contable-datos'); fs.mkdirSync(path.join(datos, 'integracion'), { recursive: true });

const { M, useLaneMandate, useMainMandate, validate } = await import('../mandato.js');
const F = await import('../fundamentals.js');
await F.runFundamentalsBudget({ getWatched: () => [], getShortlist: () => [] }, 0); // solo carga la caché de muestra, sin descargas
const { analyze, clearAnalysisCache } = await import('../analysis.js');
const P = await import('../contable-puente.js');
const { loadLaneConfig } = await import('../carteras.js');

const ev = (metrica = 'ndEbitda', valor = 3.4) => ({ metrica, valor, unidad: 'veces', moneda: null, periodo: '2025-12-31', publicadoEn: '2026-02-10', fuente: 'sec', formula: 'deudaNeta / ebitda', estado: 'calculado', confianza: 'alta' });
const sen = (id, tipo, extra = {}) => ({ id, tipo, dimension: 'solvencia', grupo: id, severidad: 'media', unidades: tipo === 'revision' ? 0 : 0.5, confianza: 'alta', estado: 'calculado', verificacion: 'verificada_en_fuente_oficial', texto: `Texto ${id}`, motivoRevision: tipo === 'revision' ? 'anomalía contable: requiere revisión' : null, evidencia: [ev()], ...extra });
const doc = (simbolo, senales, extra = {}) => ({ esquema: 'senales-1', simbolo, generadoEn: new Date(AHORA - 3600e3).toISOString(), influyeEnDecisiones: false, disponible: true, apto: true, motivosNoApto: [], vigenteHasta: new Date(AHORA + 30 * 86400e3).toISOString().slice(0, 10), ejercicio: 'FY2025', moneda: 'USD', fuenteOficial: true, verificado: true, calidad: 'alto', limitaciones: [], senales, contrastes: {}, ...extra });
const escribir = (d) => { fs.writeFileSync(path.join(datos, 'integracion', `${d.simbolo}.json`), JSON.stringify(d)); P.limpiarCache(); clearAnalysisCache(); };
const sinFicheros = () => { for (const f of fs.readdirSync(path.join(datos, 'integracion'))) fs.unlinkSync(path.join(datos, 'integracion', f)); P.limpiarCache(); clearAnalysisCache(); };
const conDatos = (fn) => { process.env.CONTABLE_DATOS_DIR = datos; P.limpiarCache(); clearAnalysisCache(); try { return fn(); } finally { delete process.env.CONTABLE_DATOS_DIR; P.limpiarCache(); clearAnalysisCache(); } };
const resumen = (a) => JSON.stringify({ v: a.verdict, s: a.score, c: a.confidence, sc: a.scores, r: a.reasons });

test('sin módulo contable (sin carpeta de señales) el análisis es idéntico y no lleva rastro de integración', () => {
  clearAnalysisCache();
  const a = analyze('AAPL'); assert.ok(a.score != null);
  assert.equal('integracion' in a, false);
  M.contable.activo = false; clearAnalysisCache();
  const b = analyze('AAPL'); M.contable.activo = true; clearAnalysisCache();
  assert.equal(resumen(a), resumen(b));
});

test('carpeta de señales vacía, ilegible o con formato extraño: el análisis no cambia ni lanza', () => {
  const base = analyze('AAPL');
  conDatos(() => {
    assert.equal(analyze('AAPL').integracion.estado, 'sin_informe');
    fs.writeFileSync(path.join(datos, 'integracion', 'AAPL.json'), '{ no es json'); P.limpiarCache(); clearAnalysisCache();
    const a = analyze('AAPL'); assert.equal(a.integracion.estado, 'sin_informe'); assert.equal(a.score, base.score);
    escribir({ ...doc('AAPL', []), esquema: 'otro' }); assert.equal(analyze('AAPL').score, base.score);
    escribir({ ...doc('AAPL', []), influyeEnDecisiones: true }); assert.equal(analyze('AAPL').score, base.score);
    escribir({ ...doc('MSFT', []), simbolo: 'MSFT' }); fs.renameSync(path.join(datos, 'integracion', 'MSFT.json'), path.join(datos, 'integracion', 'AAPL.json')); P.limpiarCache(); clearAnalysisCache();
    assert.equal(analyze('AAPL').score, base.score, 'un fichero de otro valor no se usa');
  });
  sinFicheros();
});

test('un riesgo confirmado resta puntos de forma proporcional; el análisis original se conserva y se explica', () => {
  const base = analyze('AAPL');
  conDatos(() => {
    escribir(doc('AAPL', [sen('apalancamiento-alto', 'riesgo', { severidad: 'alta', unidades: 1 })]));
    const a = analyze('AAPL'), i = a.integracion;
    assert.equal(i.estado, 'aplicado');
    assert.equal(i.original.score, base.score); assert.equal(i.original.verdict, base.verdict);
    assert.equal(i.ajuste.puntos, -1.25, 'una señal de severidad alta, confianza alta y calidad alta = el 25 % del tope (5 puntos)');
    assert.ok(a.score <= base.score && a.score >= base.score - 2);
    assert.equal(i.usadas.length, 1); assert.equal(i.usadas[0].evidencia[0].fuente, 'sec');
    assert.ok(a.reasons.some((r) => r.fuente === 'contable' && r.type === 'neg'));
    assert.ok(a.reasons.slice(0, base.reasons.length).every((r, k) => JSON.stringify(r) === JSON.stringify(base.reasons[k])), 'las razones originales siguen en su sitio');
  });
  sinFicheros();
});

test('proporcionalidad: confianza media pesa menos, confianza baja no puntúa, calidad media reduce, y los topes se respetan', () => {
  const pts = (senales, extra) => conDatos(() => { escribir(doc('AAPL', senales, extra)); return analyze('AAPL').integracion; });
  const alta = pts([sen('a', 'riesgo', { severidad: 'alta', unidades: 1 })]).ajuste.puntos;
  const media = pts([sen('a', 'riesgo', { severidad: 'alta', unidades: 1, confianza: 'media' })]).ajuste.puntos;
  const baja = pts([sen('a', 'riesgo', { severidad: 'alta', unidades: 1, confianza: 'baja' })]);
  const calMedia = pts([sen('a', 'riesgo', { severidad: 'alta', unidades: 1 })], { calidad: 'medio' }).ajuste.puntos;
  assert.ok(alta < media && media < 0, `${alta} < ${media} < 0`);
  assert.equal(baja.ajuste.puntos, 0); assert.ok(baja.revisiones.some((r) => /no puntúa/.test(r.motivo)));
  assert.ok(alta < calMedia && calMedia < 0);
  const muchas = pts(Array.from({ length: 10 }, (_, k) => sen(`r${k}`, 'riesgo', { severidad: 'alta', unidades: 1, grupo: `g${k}` })));
  assert.equal(muchas.ajuste.puntos, -M.contable.puntosMaxRiesgo, 'tope total de riesgos');
  const fort = pts(Array.from({ length: 10 }, (_, k) => sen(`f${k}`, 'fortaleza', { grupo: `g${k}`, unidades: 1 })));
  assert.equal(fort.ajuste.puntos, M.contable.puntosMaxFortaleza);
  sinFicheros();
});

test('una anomalía contable genera REVISIÓN (0 puntos), no una penalización automática', () => {
  const base = analyze('AAPL');
  conDatos(() => {
    escribir(doc('AAPL', [sen('inventarios-acumulados', 'revision', { dimension: 'calidad_beneficios', severidad: 'media' })]));
    const a = analyze('AAPL');
    assert.equal(a.score, base.score); assert.equal(a.integracion.ajuste.puntos, 0);
    assert.equal(a.integracion.revisiones.length, 1);
    assert.ok(a.reasons.some((r) => r.type === 'info' && r.fuente === 'contable'));
  });
  sinFicheros();
});

test('informe no apto, caducado, obsoleto o de calidad insuficiente: sin influencia y sin penalizar', () => {
  const base = analyze('AAPL');
  const casos = { no_apto: { apto: false, motivosNoApto: ['sin fuente oficial'], senales: [] }, caducado: { vigenteHasta: '2020-01-01' }, obsoleto: { generadoEn: new Date(AHORA - 30 * 86400e3).toISOString() }, calidad_insuficiente: { calidad: 'bajo' } };
  conDatos(() => {
    for (const [estado, extra] of Object.entries(casos)) {
      escribir(doc('AAPL', [sen('apalancamiento-alto', 'riesgo', { severidad: 'alta', unidades: 1 })], extra));
      const a = analyze('AAPL');
      assert.equal(a.integracion.estado, estado, estado); assert.equal(a.score, base.score); assert.equal(a.verdict, base.verdict); assert.equal(a.confidence, base.confidence);
      assert.ok(!a.reasons.some((r) => r.fuente === 'contable'));
    }
  });
  sinFicheros();
});

test('el contraste de cifras con el proveedor solo usa la misma base temporal y una discrepancia pide revisión', () => {
  const m = fx.fundamentals.AAPL.m.netMargin; // % del proveedor
  conDatos(() => {
    escribir(doc('AAPL', [], { contrastes: { margenNeto: { valor: m / 100, desde: '2025-06-30', hasta: '2026-06-27', estado: 'calculado', confianza: 'alta', fuente: 'agente contable (SEC)' } } }));
    assert.equal(analyze('AAPL').integracion.contrastes[0].resultado, 'coincide');
    escribir(doc('AAPL', [], { contrastes: { margenNeto: { valor: (m - 12) / 100, desde: '2025-06-30', hasta: '2026-06-27', estado: 'calculado', confianza: 'alta', fuente: 'agente contable (SEC)' } } }));
    const i = analyze('AAPL').integracion;
    assert.equal(i.contrastes[0].resultado, 'discrepa'); assert.ok(i.revisiones.some((r) => r.id === 'cifra-proveedor')); assert.equal(i.ajuste.puntos, 0, 'una discrepancia no puntúa');
    assert.ok(i.ajuste.confianza <= 0);
  });
  sinFicheros();
});

test('la confianza no sube por tener más datos: exige respaldo verificado, calidad alta y ausencia de riesgos', () => {
  const dec = (v) => (s) => v; // el veredicto no se recalcula aquí
  const base = { verdict: 'Atractiva', score: 70, confidence: 0.8 };
  const p = M.contable;
  const f2 = [sen('caja-neta', 'fortaleza', { grupo: 'a' }), sen('conversion-alta', 'fortaleza', { grupo: 'b' })];
  const run = (senales, extra = {}) => P.aplicarContable({ base, lectura: { doc: doc('X', senales, extra) }, p, decidir: dec('Atractiva') });
  assert.ok(run(f2).ajuste.confianza > 0, 'dos respaldos verificados con calidad alta');
  assert.equal(run(f2, { calidad: 'medio' }).ajuste.confianza, 0, 'con calidad media no sube');
  assert.equal(run([f2[0]]).ajuste.confianza, 0, 'con una sola confirmación no sube');
  assert.ok(run([...f2, sen('apalancamiento-alto', 'riesgo', { grupo: 'c' }), sen('x', 'riesgo', { grupo: 'd' })]).ajuste.confianza < 0, 'riesgos confirmados en una tesis alcista bajan la confianza');
  assert.equal(run([sen('a', 'revision', { unidades: 0 }), sen('b', 'revision', { unidades: 0 })]).ajuste.confianza, 0, 'las revisiones no cambian la confianza');
  assert.ok(Math.abs(run(f2).ajuste.confianza) <= p.confianzaMax);
});

test('«Sin datos suficientes» no se altera y la ausencia de datos no puntúa', () => {
  const r = P.aplicarContable({ base: { verdict: 'Neutral', score: 50, confidence: 0.7 }, lectura: null, p: M.contable, decidir: () => 'Neutral' });
  assert.equal(r, null);
  conDatos(() => { assert.equal(analyze('KO') && analyze('KO').score != null, true); });
});

test('las carteras tienen consecuencias distintas y la de control no usa la contabilidad', () => {
  const lectura = { doc: doc('X', [sen('apalancamiento-alto', 'riesgo', { severidad: 'alta', unidades: 1 })]) };
  const cfg = loadLaneConfig(); assert.deepEqual(cfg.warnings, []);
  const L = Object.fromEntries(cfg.lanes.map((l) => [l.id, l]));
  assert.equal(L['sin-contable'].overrides.contable.activo, false);
  const calc = (id) => { useLaneMandate(L[id].overrides); try { return P.aplicarContable({ base: { verdict: 'Neutral', score: 60, confidence: 0.8 }, lectura, p: M.contable, decidir: () => 'Neutral' }); } finally { useMainMandate(); } };
  assert.equal(calc('sin-contable'), null);
  assert.ok(calc('prudente').ajuste.puntos < calc('agresiva').ajuste.puntos, 'la prudente resta más por un riesgo confirmado que la agresiva');
  // la memoria del análisis distingue mandatos: la misma empresa se analiza distinto en la cartera de control
  conDatos(() => {
    escribir(doc('AAPL', [sen('apalancamiento-alto', 'riesgo', { severidad: 'alta', unidades: 1 })]));
    const principal = analyze('AAPL').integracion.estado;
    useLaneMandate(L['sin-contable'].overrides); const control = analyze('AAPL'); useMainMandate();
    assert.equal(principal, 'aplicado'); assert.equal('integracion' in control, false);
  });
  sinFicheros();
});

test('el mandato valida los parámetros contables', () => {
  const v = validate({ contable: { puntosMaxRiesgo: 99, confianzaMax: 'mucho', activo: 'sí' } });
  assert.equal(v.warnings.length, 3);
  assert.equal(v.values.contable.puntosMaxRiesgo, 5); assert.equal(v.values.contable.activo, true);
});

test('separación de responsabilidades: solo analysis.js usa el puente, el puente solo lee y las decisiones no conocen al agente contable', () => {
  const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const js = fs.readdirSync(raiz).filter((f) => f.endsWith('.js'));
  for (const f of js) {
    const s = fs.readFileSync(path.join(raiz, f), 'utf8');
    assert.doesNotMatch(s, /from ['"]\.\/contable\/|from ['"]\.\.\/contable/, `${f} importa código del agente contable`);
    if (f !== 'analysis.js' && f !== 'contable-puente.js') assert.doesNotMatch(s, /contable-puente/, `${f} no debe conocer el puente`);
  }
  const puente = fs.readFileSync(path.join(raiz, 'contable-puente.js'), 'utf8');
  assert.doesNotMatch(puente, /writeFile|appendFile|unlink|rename|mkdir|placeOrder|addLimitOrder/, 'el puente no escribe ni crea órdenes');
  assert.deepEqual([...puente.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]).sort(), ['node:fs', 'node:path'], 'el puente no importa ningún módulo de carteras ni de órdenes');
  assert.match(fs.readFileSync(path.join(raiz, 'rules.js'), 'utf8'), /r\.fuente !== 'contable'/, 'una razón contable no cuenta para abrir una compra');
});

test('cambiar de veredicto exige ≥2 señales verificadas e independientes: una métrica aislada no abre ni cierra posiciones', () => {
  const decidir = (x) => (x >= 66 ? 'Atractiva' : x <= 38 ? 'Evitar' : 'Neutral');
  const run = (verdict, score, senales) => P.aplicarContable({ base: { verdict, score, confidence: 0.8 }, lectura: { doc: doc('X', senales) }, p: { ...M.contable, puntosMaxRiesgo: 15, puntosMaxFortaleza: 15 }, decidir });
  const f = (id, dimension) => sen(id, 'fortaleza', { dimension, grupo: id, severidad: 'alta', unidades: 1 });
  const r = (id, dimension) => sen(id, 'riesgo', { dimension, grupo: id, severidad: 'alta', unidades: 1 });
  // una sola fortaleza (+3,75) llevaría 63 → 66,75 (Atractiva): se frena
  let x = run('Neutral', 63, [f('a', 'caja')]);
  assert.equal(x.integrado.verdict, 'Neutral'); assert.ok(x.integrado.score <= 66); assert.ok(x.cambios.some((c) => /no basta/.test(c)));
  // dos fortalezas de dimensiones distintas sí pueden
  x = run('Neutral', 63, [f('a', 'caja'), f('b', 'solvencia')]); assert.equal(x.integrado.verdict, 'Atractiva');
  // dos de la misma dimensión no son independientes
  x = run('Neutral', 63, [f('a', 'caja'), f('b', 'caja')]); assert.equal(x.integrado.verdict, 'Neutral');
  // un solo riesgo no empuja a «Evitar» (que vende la posición); dos independientes sí
  x = run('Neutral', 40, [r('a', 'solvencia')]); assert.equal(x.integrado.verdict, 'Neutral'); assert.ok(x.integrado.score >= 39);
  x = run('Neutral', 40, [r('a', 'solvencia'), r('b', 'caja')]); assert.equal(x.integrado.verdict, 'Evitar');
  // sin puntos no hay cambio de veredicto por redondeo
  x = run('Neutral', 65.6, []); assert.equal(x.integrado.verdict, 'Neutral'); assert.equal(x.integrado.score, orig(65.6));
});
const orig = (v) => Math.round(v);
