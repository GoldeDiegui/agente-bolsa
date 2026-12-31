// Pruebas de las señales contables para el agente bursátil y del contrato entre ambos agentes (datos sintéticos: demuestran reglas y garantías, no que mejoren las tesis).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { construirInforme } from '../src/informe.js';
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { normalizarCacheRepo } from '../src/fuentes/yahoo.js';
import { guardarInforme } from '../src/almacen.js';
import { construirSenales, validarSenales, huellaSenales } from '../integracion/senales.js';
import { generarSenales, leerSenales, listarSenales } from '../integracion/ejecutar.js';
import { originalDe, leerOriginales } from '../shadow/ejecutar.js';
import { companyFactsSintetico, cacheRepoSintetica, metaIndustrial, metaIbex, AHORA } from './fixtures.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const informeSec = (meta = metaIndustrial, opts) => construirInforme({ sec: normalizarCompanyFacts(companyFactsSintetico(opts), { obtenido: '2024-03-05' }), actualizadoEn: '2024-03-05T00:00:00Z' }, meta, { ahora: AHORA });
const informeIbex = () => construirInforme({ yahoo: normalizarCacheRepo(cacheRepoSintetica()), actualizadoEn: '2024-03-05T00:00:00Z' }, metaIbex, { ahora: AHORA });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'senales-'));

test('informe apto: señales con evidencia trazable, sin recomendaciones y con huella válida', () => {
  const d = construirSenales(informeSec(), { ahora: AHORA });
  assert.equal(d.apto, true); assert.equal(d.influyeEnDecisiones, false);
  assert.ok(d.senales.length > 0, 'la empresa sintética tiene fortalezas');
  for (const s of d.senales.filter((x) => x.tipo !== 'revision')) {
    assert.ok(s.evidencia.length > 0, s.id); assert.equal(s.verificacion, 'verificada_en_fuente_oficial');
    for (const e of s.evidencia) assert.ok('metrica' in e && 'valor' in e && 'periodo' in e && 'fuente' in e && 'formula' in e && 'estado' in e && 'confianza' in e && 'publicadoEn' in e, `${s.id}: evidencia incompleta`);
  }
  for (const k of ['veredicto', 'puntuacion', 'recomendacion', 'orden', 'pesos']) assert.ok(!(k in d));
  assert.deepEqual(validarSenales(d), { ok: true, errores: [] });
});

test('informe no apto (IBEX/Yahoo) o caducado: sin señales (la ausencia no es una señal)', () => {
  const ibex = construirSenales(informeIbex(), { ahora: AHORA });
  assert.equal(ibex.apto, false); assert.deepEqual(ibex.senales, []); assert.ok(ibex.motivosNoApto.length);
  const caducado = construirSenales(informeSec(), { ahora: AHORA + 400 * 86400e3 });
  assert.equal(caducado.apto, false); assert.deepEqual(caducado.senales, []);
  assert.equal(construirSenales(null, { ahora: AHORA }).apto, false);
});

test('anomalías contables o de datos → revisión sin puntos; evidencia no verificada → no puntúa; duplicados cuentan una vez', () => {
  const inf = informeSec();
  inf.evaluacion.anomalias.push({ id: 'inventarios-acumulados', titulo: 'Acumulación de inventarios', severidad: 'media', categoria: 'contable', detalle: 'x', evidencia: [{ ref: 'dio', periodo: '2023-12-31', valor: 120 }], estado: 'calculado', confianza: 'alta' },
    { id: 'fuentes-discrepan', titulo: 'Fuentes discrepan', severidad: 'media', categoria: 'datos', detalle: 'y', evidencia: [], estado: 'calculado', confianza: 'alta' },
    { id: 'caja-operativa-negativa', titulo: 'Caja operativa negativa', severidad: 'alta', categoria: 'caja', detalle: 'z', evidencia: [{ ref: 'conversionCaja', periodo: '2023-12-31', valor: -0.4 }], estado: 'calculado', confianza: 'alta' });
  inf.evaluacion.debilidades.push({ id: 'conversion-baja', texto: 'Baja conversión', evidencia: [{ ref: 'conversionFcf', periodo: '2023-12-31', valor: 0.3 }], confianza: 'alta' }, { id: 'conversion-baja', texto: 'Baja conversión (duplicada)', evidencia: [{ ref: 'conversionFcf', periodo: '2023-12-31', valor: 0.3 }], confianza: 'alta' });
  const d = construirSenales(inf, { ahora: AHORA }), por = (id) => d.senales.filter((s) => s.id === id);
  for (const id of ['inventarios-acumulados', 'fuentes-discrepan']) { assert.equal(por(id)[0].tipo, 'revision'); assert.equal(por(id)[0].unidades, 0); assert.ok(por(id)[0].motivoRevision); }
  assert.equal(por('caja-operativa-negativa')[0].unidades, 1, 'deterioro de caja confirmado = severidad alta');
  assert.equal(por('conversion-baja').filter((s) => s.tipo === 'riesgo').length, 1, 'la misma realidad no se cuenta dos veces');
  assert.ok(validarSenales(d).ok);
  // evidencia sin verificación oficial: se revisa, no puntúa
  const inf2 = informeSec(); inf2.calidadDatos.aptitudDecisionesInversion.informacionContableVerificada = false;
  const d2 = construirSenales(inf2, { ahora: AHORA });
  assert.ok(d2.senales.every((s) => s.tipo === 'revision' && s.unidades === 0));
});

