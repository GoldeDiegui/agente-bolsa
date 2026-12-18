// Pruebas de NO REGRESIÓN de los problemas hallados en la validación con datos reales (JNJ, NEE, IBE, ITX, AAPL, bancos, calidad).
// Las cifras reproducen las reales de la descarga (importes en millones). Pasar estas pruebas NO valida los datos financieros reales: eso lo hace `validar-real`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { construirInforme, validarInforme } from '../src/informe.js';
import { verificarInforme, resumenValidacion } from '../src/validacion.js';
import { normalizarTimeseries, YAHOO } from '../src/fuentes/yahoo.js';
import { completar, verificarBalance } from '../src/calculos.js';
import { ESTADOS, tieneValor } from '../src/modelo.js';

const AHORA = Date.parse('2026-12-15T00:00:00Z');
const FIN = '2025-12-31';
const sec = (v, tag = 't') => ({ v, estado: ESTADOS.VERIFICADO, fuente: 'sec', tag, obtenido: '2026-12-15', presentado: '2026-02-01' });
const yh = (v, tag = 'annualX') => ({ v, estado: ESTADOS.PROVEEDOR, fuente: 'yahoo', tag, obtenido: '2026-12-15' });
const crudos = (items, fuente = 'sec', fin = FIN, anios = 1) => ({ [fuente]: { fuente, obtenido: '2026-12-15', moneda: fuente === 'sec' ? 'USD' : 'EUR', anual: Object.fromEntries(Array.from({ length: anios }, (_, i) => [`${2025 - i}-12-31`, items])), trimestral: {} } });
const meta = (perfil = 'industrial', mercado = 'S&P 500') => ({ simbolo: 'X', nombre: 'X', mercado, sector: 's', perfil, tasaLegal: 0.21, moneda: 'USD' });
const informe = (items, fuente = 'sec', perfil = 'industrial', mercado = 'S&P 500', anios = 1) => construirInforme(crudos(items, fuente, FIN, anios), meta(perfil, mercado), { ahora: AHORA });
const a0 = (inf) => inf.calculos.anual[0];
const chk = (v, id) => v.chequeos.find((c) => c.id === id);

// ---------- A. JNJ: flujo libre de una sola definición y referencia externa explicada ----------
test('JNJ: FCF = CFO − CAPEX (inmovilizado) y el FCF de Yahoo queda como referencia con la causa (intangibles)', () => {
  const items = { flujoOperativo: sec(24530), capex: yh(4832, 'annualPurchaseOfPPE'), capexIntangibles: yh(385, 'annualPurchaseOfIntangibles'), flujoLibre: yh(19313, 'annualFreeCashFlow'), ingresos: sec(94000), beneficioNeto: sec(26000), activos: sec(199210) };
  const inf = informe(items);
  const fcf = a0(inf).derivados.flujoLibre;
  assert.equal(fcf.v, 19698);
  assert.equal(fcf.estado, ESTADOS.CALCULADO);
  const ref = a0(inf).referenciasExternas.find((r) => r.concepto === 'flujoLibre');
  assert.equal(ref.referencia, 19313); assert.equal(ref.dif, 385); assert.equal(ref.fuenteReferencia, 'yahoo');
  assert.match(ref.explicacion, /intangibles/);
  assert.ok(validarInforme(inf).ok, validarInforme(inf).errores.join('|'));
});
test('FCF con CFO de una fuente y CAPEX de otra: se calcula pero la mezcla queda declarada', () => {
  const inf = informe({ flujoOperativo: sec(100), capex: yh(30), ingresos: sec(1000), beneficioNeto: sec(50) });
  const f = a0(inf).derivados.flujoLibre;
  assert.equal(f.v, 70); assert.match(f.mezcla, /sec y yahoo/); assert.deepEqual(f.fuentes, ['sec', 'yahoo']);
  assert.ok(f.entradas.every((e) => e.fuente && e.periodo));
});
test('Yahoo: ingresos admiten OperatingRevenue; el CAPEX se guarda tal cual y se corrige con los intangibles', () => {
  assert.ok(YAHOO.ingresos.includes('OperatingRevenue')); assert.deepEqual(YAHOO.capex, ['CapitalExpenditure']);
  const r = normalizarTimeseries([
    { meta: { type: ['annualOperatingRevenue'] }, annualOperatingRevenue: [{ asOfDate: FIN, currencyCode: 'EUR', reportedValue: { raw: 53949 } }] },
    { meta: { type: ['annualCapitalExpenditure'] }, annualCapitalExpenditure: [{ asOfDate: FIN, currencyCode: 'EUR', reportedValue: { raw: -5217 } }] },
  ], { obtenido: '2026-12-15' });
  assert.equal(r.anual[FIN].ingresos.v, 53949); assert.equal(r.anual[FIN].ingresos.tag, 'annualOperatingRevenue');
  assert.equal(r.anual[FIN].capex.v, -5217); assert.equal(r.anual[FIN].capex.tag, 'annualCapitalExpenditure');
});
test('CAPEX de Yahoo (inmovilizado + intangibles) → capex material restando intangibles de la misma fuente (JNJ 5.217 − 385 = 4.832)', () => {
  const c = completar({ capex: yh(-5217, 'annualCapitalExpenditure'), capexIntangibles: yh(-385, 'annualPurchaseOfIntangibles'), flujoOperativo: sec(24530) }, 'industrial', FIN);
  assert.equal(c.capex.v, -4832); assert.equal(c.capex.formula, 'capexMaterial'); assert.deepEqual(c.capex.fuentes, ['yahoo']);
  assert.equal(c.flujoLibre.v, 24530 - 4832);
});
test('NEE: sin intangibles informados el CAPEX del proveedor se usa completo (no se toma PurchaseOfPPE, que es solo una parte)', () => {
  const c = completar({ capex: yh(-9274, 'annualCapitalExpenditure'), flujoOperativo: sec(12485) }, 'industrial', FIN);
  assert.equal(c.capex.v, -9274); assert.equal(c.flujoLibre.v, 12485 - 9274);
});

