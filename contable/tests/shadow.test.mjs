// Pruebas de la capa SHADOW (comparación original vs enriquecido). Datos sintéticos: demuestran el comportamiento de las reglas y las garantías de aislamiento,
// NO que la información contable mejore las tesis (eso solo puede medirse con datos reales y tiempo; ver SHADOW.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { construirInforme } from '../src/informe.js';
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { normalizarCacheRepo, unirYahoo } from '../src/fuentes/yahoo.js';
import { guardarInforme } from '../src/almacen.js';
import { construirShadow, validarShadow, textoShadow, huella } from '../shadow/shadow.js';
import { generarShadow, leerShadow, listarShadow } from '../shadow/ejecutar.js';
import { companyFactsSintetico, cacheRepoSintetica, metaIndustrial, metaIbex, AHORA } from './fixtures.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// los márgenes TTM contables (el proveedor publica los de los últimos 12 meses): se inyectan porque la empresa sintética no tiene los cuatro trimestres completos
const conTtm = (inf, m = { margenNeto: 0.15, margenOperativo: 0.2 }) => { inf.calculos.ttm = { disponible: true, desde: '2023-01-01', hasta: '2023-12-31', items: {}, metricas: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { v, estado: 'calculado', confianza: 'alta', formula: k }])) }; return inf; };
const informeSec = (meta = metaIndustrial, opts) => conTtm(construirInforme({ sec: normalizarCompanyFacts(companyFactsSintetico(opts), { obtenido: '2024-03-05' }), actualizadoEn: '2024-03-05T00:00:00Z' }, meta, { ahora: AHORA }));
const informeIbex = () => construirInforme({ yahoo: normalizarCacheRepo(cacheRepoSintetica()), actualizadoEn: '2024-03-05T00:00:00Z' }, metaIbex, { ahora: AHORA });
const original = (simbolo = 'SYN', { verdict = 'Atractiva', reasons } = {}) => ({ symbol: simbolo, name: 'Sintética', sector: 'Tecnología', market: 'S&P 500', verdict, score: 71, confidence: 0.9, scores: { valuation: 60, growth: 70, quality: 80 },
  reasons: reasons ?? [{ type: 'pos', text: 'Ingresos creciendo +10,0 % anual' }, { type: 'pos', text: 'Margen neto 15,0 %' }, { type: 'info', text: 'Deuda/recursos propios 0,40' }], redFlags: 0, source: 'yahoo', dataAgeH: 3 });
const M_OK = { netMargin: 15, opMargin: 20, roe: 19, revGrowth: 10, epsGrowth: 10, currentRatio: 1.67 };
const construir = (o = {}) => construirShadow({ simbolo: 'SYN', original: original(), proveedor: M_OK, informe: informeSec(), originalActualizadoEn: '2024-03-10T00:00:00Z', ahora: AHORA, ...o });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('informe apto: sección contable con estado/periodo/fuente por métrica, original intacto y sin campos de decisión', () => {
  const d = construir();
  assert.equal(validarShadow(d).ok, true, JSON.stringify(validarShadow(d).errores));
  assert.equal(d.influyeEnDecisiones, false); assert.equal(d.modo, 'experimental'); assert.match(d.aviso, /NO interviene en las decisiones/);
  assert.equal(d.original.veredicto, 'Atractiva'); assert.equal(d.original.puntuacion, 71);
  assert.ok(d.contable.apto && d.contable.metricas.length > 5);
  for (const m of d.contable.metricas) { assert.ok(m.estado); assert.ok(m.periodo); assert.ok(m.formula); }
  for (const k of ['veredictoEnriquecido', 'puntuacionEnriquecida', 'recomendacion', 'orden', 'pesos']) { assert.ok(!(k in d)); assert.ok(!(k in d.comparacion)); }
  assert.ok(d.comparacion.aporte.some((a) => a.id === 'ndEbitda'), 'aporta métricas que el original no tiene');
});

test('comparación numérica: coincidencias, matices y posibles errores del original (sin corregirlo)', () => {
  const ok = construir();
  assert.ok(ok.comparacion.confirmadas.some((c) => c.id === 'margenNeto'));
  const mal = construir({ proveedor: { ...M_OK, netMargin: 40, roe: 19 } });
  const c = mal.comparacion.comprobaciones.find((x) => x.id === 'margenNeto');
  assert.equal(c.resultado, 'discrepa');
  assert.ok(mal.comparacion.posiblesErroresOriginal.some((e) => e.id === 'margenNeto' && /no se corrige automáticamente/.test(e.texto)));
  assert.equal(mal.original.razones.length, 3, 'el original no se toca');
  const matiza = construir({ proveedor: { ...M_OK, netMargin: 18.5 } }).comparacion.comprobaciones.find((x) => x.id === 'margenNeto');
  assert.equal(matiza.resultado, 'matiza');
});