test('el contrato rechaza señales manipuladas', () => {
  const d = construirSenales(informeSec(), { ahora: AHORA });
  const mal = (f) => validarSenales(f(JSON.parse(JSON.stringify(d)))).ok;
  assert.equal(mal((x) => { x.influyeEnDecisiones = true; return x; }), false);
  assert.equal(mal((x) => { x.veredicto = 'Atractiva'; return x; }), false);
  assert.equal(mal((x) => { x.senales[0].evidencia = []; return x; }), false);
  assert.equal(mal((x) => { x.senales[0].verificacion = 'no_verificada'; return x; }), false);
  assert.equal(mal((x) => { x.apto = false; return x; }), false);
  assert.equal(mal((x) => { x.senales.push({ id: 'r', tipo: 'revision', unidades: 1, evidencia: [] }); return x; }), false);
  assert.equal(mal((x) => { x.calidad = 'bajo'; return x; }), false, 'la huella detecta cambios');
});

test('ejecución: escribe solo en <dir>/integracion, purga lo antiguo, falla en cerrado y no da por bueno un lote vacío', () => {
  const dir = tmp();
  assert.equal(generarSenales({ dir, ahora: AHORA }).estado, 'vacio', 'sin informes no es un éxito');
  guardarInforme(informeSec(), dir); guardarInforme(informeSec({ ...metaIndustrial, simbolo: 'OTRA' }), dir);
  const antes = fs.readdirSync(dir).sort();
  const r = generarSenales({ dir, ahora: AHORA });
  assert.equal(r.estado, 'ok'); assert.equal(r.procesados, 2); assert.deepEqual(r.errores, []);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...antes, 'integracion'].sort(), 'solo aparece la carpeta integracion');
  assert.equal(listarSenales(dir).length, 2);
  // un valor que desaparece no deja señales antiguas
  fs.unlinkSync(path.join(dir, 'informes', 'OTRA.json'));
  const r2 = generarSenales({ dir, ahora: AHORA });
  assert.equal(r2.purgados, 1); assert.equal(leerSenales('OTRA', dir), null);
  // un informe corrupto (no genera señales válidas) elimina las señales previas de ese valor
  const f = path.join(dir, 'informes', 'SYN.json'); const inf = JSON.parse(fs.readFileSync(f, 'utf8')); inf.empresa = { ...inf.empresa };
  assert.ok(leerSenales('SYN', dir));
  fs.writeFileSync(f, JSON.stringify({ ...inf, evaluacion: { ...inf.evaluacion, anomalias: 5 } }));
  const r3 = generarSenales({ dir, ahora: AHORA });
  assert.equal(r3.errores.length, 1); assert.equal(leerSenales('SYN', dir), null, 'no sobrevive un documento antiguo');
});

test('shadow: la comparación parte del análisis original (antes de aplicar la contabilidad), sin circularidad', () => {
  const integrado = { symbol: 'X', verdict: 'Neutral', score: 66, confidence: 0.75, reasons: [{ type: 'pos', text: 'Ingresos creciendo +10,0 % anual' }, { type: 'neg', text: 'Contabilidad: algo', fuente: 'contable' }], integracion: { estado: 'aplicado', original: { verdict: 'Atractiva', score: 71, confidence: 0.8 } } };
  const o = originalDe(integrado);
  assert.equal(o.verdict, 'Atractiva'); assert.equal(o.score, 71); assert.equal(o.confidence, 0.8);
  assert.deepEqual(o.reasons.map((r) => r.text), ['Ingresos creciendo +10,0 % anual']); assert.ok(!('integracion' in o));
  const sinInt = { symbol: 'Y', verdict: 'Cara', score: 30, reasons: [] };
  assert.equal(originalDe(sinInt), sinInt);
});