// ---------- B y C. NEE / IBE: el balance cuadra con el patrimonio TOTAL, sin tocar la tolerancia ----------
test('NEE: activos = pasivos + patrimonio atribuible + minoritarios (cuadra exacto)', () => {
  const items = { activos: sec(212721), pasivos: sec(146242), patrimonio: sec(54608), minoritarios: sec(11871), patrimonioTotal: sec(66479), ingresos: sec(1), beneficioNeto: sec(1) };
  const b = verificarBalance(completar(items));
  assert.equal(b.estado, 'cuadra'); assert.equal(b.dif, 0); assert.equal(b.tolerancia, 0.005);
  const v = verificarInforme(informe(items));
  assert.equal(chk(v, 'balance-cuadra').ok, true);
});
test('IBE (Yahoo): patrimonio atribuible 50.068 + minoritarios 13.351 = total 63.419; cuadra con el total', () => {
  const items = { activos: yh(160762), pasivos: yh(97343), patrimonio: yh(50068), patrimonioTotal: yh(63419), minoritarios: yh(13351), ingresos: yh(1), beneficioNeto: yh(1) };
  assert.equal(verificarBalance(completar(items)).estado, 'cuadra');
});
test('sin minoritarios ni total el descuadre es «no concluyente» (aviso), no un cuadre falso ni un error de extracción', () => {
  const items = { activos: yh(160762), pasivos: yh(97343), patrimonio: yh(50068) };
  assert.equal(verificarBalance(completar(items)).estado, 'no_concluyente');
  const v = verificarBalance(completar({ ...items, patrimonioTotal: yh(60000) }));
  assert.equal(v.estado, 'no_cuadra'); // con el total informado, un descuadre real SÍ es error
});
test('un descuadre real con patrimonio total informado es BLOQUEANTE en el validador', () => {
  const items = { activos: sec(1000), pasivos: sec(500), patrimonio: sec(300), patrimonioTotal: sec(300), ingresos: sec(1), beneficioNeto: sec(1) };
  const r = resumenValidacion([verificarInforme(informe(items))]);
  assert.ok(r.bloqueantes.some((x) => /balance-cuadra/.test(x)));
});