test('periodos distintos (ROE, crecimientos del proveedor frente a ejercicio cerrado): «no comparable», nunca discrepancia ni posible error', () => {
  // caso real que destapó la primera ejecución (CAT): el proveedor da crecimientos del último trimestre/TTM y la contabilidad el ejercicio cerrado
  const d = construir({ proveedor: { ...M_OK, roe: 56, revGrowth: 17.3, epsGrowth: 46 } });
  for (const id of ['roe', 'crecimientoIngresos', 'crecimientoBpa']) assert.equal(d.comparacion.comprobaciones.find((x) => x.id === id).resultado, 'no_comparable', id);
  assert.deepEqual(d.comparacion.posiblesErroresOriginal, []);
  assert.ok(!d.comparacion.cambiadas.some((c) => ['roe', 'crecimientoIngresos', 'crecimientoBpa'].includes(c.id)));
  assert.ok(d.comparacion.incertidumbres.some((i) => /No comparables \(periodos distintos/.test(i)));
  assert.notEqual(d.comparacion.confianza.sentido, 'disminuye');
  const sinTtm = construir({ informe: (() => { const i = informeSec(); i.calculos.ttm = { disponible: false }; return i; })() });
  assert.ok(sinTtm.comparacion.comprobaciones.filter((x) => ['margenNeto', 'margenOperativo'].includes(x.id)).every((x) => x.resultado === 'no_comparable'));
  assert.equal(sinTtm.comparacion.confianza.sentido, 'se_mantiene', 'sin comprobaciones de la misma base no se aumenta la confianza');
});

test('margen operativo del proveedor (trimestre en Yahoo, 12 meses en Finnhub) y lectura de ingresos con otro periodo: contexto, nunca contradicción ni posible error', () => {
  const d = construir({ proveedor: { ...M_OK, opMargin: 40 }, original: original('SYN', { reasons: [{ type: 'pos', text: 'Ingresos creciendo +30,0 % anual' }] }), informe: (() => { const i = informeSec(); i.calculos.ttm.metricas.margenOperativo.v = 0.10; return i; })() });
  assert.equal(d.comparacion.comprobaciones.find((x) => x.id === 'margenOperativo').resultado, 'no_comparable');
  assert.deepEqual(d.comparacion.posiblesErroresOriginal, []);
  assert.ok(!d.comparacion.cambiadas.some((c) => c.id === 'margenOperativo' || c.id === 'razon-crecimiento de ingresos'));
});

test('la confianza NO sube por tener más datos: solo con calidad «alta» y ≥2 confirmaciones sin contradicciones', () => {
  const alto = construir();
  assert.equal(alto.contable.calidad.nivel, 'alto');
  assert.equal(alto.comparacion.confianza.sentido, 'aumenta');
  const inf = informeSec(); inf.calidadDatos.nivel = 'medio';
  const medio = construir({ informe: inf });
  assert.equal(medio.comparacion.confianza.sentido, 'se_mantiene');
  assert.match(medio.comparacion.confianza.motivos[0], /no es «alta»/);
  const sinMetricas = construir({ proveedor: null });
  assert.equal(sinMetricas.comparacion.confianza.sentido, 'se_mantiene');
  assert.ok(sinMetricas.comparacion.incertidumbres.some((i) => /misma base temporal/.test(i)));
});

test('contradicción cualitativa (liquidez) → «cuestiona» y la confianza disminuye', () => {
  const d = construir({ original: original('SYN', { reasons: [{ type: 'neg', text: 'Liquidez ajustada (ratio corriente 0,80)' }] }), proveedor: null });
  assert.ok(d.comparacion.cambiadas.some((c) => c.tipo === 'contradice' && /liquidez/.test(c.texto)));
  assert.equal(d.comparacion.impactoPotencial, 'cuestiona'); assert.equal(d.comparacion.confianza.sentido, 'disminuye');
  assert.equal(validarShadow(d).ok, true);
});

test('informe NO apto (IBEX / Yahoo): fail-closed, sin cifras en la comparación y con la referencia etiquetada', () => {
  const inf = informeIbex();
  assert.equal(inf.calidadDatos.aptitudDecisionesInversion.apta, false);
  const d = construirShadow({ simbolo: 'SYN.MC', original: original('SYN.MC'), proveedor: M_OK, informe: inf, ahora: AHORA });
  assert.equal(validarShadow(d).ok, true, JSON.stringify(validarShadow(d).errores));
  assert.equal(d.contable.apto, false); assert.deepEqual(d.contable.metricas, []); assert.deepEqual(d.contable.fortalezas, []);
  assert.match(d.contable.referenciaNoVerificada.etiqueta, /NO VERIFICADO/);
  assert.equal(d.comparacion.impactoPotencial, 'sin_evidencia_verificada'); assert.equal(d.comparacion.confianza.sentido, 'se_mantiene');
  for (const k of ['aporte', 'confirmadas', 'cambiadas', 'riesgosAdicionales', 'posiblesErroresOriginal', 'comprobaciones']) assert.deepEqual(d.comparacion[k], [], k);
  assert.ok(d.contable.motivosNoApto.length > 0);
});

test('informe caducado: deja de ser apto aunque lo fuera', () => {
  const d = construir({ ahora: AHORA + 400 * 86400e3 });
  assert.equal(d.contable.apto, false); assert.ok(d.contable.motivosNoApto.some((m) => /caducado/.test(m)));
  assert.equal(d.comparacion.confianza.sentido, 'se_mantiene'); assert.equal(validarShadow(d).ok, true);
});

test('informe incompleto, ausente o sin análisis original: no rompe nada y se declara', () => {
  const sin = construir({ informe: null });
  assert.equal(sin.contable.disponible, false); assert.equal(validarShadow(sin).ok, true);
  const roto = construir({ informe: { empresa: { simbolo: 'SYN' }, calidadDatos: {}, evaluacion: {}, calculos: {} } });
  assert.equal(roto.contable.apto, false); assert.equal(validarShadow(roto).ok, true);
  const parcial = informeSec(); delete parcial.calculos.anual; delete parcial.evaluacion;
  assert.doesNotThrow(() => construir({ informe: parcial }));
  const sinOriginal = construirShadow({ simbolo: 'SYN', original: null, informe: informeSec(), ahora: AHORA });
  assert.equal(sinOriginal.comparacion.impactoPotencial, 'sin_original'); assert.equal(validarShadow(sinOriginal).ok, true);
});

test('métricas ausentes: se listan como ausentes, nunca se estiman ni se muestran con valor', () => {
  const d = construir();
  assert.ok(d.contable.ausentes.length > 0);
  for (const a of d.contable.ausentes) { assert.ok(a.motivo); assert.ok(!d.contable.metricas.some((m) => m.id === a.id)); }
});

test('contrato: se rechazan manipulaciones (original alterado, campos de decisión, no apto con cifras, confianza sin base)', () => {
  const d = JSON.parse(JSON.stringify(construir()));
  const t = (f) => { const c = JSON.parse(JSON.stringify(d)); f(c); return validarShadow(c); };
  assert.match(t((c) => { c.original.puntuacion = 99; }).errores.join(), /huella del original/);
  assert.match(t((c) => { c.veredictoEnriquecido = 'Atractiva'; }).errores.join(), /prohibido/);
  assert.match(t((c) => { c.influyeEnDecisiones = true; }).errores.join(), /influyeEnDecisiones/);
  assert.match(t((c) => { c.contable.apto = false; }).errores.join(), /no apto con cifras|no apto usado/);
  assert.match(t((c) => { c.contable.calidad.nivel = 'medio'; }).errores.join(), /solo puede aumentar/);
});

test('tres sectores (financiero, industrial, tecnológico) generan documentos válidos; el financiero declara lo que no aplica', () => {
  const metas = [{ ...metaIndustrial, simbolo: 'BNK', sector: 'Finanzas', perfil: 'financiero' }, { ...metaIndustrial, simbolo: 'IND', sector: 'Industria' }, { ...metaIndustrial, simbolo: 'TEC', sector: 'Tecnología' }];
  for (const meta of metas) {
    const inf = informeSec(meta);
    const d = construirShadow({ simbolo: meta.simbolo, original: original(meta.simbolo), proveedor: M_OK, informe: inf, ahora: AHORA });
    assert.equal(validarShadow(d).ok, true, `${meta.simbolo}: ${validarShadow(d).errores}`);
    assert.equal(d.contable.disponible, true);
    if (meta.perfil === 'financiero') assert.ok(d.comparacion.incertidumbres.some((i) => /ratios bancarios|Perfil financiero/i.test(i)) || d.contable.limitaciones.some((l) => /financiero/i.test(l)));
  }
});

test('el texto de consola refleja el modo experimental y la tesis original', () => {
  const t = textoShadow(construir());
  assert.match(t, /COMPARACIÓN DE REFERENCIA/); assert.match(t, /ORIGINAL: Atractiva/); assert.match(t, /IMPACTO POTENCIAL/);
});

function montarEstado(dir, simbolos) {
  fs.mkdirSync(path.join(dir, 'site'), { recursive: true }); fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'site', 'analyses.json'), JSON.stringify({ updatedAt: AHORA, analyses: Object.fromEntries(simbolos.map((s) => [s, original(s)])) }));
  fs.writeFileSync(path.join(dir, 'data', 'fundamentals.json'), JSON.stringify({ fundamentals: Object.fromEntries(simbolos.map((s) => [s, { m: M_OK }])) }));
  fs.writeFileSync(path.join(dir, 'data', 'state.json'), JSON.stringify({ positions: { SYN: { shares: 10 } }, cash: 1234 }));
}
test('ejecución: escribe SOLO en <dir>/shadow, no toca el estado del agente bursátil, es idempotente y guarda historial solo si algo cambia', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-')), est = path.join(tmp, 'estado'), dir = path.join(tmp, 'datos');
  montarEstado(est, ['SYN', 'SYN2']);
  guardarInforme(informeSec(), dir);
  const antes = ['site/analyses.json', 'data/fundamentals.json', 'data/state.json'].map((f) => sha(path.join(est, f)));
  const r = generarShadow({ dir, dirEstado: est, ahora: AHORA });
  assert.equal(r.procesados, 2); assert.deepEqual(r.errores, []);
  assert.deepEqual(['site/analyses.json', 'data/fundamentals.json', 'data/state.json'].map((f) => sha(path.join(est, f))), antes, 'el estado del agente bursátil queda byte a byte igual');
  assert.equal(fs.readdirSync(est).sort().join(), 'data,site');
  const ficheros = []; (function rec(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); f.isDirectory() ? rec(p) : ficheros.push(path.relative(dir, p)); } })(dir);
  assert.ok(ficheros.every((f) => f.startsWith('shadow') || f.startsWith('informes')), ficheros.join());
  assert.equal(leerShadow('SYN', dir).comparacion.confianza.sentido, 'aumenta'); assert.equal(leerShadow('SYN2', dir).contable.disponible, false);
  assert.equal(listarShadow(dir).length, 2);
  const idx = JSON.parse(fs.readFileSync(path.join(dir, 'shadow', 'indice.json'), 'utf8'));
  assert.equal(idx.total, 2); assert.equal(idx.influyeEnDecisiones, false); assert.equal(idx.resumen.conInformeApto, 1);
  const hist = () => fs.readdirSync(path.join(dir, 'shadow', 'historial', 'SYN'));
  assert.equal(hist().length, 1);
  generarShadow({ dir, dirEstado: est, ahora: AHORA + 86400e3 });
  assert.equal(hist().length, 1, 'sin cambios no se duplica el historial');
  const doc = JSON.parse(fs.readFileSync(path.join(est, 'site', 'analyses.json'), 'utf8')); doc.analyses.SYN.verdict = 'Neutral'; fs.writeFileSync(path.join(est, 'site', 'analyses.json'), JSON.stringify(doc));
  generarShadow({ dir, dirEstado: est, ahora: AHORA + 2 * 86400e3 });
  assert.equal(hist().length, 2, 'si cambia el original o el informe, se guarda una instantánea nueva (original y enriquecido siguen separados)');
});

test('sin estado del agente bursátil no hay nada que comparar (no inventa un original) y no escribe nada', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-')); 
  const r = generarShadow({ dir, dirEstado: path.join(dir, 'no-existe') });
  assert.equal(r.estado, 'sin_original'); assert.equal(fs.existsSync(path.join(dir, 'shadow')), false);
});

test('el módulo shadow no importa nada del agente bursátil ni escribe fuera de su carpeta', () => {
  for (const f of fs.readdirSync(path.join(RAIZ, 'contable', 'shadow')).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(RAIZ, 'contable', 'shadow', f), 'utf8');
    for (const m of s.matchAll(/from '([^']+)'/g)) assert.ok(m[1].startsWith('node:') || m[1].startsWith('./') || m[1].startsWith('../src/'), `${f} importa ${m[1]}`);
    assert.doesNotMatch(s, /writeFileSync\([^)]*(state\.json|carteras|mandato|estado)/);
    assert.doesNotMatch(s, /ANTHROPIC|api[_-]?key|process\.env\.[A-Z_]*(KEY|TOKEN|SECRET)/i, `${f} no debe manejar secretos`);
  }
});