test('shadow: una ejecución que no procesa nada no es un éxito y un fallo no deja un documento antiguo', async () => {
  const { generarShadow } = await import('../shadow/ejecutar.js');
  const dir = tmp(), est = tmp();
  fs.mkdirSync(path.join(est, 'site'), { recursive: true }); fs.writeFileSync(path.join(est, 'site', 'analyses.json'), JSON.stringify({ updatedAt: AHORA, analyses: {} }));
  const vacio = generarShadow({ dir, dirEstado: est, ahora: AHORA });
  assert.equal(vacio.estado, 'vacio'); assert.equal(vacio.procesados, 0);
  fs.mkdirSync(path.join(dir, 'shadow'), { recursive: true }); fs.writeFileSync(path.join(dir, 'shadow', 'FALLA.json'), JSON.stringify({ esquema: 'shadow-1', simbolo: 'FALLA' }));
  const an = (s) => ({ symbol: s, name: s, verdict: 'Neutral', score: 50, confidence: 0.7, scores: {}, reasons: [] });
  fs.writeFileSync(path.join(est, 'site', 'analyses.json'), JSON.stringify({ updatedAt: AHORA, analyses: { FALLA: an('FALLA'), OK: an('OK') } }));
  guardarInforme(informeSec({ ...metaIndustrial, simbolo: 'OK' }), dir);
  const roto = informeSec({ ...metaIndustrial, simbolo: 'FALLA' }); roto.evaluacion.anomalias = 5; guardarInforme(roto, dir);
  const r = generarShadow({ dir, dirEstado: est, ahora: AHORA });
  assert.equal(r.procesados, 1, JSON.stringify(r)); assert.deepEqual(r.errores.map((e) => e.simbolo), ['FALLA']);
  assert.ok(!fs.existsSync(path.join(dir, 'shadow', 'FALLA.json')), 'el documento de un valor cuya generación falla no sobrevive');
  // un valor que ya no está en el análisis original tampoco conserva su documento
  fs.writeFileSync(path.join(dir, 'shadow', 'ANTIGUO.json'), JSON.stringify({ esquema: 'shadow-1', simbolo: 'ANTIGUO', contable: {}, comparacion: { impactoPotencial: 'x', confianza: {}, confirmadas: [], cambiadas: [], riesgosAdicionales: [], posiblesErroresOriginal: [] } }));
  const r2 = generarShadow({ dir, dirEstado: est, ahora: AHORA });
  assert.ok(r2.purgados >= 1); assert.ok(!fs.existsSync(path.join(dir, 'shadow', 'ANTIGUO.json')));
});

// ---- contrato entre agentes: lo que genera el agente contable lo lee y aplica el agente bursátil ----
test('contrato: las señales generadas por el agente contable son aceptadas por el puente del agente bursátil', async () => {
  const dir = tmp();
  guardarInforme(informeSec({ ...metaIndustrial, simbolo: 'SYN' }), dir);
  guardarInforme(informeIbex(), dir);
  generarSenales({ dir, ahora: AHORA });
  const puente = await import(pathToFileURL(path.join(RAIZ, 'contable-puente.js')).href);
  const p = { activo: true, puntosMaxRiesgo: 5, puntosMaxFortaleza: 5, confianzaMax: 0.05, diasMax: 4 };
  const ok = puente.leerSenales('SYN', { ahora: AHORA, dir: path.join(dir, 'integracion') });
  assert.ok(ok.doc, ok.motivo);
  const r = puente.aplicarContable({ base: { verdict: 'Neutral', score: 60, confidence: 0.8 }, lectura: ok, p, decidir: () => 'Neutral', ahora: AHORA });
  assert.equal(r.estado, 'aplicado'); assert.ok(r.integrado.score >= 60); assert.equal(r.original.score, 60);
  assert.ok(r.usadas.every((u) => u.evidencia.length && u.verificacion === 'verificada_en_fuente_oficial'));
  const ibex = puente.aplicarContable({ base: { verdict: 'Neutral', score: 60, confidence: 0.8 }, lectura: puente.leerSenales('SYN.MC', { ahora: AHORA, dir: path.join(dir, 'integracion') }), p, decidir: () => 'Neutral', ahora: AHORA });
  assert.equal(puente.leerSenales('SYN.MC', { ahora: AHORA, dir: path.join(dir, 'integracion') }).doc, undefined); // el IBEX 35 ya no genera señales
  assert.equal(ibex.estado, 'sin_informe'); assert.equal(ibex.integrado.score, 60); assert.equal(ibex.ajuste.puntos, 0);
  assert.equal(puente.razonesContables(ibex).length, 0);
});

test('aislamiento: el agente contable no importa código del agente bursátil', () => {
  for (const d of ['src', 'src/fuentes', 'src/narrador', 'shadow', 'integracion']) for (const f of fs.readdirSync(path.join(RAIZ, 'contable', d)).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(RAIZ, 'contable', d, f), 'utf8');
    for (const m of s.matchAll(/from ['"](\.[^'"]+)['"]/g)) assert.ok(path.resolve(RAIZ, 'contable', d, m[1]).startsWith(path.join(RAIZ, 'contable')), `${d}/${f} importa fuera de contable/: ${m[1]}`);
  }
});
