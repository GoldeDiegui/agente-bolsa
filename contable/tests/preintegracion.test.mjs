// Pruebas de NO REGRESIÓN de la fase de preintegración: (1) actualidad, (2) blindaje técnico del IBEX / aptitud para decisiones de inversión.
// Cifras sintéticas: pasar estas pruebas NO valida datos financieros reales (eso lo hace `validar-real`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { construirInforme, validarInforme, resumenCompacto, evaluarActualidad, detectarFrecuencia, evaluarAptitud, ACTUALIDAD } from '../src/informe.js';
import { getContableParaDecision, getContable } from '../src/consulta.js';
import { guardarInforme } from '../src/almacen.js';
import { verificarInforme } from '../src/validacion.js';
import { ESTADOS } from '../src/modelo.js';

const AHORA = Date.parse('2026-12-15T00:00:00Z');
const sec = (v, tag = 't') => ({ v, estado: ESTADOS.VERIFICADO, fuente: 'sec', tag, obtenido: '2026-12-15', presentado: '2026-02-01' });
const yh = (v, tag = 'annualX') => ({ v, estado: ESTADOS.PROVEEDOR, fuente: 'yahoo', tag, obtenido: '2026-12-15' });
const completo = (f) => ({ ingresos: f(100), resultadoOperativo: f(20), beneficioNeto: f(15), flujoOperativo: f(18), capex: f(5), activos: f(200), pasivos: f(110), patrimonio: f(90), patrimonioTotal: f(90), activosCorrientes: f(80), pasivosCorrientes: f(40), efectivo: f(30), deudaCorriente: f(10), deudaLargoPlazo: f(30), amortizaciones: f(4) });
const FINES_Q = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'];
const crudos = (fuente, items, { trimestres = [], anuales = ['2025-12-31', '2024-12-31', '2023-12-31'] } = {}) => ({ [fuente]: { fuente, obtenido: '2026-12-15', moneda: fuente === 'sec' ? 'USD' : 'EUR', anual: Object.fromEntries(anuales.map((f) => [f, items])), trimestral: Object.fromEntries(trimestres.map((f) => [f, { ingresos: items.ingresos, beneficioNeto: items.beneficioNeto }])) } });
const meta = (mercado = 'S&P 500') => ({ simbolo: 'X', nombre: 'X', mercado, sector: 's', perfil: 'industrial', tasaLegal: 0.21, moneda: mercado === 'IBEX 35' ? 'EUR' : 'USD' });
const informe = (fuente, items, opts, mercado) => construirInforme(crudos(fuente, items, opts), meta(mercado), { ahora: AHORA });
const ds = (anual, trimestral) => ({ anual: anual.map((fin) => ({ fin })), trimestral: trimestral.map((fin) => ({ fin })) });
const hoy = '2026-12-15';