// ---------- D. ITX: la deuda total debe conciliar con sus componentes ----------
test('ITX: total 6.095 = corriente 2 + largo plazo 0 + arrendamientos 6.093 → conciliada, deuda financiera 2', () => {
  const items = { deudaCorriente: yh(2), deudaLargoPlazo: yh(0), deudaTotal: yh(6095), arrendamientos: yh(6093), efectivoEInversiones: yh(10960), ingresos: yh(38000), resultadoOperativo: yh(5900), amortizaciones: yh(2000), beneficioNeto: yh(5000) };
  const c = completar(items, 'industrial', FIN);
  assert.equal(c.deudaFinanciera.v, 2); assert.match(c.deudaFinanciera.conciliacion, /INCLUYE arrendamientos/);
  assert.equal(c.deudaConArrendamientos.v, 6095);
  const m = a0(informe(items, 'yahoo', 'industrial', 'IBEX 35')).metricas;
  assert.equal(m.deudaNeta.v, 2 - 10960); assert.equal(m.deudaNetaConArrendamientos.v, 6095 - 10960);
});
test('deuda que NO concilia → inconsistente, y no alimenta deuda neta ni ND/EBITDA', () => {
  const items = { deudaCorriente: yh(2), deudaLargoPlazo: yh(0), deudaTotal: yh(6095), efectivoEInversiones: yh(10960), ingresos: yh(38000), resultadoOperativo: yh(5900), amortizaciones: yh(2000), beneficioNeto: yh(5000) };
  const inf = informe(items, 'yahoo', 'industrial', 'IBEX 35');
  const m = a0(inf).metricas;
  assert.equal(a0(inf).derivados.deudaFinanciera.estado, ESTADOS.INCONSISTENTE);
  assert.equal(m.deudaNeta.v, null); assert.equal(m.ndEbitda.v, null); assert.match(m.deudaNeta.motivo, /inconsistente/);
  assert.ok(inf.evaluacion.anomalias.some((a) => a.id === 'deuda-inconsistente'));
  assert.equal(inf.calidadDatos.dimensiones.consistencia.nivel, 'baja');
  assert.ok(validarInforme(inf).ok, validarInforme(inf).errores.join('|'));
  const r = resumenValidacion([verificarInforme(inf)]);
  assert.equal(r.bloqueantes.length, 0); assert.ok(r.limitaciones.some((x) => /deuda-conciliada/.test(x)));
});
test('un total de deuda sin componentes tampoco se usa (no se sabe si incluye arrendamientos)', () => {
  const c = completar({ deudaTotal: yh(500) });
  assert.equal(c.deudaFinanciera.estado, ESTADOS.INCONSISTENTE);
});

// ---------- E. AAPL: caja trazable y de la misma fuente que la deuda ----------
test('AAPL: caja = efectivo SEC 36.305 + valores corrientes SEC 20.417 = 56.722; no se usa la caja de Yahoo', () => {
  const items = { deudaCorriente: sec(9906), deudaLargoPlazo: sec(68208), efectivo: sec(36305, 'CashAndCashEquivalentsAtCarryingValue'), inversionesCortoPlazo: sec(20417, 'MarketableSecuritiesCurrent'), efectivoEInversiones: yh(56722, 'annualCashCashEquivalentsAndShortTermInvestments'), ingresos: sec(478834), beneficioNeto: sec(132175) };
  const inf = informe(items);
  const nd = a0(inf).metricas.deudaNeta;
  assert.equal(nd.v, 9906 + 68208 - 56722);
  const caja = nd.entradas.find((e) => e.concepto === 'efectivoEInversiones');
  assert.equal(caja.v, 56722); assert.equal(caja.fuente, 'sec'); assert.match(caja.definicion, /inversiones financieras a corto plazo/);
  assert.equal(nd.mezcla, undefined);
  assert.equal(a0(inf).referenciasExternas.find((r) => r.concepto === 'efectivoEInversiones').coincide, true);
});
test('sin inversiones oficiales, la deuda neta usa el efectivo de la MISMA fuente (no el total de Yahoo) y lo dice', () => {
  const items = { deudaCorriente: sec(9906), deudaLargoPlazo: sec(68208), efectivo: sec(36305), efectivoEInversiones: yh(56722), ingresos: sec(1), beneficioNeto: sec(1) };
  const nd = a0(informe(items)).metricas.deudaNeta;
  assert.equal(nd.v, 9906 + 68208 - 36305);
  const e = nd.entradas.find((x) => x.concepto === 'efectivo');
  assert.equal(e.fuente, 'sec'); assert.match(e.definicion, /sin inversiones/);
});
test('cada deuda neta se puede reconstruir: el validador exige que la caja citada exista en los datos', () => {
  const items = { deudaCorriente: sec(10), deudaLargoPlazo: sec(40), efectivo: sec(20), ingresos: sec(100), beneficioNeto: sec(5) };
  const v = verificarInforme(informe(items));
  assert.equal(chk(v, 'deudaNeta').ok, true); assert.equal(chk(v, 'deudaNeta-caja-trazable').ok, true);
  assert.ok(v.trazas.deudaNeta.length === 2);
});