// ---------- actualidad ----------
test('actualidad: detecta la frecuencia por la separación entre periodos', () => {
  assert.equal(detectarFrecuencia(ds([], FINES_Q).trimestral).frecuencia, 'trimestral');
  assert.equal(detectarFrecuencia(ds([], ['2026-06-30', '2025-12-31', '2025-06-30', '2024-12-31']).trimestral).frecuencia, 'semestral');
  assert.equal(detectarFrecuencia(ds([], ['2025-12-31', '2024-12-31', '2023-12-31']).trimestral).frecuencia, 'anual');
  assert.equal(detectarFrecuencia(ds([], ['2026-09-30']).trimestral).frecuencia, null);
});
test('actualidad (regresión): ejercicio anual de hace 351 días CON trimestre reciente → alta, y se mide el trimestre, no el anual', () => {
  const a = evaluarActualidad(ds(['2025-12-29'], FINES_Q), hoy);
  assert.equal(a.antiguedadAnualDias, 351); assert.equal(a.periodoReferencia.tipo, 'trimestral'); assert.equal(a.antiguedadReferenciaDias, 76); assert.equal(a.nivel, 'alta');
});
test('actualidad (regresión): ejercicio anual de hace 351-353 días SIN ningún trimestre → ya NO es «alta»', () => {
  for (const fin of ['2025-12-29', '2025-12-27']) {
    const a = evaluarActualidad(ds([fin], []), hoy);
    assert.ok([351, 353].includes(a.antiguedadAnualDias)); assert.equal(a.periodoReferencia.tipo, 'anual'); assert.equal(a.nivel, 'media'); assert.ok(a.motivos.some((m) => /más de 300 días/.test(m)));
  }
});
test('actualidad: empresa semestral con el último semestre de hace 168 días → alta (su ciclo es de 182 días)', () => {
  const a = evaluarActualidad(ds(['2025-12-31'], ['2026-06-30', '2025-12-31', '2025-06-30', '2024-12-31']), hoy);
  assert.equal(a.frecuenciaDetectada, 'semestral'); assert.equal(a.antiguedadReferenciaDias, 168); assert.equal(a.nivel, 'alta');
});
test('actualidad: la misma antigüedad (168 días) en una empresa trimestral SÍ es un retraso (no alta)', () => {
  const a = evaluarActualidad(ds(['2025-12-31'], ['2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30']), hoy);
  assert.equal(a.frecuenciaDetectada, 'trimestral'); assert.notEqual(a.nivel, 'alta');
});
test('actualidad: último trimestre de hace 250 días en empresa trimestral → baja; 200 → media', () => {
  assert.equal(evaluarActualidad(ds(['2025-12-31'], ['2026-04-09', '2026-01-09', '2025-10-09', '2025-07-09']), hoy).nivel, 'baja');
  assert.equal(evaluarActualidad(ds(['2025-12-31'], ['2026-05-29', '2026-02-28', '2025-11-28', '2025-08-29']), hoy).nivel, 'media');
});
test('actualidad: el último anual atrasado respecto de su calendario baja el nivel aunque haya trimestres frescos', () => {
  assert.equal(evaluarActualidad(ds(['2025-05-31'], FINES_Q), hoy).nivel, 'media');   // 563 días
  assert.equal(evaluarActualidad(ds(['2024-03-31'], FINES_Q), hoy).nivel, 'baja');    // 989 días
});
test('actualidad: sin ningún periodo → baja; el umbral usa ciclo + retraso', () => {
  assert.equal(evaluarActualidad(ds([], []), hoy).nivel, 'baja');
  assert.equal(evaluarActualidad(ds(['2025-12-31'], FINES_Q), hoy).umbralDias, ACTUALIDAD.ciclo.trimestral + ACTUALIDAD.retraso.trimestral);
});
test('actualidad: el informe expone periodo de referencia, frecuencia y motivos', () => {
  const inf = informe('sec', completo(sec), { trimestres: FINES_Q });
  const a = inf.calidadDatos.dimensiones.actualidad;
  assert.equal(a.nivel, 'alta'); assert.equal(a.frecuenciaDetectada, 'trimestral'); assert.equal(a.periodoReferencia.fin, '2026-09-30'); assert.ok(a.criterio);
});

// ---------- blindaje: aptitud para decisiones de inversión ----------
test('IBEX solo con Yahoo: nunca apto, aunque la cobertura sea total y la actualidad alta', () => {
  const inf = informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35');
  const q = inf.calidadDatos, apt = q.aptitudDecisionesInversion;
  assert.equal(q.dimensiones.cobertura.nivel, 'alta'); assert.equal(q.dimensiones.actualidad.nivel, 'alta');
  assert.equal(apt.apta, false); assert.equal(apt.estado, 'no_apta'); assert.equal(apt.informacionContableVerificada, false); assert.equal(apt.fuenteOficial, false);
  assert.equal(q.dimensiones.fuente.nivel, 'baja'); assert.equal(q.nivel, 'bajo');
  assert.match(apt.aviso, /NO USAR PARA DECISIONES DE INVERSIÓN/); assert.match(inf.evaluacion.resumen, /NO APTO PARA DECISIONES DE INVERSIÓN/);
  assert.ok(validarInforme(inf).ok, validarInforme(inf).errores.join('|'));
});
test('SEC completa y coherente con trimestre reciente: apta', () => {
  const inf = informe('sec', completo(sec), { trimestres: FINES_Q });
  assert.equal(inf.calidadDatos.aptitudDecisionesInversion.apta, true); assert.equal(inf.calidadDatos.nivel, 'alto');
  assert.ok(validarInforme(inf).ok, validarInforme(inf).errores.join('|'));
});
test('SEC pero con un descuadre de balance: no apta por consistencia', () => {
  const inf = informe('sec', { ...completo(sec), pasivos: sec(150) }, { trimestres: FINES_Q });
  const apt = inf.calidadDatos.aptitudDecisionesInversion;
  assert.equal(apt.apta, false); assert.ok(apt.motivos.some((m) => /consistencia baja/.test(m)));
});
test('manipular el indicador a «apta» en un informe sin fuente oficial lo rechaza el contrato', () => {
  const inf = informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35');
  inf.calidadDatos.aptitudDecisionesInversion = { ...inf.calidadDatos.aptitudDecisionesInversion, apta: true, estado: 'apta', informacionContableVerificada: true };
  const r = validarInforme(inf);
  assert.ok(!r.ok); assert.ok(r.errores.some((e) => /sin fuente oficial nunca puede ser apto/.test(e)));
});
test('quitar el indicador de aptitud, o marcar «verificado» un dato de Yahoo, también se rechaza', () => {
  const a = informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35'); delete a.calidadDatos.aptitudDecisionesInversion;
  assert.ok(validarInforme(a).errores.some((e) => /aptitud/.test(e)));
  const b = informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35'); b.datos.anual[0].items.ingresos.estado = ESTADOS.VERIFICADO;
  assert.ok(validarInforme(b).errores.some((e) => /solo un dato de una fuente oficial/.test(e)));
});
test('«apta» con una dimensión baja o con la aptitud recalculada distinta se rechaza', () => {
  const inf = informe('sec', completo(sec), { trimestres: FINES_Q });
  inf.calidadDatos.dimensiones.fuente.nivel = 'baja';
  assert.ok(validarInforme(inf).errores.some((e) => /incompatible con las dimensiones|no coincide con la recalculada/.test(e)));
});
test('el resumen para consumidores es fail-closed: sin aptitud, «ratios» es null y las cifras van aparte con nombre explícito', () => {
  const no = resumenCompacto(informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35'));
  assert.equal(no.aptoDecisionesInversion, false); assert.equal(no.informacionContableVerificada, false); assert.equal(no.ratios, null);
  assert.ok(no.ratiosSoloReferenciaNoVerificados && no.motivosNoApto.length && no.aviso);
  const si = resumenCompacto(informe('sec', completo(sec), { trimestres: FINES_Q }));
  assert.equal(si.aptoDecisionesInversion, true); assert.ok(si.ratios && si.ratios.margenOperativo === 0.2); assert.equal(si.ratiosSoloReferenciaNoVerificados, null);
});
test('un resumen de un informe antiguo sin indicador se trata como NO apto (fail-closed)', () => {
  const inf = informe('sec', completo(sec), { trimestres: FINES_Q }); delete inf.calidadDatos.aptitudDecisionesInversion;
  const r = resumenCompacto(inf); assert.equal(r.aptoDecisionesInversion, false); assert.equal(r.ratios, null);
});
test('getContableParaDecision: devuelve cifras solo si es apto y vigente; si no, motivos y ninguna cifra', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-apt-'));
  const ibex = informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35'); ibex.empresa.simbolo = 'IBX.MC';
  const us = informe('sec', completo(sec), { trimestres: FINES_Q }); us.empresa.simbolo = 'USA';
  guardarInforme(ibex, dir); guardarInforme(us, dir);
  const ahora = AHORA + 24 * 3600e3;
  const a = getContableParaDecision('IBX.MC', { dir, ahora });
  assert.equal(a.apto, false); assert.ok(a.motivos.length); assert.equal(a.resumen, undefined); assert.equal(a.ratios, undefined);
  const b = getContableParaDecision('USA', { dir, ahora });
  assert.equal(b.apto, true); assert.ok(b.resumen.ratios);
  const caducado = getContableParaDecision('USA', { dir, ahora: AHORA + 60 * 24 * 3600e3 });
  assert.equal(caducado.apto, false); assert.ok(caducado.motivos.some((m) => /caducado/.test(m)));
  assert.equal(getContableParaDecision('NOEXISTE', { dir }).apto, false);
  assert.ok(getContable('IBX.MC', { dir, ahora }));
});
test('evaluarAptitud: sin fuente oficial nunca es apta, sea cual sea el resto', () => {
  const dims = { fuente: 'alta', consistencia: 'alta', actualidad: 'alta', cobertura: 'alta' };
  assert.equal(evaluarAptitud({ tieneFuenteOficial: false, dims, global: 'alta' }).apta, false);
  assert.equal(evaluarAptitud({ tieneFuenteOficial: true, dims, global: 'alta' }).apta, true);
  assert.equal(evaluarAptitud({ tieneFuenteOficial: true, dims: { ...dims, actualidad: 'baja' }, global: 'baja' }).apta, false);
});
test('el validador de datos reales incluye el chequeo de aptitud sin falsos bloqueos', () => {
  const v = verificarInforme(informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35'));
  const c = v.chequeos.find((x) => x.id === 'aptitud-inversion');
  assert.ok(c && c.ok, JSON.stringify(c)); assert.equal(c.severidad, null);
  // y si el indicador se manipula, el validador lo marca como BLOQUEANTE
  const inf = informe('yahoo', completo(yh), { trimestres: FINES_Q }, 'IBEX 35');
  inf.calidadDatos.aptitudDecisionesInversion.apta = true;
  const m = verificarInforme(inf).chequeos.find((x) => x.id === 'aptitud-inversion');
  assert.equal(m.ok, false); assert.equal(m.severidad, 'bloqueante');
});

// ---------- hallazgos de la ampliación de la muestra (SPG, PFE) ----------
import { verificarBalance, completar } from '../src/calculos.js';
const inmobiliario = (items) => construirInforme(crudos('sec', items, { trimestres: FINES_Q }), { ...meta(), perfil: 'inmobiliario', sector: 'Inmobiliario' }, { ahora: AHORA });
test('SPG: el patrimonio temporal (participaciones rescatables) cierra el balance sin ampliar la tolerancia', () => {
  // cifras reales de SPG (miles de USD): 33.901.073 + 6.472.087 + 233.306 = 40.606.466
  const it = { activos: sec(40606466), pasivos: sec(33901073), patrimonioTotal: sec(6472087), patrimonio: sec(5208268), minoritarios: sec(1263819) };
  const sin = verificarBalance(completar(it, 'inmobiliario', '2025-12-31'));
  assert.equal(sin.estado, 'no_cuadra'); assert.ok(sin.difPct > 0.005);                        // sin la partida el descuadre es real (0,57 %)
  const con = verificarBalance(completar({ ...it, patrimonioTemporal: sec(233306) }, 'inmobiliario', '2025-12-31'));
  assert.equal(con.estado, 'cuadra'); assert.equal(con.tolerancia, 0.005); assert.match(con.via, /patrimonio temporal/);
});
test('SPG: un descuadre real sigue marcándose aunque haya patrimonio temporal', () => {
  const it = { activos: sec(40606466), pasivos: sec(33000000), patrimonioTotal: sec(6472087), patrimonioTemporal: sec(233306) };
  assert.equal(verificarBalance(completar(it, 'inmobiliario', '2025-12-31')).estado, 'no_cuadra');
});
test('perfil inmobiliario: no hay ratio corriente y el validador no lo exige (y no da falso bloqueante)', () => {
  const inf = inmobiliario({ ...completo(sec), patrimonioTemporal: sec(0.5) });
  assert.equal(inf.calculos.anual[0].metricas.ratioCorriente?.v ?? null, null);
  const v = verificarInforme(inf), rc = v.chequeos.find((c) => c.id === 'ratioCorriente');
  assert.ok(rc.ok, JSON.stringify(rc));
});
test('PFE: caja derivada (efectivo + inversiones, SEC) con la caja de Yahoo distinta en datos: la traza se valida contra los derivados', () => {
  const items = { ...completo(sec), efectivo: sec(1142), inversionesCortoPlazo: sec(9183), efectivoEInversiones: yh(13596), deudaCorriente: sec(3154), deudaLargoPlazo: sec(61641), activos: sec(208160), pasivos: sec(121385), patrimonio: sec(86476), patrimonioTotal: sec(86775), minoritarios: sec(299) };
  const inf = informe('sec', items, { trimestres: FINES_Q });
  const nd = inf.calculos.anual[0].metricas.deudaNeta;
  assert.equal(nd.v, 64795 - 10325);
  const c = verificarInforme(inf).chequeos.find((x) => x.id === 'deudaNeta-caja-trazable');
  assert.ok(c.ok, JSON.stringify(c));
});
test('la caja derivada no trazable (componentes que no suman) SÍ da bloqueante', () => {
  const items = { ...completo(sec), efectivo: sec(1142), inversionesCortoPlazo: sec(9183), deudaCorriente: sec(3154), deudaLargoPlazo: sec(61641) };
  const inf = informe('sec', items, { trimestres: FINES_Q });
  inf.datos.anual[0].items.inversionesCortoPlazo.v = 1;           // el dato mostrado ya no explica la caja usada
  const c = verificarInforme(inf).chequeos.find((x) => x.id === 'deudaNeta-caja-trazable');
  assert.equal(c.ok, false); assert.equal(c.severidad, 'bloqueante');
});
test('CAT: el corriente de Yahoo ya incluye los préstamos a corto plazo de la SEC: no se suman dos veces y la deuda concilia', () => {
  const items = { ...completo(sec), deudaCorriente: yh(12634, 'annualCurrentDebt'), deudaLargoPlazo: sec(30696, 'LongTermDebtNoncurrent'), deudaCortoPlazoOtra: sec(4500, 'ShortTermBorrowings'), deudaTotal: yh(43330, 'annualTotalDebt') };
  const d = completar(items, 'industrial', '2025-12-31').deudaFinanciera;
  assert.notEqual(d.estado, ESTADOS.INCONSISTENTE); assert.equal(d.v, 43330);
});
test('con las dos partidas de la SEC (corriente de largo plazo + préstamos a corto plazo menores) sí se suman', () => {
  const items = { ...completo(sec), deudaCorriente: sec(1000, 'LongTermDebtCurrent'), deudaLargoPlazo: sec(30000, 'LongTermDebtNoncurrent'), deudaCortoPlazoOtra: sec(500, 'CommercialPaper') };
  assert.equal(completar(items, 'industrial', '2025-12-31').deudaFinanciera.v, 31500);
});

// ---------- MET / AT&T / plausibilidad ----------
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
const cf = (tags) => ({ cik: 1, entityName: 'X', facts: { 'us-gaap': Object.fromEntries(Object.entries(tags).map(([t, [unit, rows]]) => [t, { units: { [unit]: rows } }])) } });
const fila = (val, extra = {}) => ({ start: '2025-01-01', end: '2025-12-31', val, form: '10-K', filed: '2026-02-20', fp: 'FY', fy: 2025, ...extra });
test('MET: si «ingresos de contratos con clientes» es solo una parte, gana la etiqueta Revenues (el total)', () => {
  const r = normalizarCompanyFacts(cf({ RevenueFromContractWithCustomerExcludingAssessedTax: ['USD', [fila(2436e6)]], Revenues: ['USD', [fila(77084e6)]] }), { obtenido: '2026-12-15' });
  const d = r.anual['2025-12-31'].ingresos;
  assert.equal(d.v, 77084e6); assert.equal(d.tag, 'Revenues'); assert.equal(d.estado, ESTADOS.VERIFICADO);
});
test('ingresos: si ambas etiquetas coinciden (caso habitual) se mantiene la prioritaria; y sin Revenues no cambia nada', () => {
  const a = normalizarCompanyFacts(cf({ RevenueFromContractWithCustomerExcludingAssessedTax: ['USD', [fila(100)]], Revenues: ['USD', [fila(100)]] }), { obtenido: '2026-12-15' });
  assert.equal(a.anual['2025-12-31'].ingresos.tag, 'RevenueFromContractWithCustomerExcludingAssessedTax');
  const b = normalizarCompanyFacts(cf({ RevenueFromContractWithCustomerExcludingAssessedTax: ['USD', [fila(100)]] }), { obtenido: '2026-12-15' });
  assert.equal(b.anual['2025-12-31'].ingresos.v, 100);
});
test('plausibilidad: margen operativo > 100 % hunde la consistencia y deja el informe NO apto aunque haya fuente oficial', () => {
  const items = { ...completo(sec), ingresos: sec(2.4), resultadoOperativo: sec(6.1), beneficioNeto: sec(3.4) };
  const inf = informe('sec', items, { trimestres: FINES_Q });
  const ch = inf.calidadDatos.dimensiones.consistencia.chequeos.find((c) => c.id === 'plausibilidad-margen-operativo');
  assert.ok(ch && ch.estado === 'fallo');
  assert.equal(inf.calidadDatos.dimensiones.consistencia.nivel, 'baja'); assert.equal(inf.calidadDatos.aptitudDecisionesInversion.apta, false);
});
test('AT&T: si el «patrimonio» de la SEC es el total con minoritarios, el atribuible se deriva (total − minoritarios) y el ROE lo usa', () => {
  const tot = sec(126491, 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest');
  const items = { ...completo(sec), patrimonio: tot, patrimonioTotal: tot, minoritarios: sec(15958, 'MinorityInterest'), pasivos: sec(293707), activos: sec(420198), beneficioNeto: sec(21953), ingresos: sec(125648) };
  const inf = informe('sec', items, { trimestres: FINES_Q });
  const der = inf.calculos.anual[0].derivados.patrimonio;
  assert.equal(der.v, 126491 - 15958); assert.equal(der.estado, ESTADOS.CALCULADO); assert.ok(der.entradas.length === 2);
  assert.ok(validarInforme(inf).ok, validarInforme(inf).errores.join('|'));
});

// ---------- balances señalados por la simulación del universo completo (A, EBAY, MCK, OMC, SBAC, BLK) ----------
const bal = (o) => verificarBalance(completar(o, 'industrial', '2025-12-31'));
test('Agilent: un patrimonio total inferior al atribuible (−226 frente a 6.741) se descarta, se declara y el balance cuadra con el atribuible', () => {
  const r = bal({ activos: sec(12727), pasivos: sec(5986), patrimonio: sec(6741), patrimonioTotal: sec(-226) });
  assert.equal(r.estado, 'cuadra'); assert.match(r.nota, /descartado/);
});
test('EBAY: activos y pasivos de la SEC con el patrimonio total de Yahoo (fuentes distintas) no es un descuadre: se usa el patrimonio de la SEC y cuadra', () => {
  const r = bal({ activos: sec(17437), pasivos: sec(12954), patrimonio: sec(4483), patrimonioTotal: yh(4615) });
  assert.equal(r.estado, 'cuadra');
});
test('fuentes mezcladas con diferencia: no concluyente (no bloqueante); misma fuente con diferencia: descuadre', () => {
  const mez = bal({ activos: sec(1000), pasivos: yh(600), patrimonioTotal: sec(300) });
  assert.equal(mez.estado, 'no_concluyente'); assert.equal(mez.mezclaFuentes, true);
  assert.equal(bal({ activos: sec(1000), pasivos: sec(600), patrimonioTotal: sec(300) }).estado, 'no_cuadra');
});
test('MCK / OMC: con el patrimonio temporal (participaciones rescatables) la identidad cuadra', () => {
  assert.equal(bal({ activos: sec(82323), pasivos: sec(83157), patrimonioTotal: sec(-1777) }).estado, 'no_cuadra'); // sin el dato rescatable la diferencia sigue siendo real
  assert.equal(bal({ activos: sec(82323), pasivos: sec(83157), patrimonioTotal: sec(-1777), patrimonioTemporal: sec(943) }).estado, 'cuadra');
});
test('SBAC: el patrimonio total de Yahoo (que ya incluye lo rescatable) no se suma al patrimonio temporal de la SEC', () => {
  const r = bal({ activos: sec(11575), pasivos: yh(16350.3), patrimonio: sec(-4853.5), patrimonioTotal: yh(-4775.26), patrimonioTemporal: sec(78.26) });
  assert.notEqual(r.estado, 'no_cuadra');
});
test('el validador usa la misma norma: fuentes mezcladas con diferencia = aviso, no bloqueante', () => {
  const items = { ...completo(sec), activos: sec(1000), pasivos: yh(600), patrimonio: sec(300), patrimonioTotal: sec(300), minoritarios: sec(0) };
  const inf = informe('sec', items, { trimestres: FINES_Q });
  const c = verificarInforme(inf).chequeos.find((x) => x.id === 'balance-cuadra');
  assert.ok(c.ok === false ? c.severidad !== 'bloqueante' : true, JSON.stringify(c));
});