// ---------- Bancos ----------
test('banco: indicadores industriales = no_aplica, validador sin falsos errores, ratios bancarios no inventados', () => {
  const items = { ingresos: yh(60023), beneficioNeto: yh(14101), activos: yh(1867520), pasivos: yh(1754772), patrimonio: yh(103170), patrimonioTotal: yh(112748), valorContableTangible: yh(85862), accionesCirculacion: yh(14678), ebitda: yh(1), flujoLibre: yh(5), flujoOperativo: yh(9), capex: yh(1), deudaTotal: yh(100) };
  const inf = informe(items, 'yahoo', 'financiero', 'IBEX 35');
  const m = a0(inf).metricas;
  for (const k of ['deudaNeta', 'ndEbitda', 'conversionCaja', 'conversionFcf', 'fondoManiobra', 'ratioCorriente', 'margenEbitda']) assert.equal(m[k].estado, ESTADOS.NO_APLICA, k);
  assert.ok(!a0(inf).derivados.flujoLibre && !a0(inf).derivados.ebitda);
  const v = verificarInforme(inf), r = resumenValidacion([v]);
  assert.deepEqual(r.bloqueantes, []); assert.ok(chk(v, 'deudaNeta-no-aplica').ok && chk(v, 'conversionCaja-no-aplica').ok);
  assert.ok(Math.abs(m.tbvps.v - 85862 / 14678) < 1e-5);
  for (const k of ['cet1', 'rote', 'morosidad', 'coberturaDudosos', 'costeRiesgo', 'margenIntereses', 'loanToDeposit', 'costIncome']) { assert.equal(m[k].estado, ESTADOS.AUSENTE, k); assert.equal(m[k].v, null); assert.match(m[k].motivo, /no disponible/); }
  assert.ok(validarInforme(inf).ok, validarInforme(inf).errores.join('|'));
});
test('banco con cifras oficiales: el cost/income se calcula (gastos no financieros / ingresos), solo con la misma fuente oficial', () => {
  const inf = informe({ ingresos: sec(182447), gastosNoFinancieros: sec(95640), beneficioNeto: sec(57048), activos: sec(4000000), patrimonio: sec(362438) }, 'sec', 'financiero');
  assert.equal(a0(inf).metricas.costIncome.estado, ESTADOS.CALCULADO);
  assert.ok(Math.abs(a0(inf).metricas.costIncome.v - 95640 / 182447) < 1e-5);
});

// ---------- Calidad en cuatro dimensiones ----------
test('calidad: mucha cobertura con datos solo de Yahoo NO es calidad alta', () => {
  const items = { ingresos: yh(100), resultadoOperativo: yh(20), beneficioNeto: yh(15), flujoOperativo: yh(18), capex: yh(5), activos: yh(200), activosCorrientes: yh(80), pasivosCorrientes: yh(40), patrimonio: yh(90), efectivo: yh(30), deudaCorriente: yh(10), deudaLargoPlazo: yh(30), amortizaciones: yh(4) };
  const q = informe(items, 'yahoo', 'industrial', 'IBEX 35', 3).calidadDatos;
  assert.ok(q.dimensiones.cobertura.valor >= 0.85); assert.equal(q.dimensiones.cobertura.nivel, 'alta');
  assert.equal(q.dimensiones.fuente.nivel, 'baja'); assert.equal(q.dimensiones.fuente.porcentajeOficial, 0);
  assert.notEqual(q.nivel, 'alto'); assert.equal(q.nivel, 'bajo'); assert.ok(q.motivoNivel.includes('fuente'));
});
test('calidad: datos oficiales completos y coherentes → alta; un descuadre real la hunde aunque la cobertura sea total', () => {
  const base = { ingresos: sec(100), resultadoOperativo: sec(20), beneficioNeto: sec(15), flujoOperativo: sec(18), capex: sec(5), activos: sec(200), pasivos: sec(110), patrimonio: sec(90), patrimonioTotal: sec(90), activosCorrientes: sec(80), pasivosCorrientes: sec(40), efectivo: sec(30), deudaCorriente: sec(10), deudaLargoPlazo: sec(30), amortizaciones: sec(4) };
  const ok = informe(base, 'sec', 'industrial', 'S&P 500', 3).calidadDatos;
  assert.equal(ok.dimensiones.fuente.nivel, 'alta'); assert.equal(ok.dimensiones.consistencia.nivel, 'alta');
  const mal = informe({ ...base, pasivos: sec(150) }, 'sec', 'industrial', 'S&P 500', 3).calidadDatos;
  assert.equal(mal.dimensiones.cobertura.nivel, 'alta'); assert.equal(mal.dimensiones.consistencia.nivel, 'baja'); assert.equal(mal.nivel, 'bajo');
});
test('un dato de Yahoo nunca puede ser «verificado»: el contrato lo rechaza', () => {
  const inf = informe({ ingresos: yh(100), beneficioNeto: yh(10), activos: yh(1) }, 'yahoo');
  inf.datos.anual[0].items.ingresos.estado = ESTADOS.VERIFICADO;
  const r = validarInforme(inf);
  assert.ok(!r.ok); assert.ok(r.errores.some((e) => /solo un dato de una fuente oficial/.test(e)));
});
test('los parsers de Yahoo solo producen estado «proveedor»', () => {
  const r = normalizarTimeseries([{ meta: { type: ['annualTotalRevenue'] }, annualTotalRevenue: [{ asOfDate: FIN, currencyCode: 'EUR', reportedValue: { raw: 1 } }] }]);
  assert.equal(r.anual[FIN].ingresos.estado, ESTADOS.PROVEEDOR);
});
test('el validador detecta que una deuda neta manipulada no coincide con el recálculo', () => {
  const inf = informe({ deudaCorriente: sec(10), deudaLargoPlazo: sec(40), efectivo: sec(20), ingresos: sec(100), beneficioNeto: sec(5) });
  a0(inf).metricas.deudaNeta.v = 999;
  assert.ok(resumenValidacion([verificarInforme(inf)]).bloqueantes.some((x) => /deudaNeta/.test(x)));
});

// ---------- deuda de la SEC: sin doble conteo ----------
test('JNJ: «préstamos a corto plazo» (8.495) engloban la parte corriente de la deuda a largo plazo (2.000): deuda = 8.495 + 39.438 = 47.933', () => {
  const c = completar({ deudaCorriente: sec(2000, 'LongTermDebtCurrent'), deudaCortoPlazoOtra: sec(8495, 'ShortTermBorrowings'), deudaLargoPlazo: sec(39438) }, 'industrial', FIN);
  assert.equal(c.deudaFinanciera.v, 47933);
});
test('JNJ (real): DebtCurrent 8.495 ya incluye el papel comercial (8.500 nominal): no se suma otra vez', () => {
  const c = completar({ deudaCorriente: sec(8495, 'DebtCurrent'), deudaCortoPlazoOtra: sec(8500, 'CommercialPaper'), deudaLargoPlazo: sec(39438) }, 'industrial', FIN);
  assert.equal(c.deudaFinanciera.v, 47933);
});
test('AAPL: el papel comercial se SUMA a la parte corriente de la deuda a largo plazo (9.906 + 68.208 + 1.997)', () => {
  const c = completar({ deudaCorriente: sec(9906, 'LongTermDebtCurrent'), deudaCortoPlazoOtra: sec(1997, 'CommercialPaper'), deudaLargoPlazo: sec(68208) }, 'industrial', FIN);
  assert.equal(c.deudaFinanciera.v, 80111);
});
test('la deuda SEC se contrasta con el total del proveedor como referencia externa', () => {
  const inf = informe({ deudaCorriente: sec(8495, 'DebtCurrent'), deudaLargoPlazo: sec(39438), deudaTotal: yh(47933, 'annualTotalDebt'), efectivo: sec(1), ingresos: sec(1), beneficioNeto: sec(1) });
  // con SEC (componentes) y Yahoo (total) la fusión guarda el total de Yahoo como referencia
  const mix = construirInforme({ sec: { ...crudos({ deudaCorriente: sec(8495, 'DebtCurrent'), deudaLargoPlazo: sec(39438), efectivo: sec(1), ingresos: sec(1), beneficioNeto: sec(1) }).sec }, yahoo: { ...crudos({ deudaTotal: yh(47933, 'annualTotalDebt') }, 'yahoo').yahoo, moneda: 'USD' } }, meta(), { ahora: AHORA });
  const r = a0(mix).referenciasExternas.find((x) => x.concepto === 'deudaTotal');
  assert.ok(r && r.coincide, JSON.stringify(a0(mix).referenciasExternas)); assert.ok(inf);
});
test('banca: la deuda neta con arrendamientos tampoco aplica y las cifras industriales quedan marcadas como no comparables', () => {
  const inf = informe({ ingresos: yh(10), beneficioNeto: yh(1), activos: yh(100), flujoLibre: yh(-50), deudaTotal: yh(5) }, 'yahoo', 'financiero', 'IBEX 35');
  assert.equal(a0(inf).metricas.deudaNetaConArrendamientos.estado, ESTADOS.NO_APLICA);
  assert.match(inf.datos.anual[0].items.flujoLibre.noComparable, /no comparable/);
  assert.ok(validarInforme(inf).ok);
});
