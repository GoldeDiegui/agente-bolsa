// Motor de cálculo DETERMINISTA: ratios, tendencias y series a partir de periodos normalizados. Sin red, sin IA, sin azar.
// Reglas de oro: (1) si falta una entrada, el resultado es «ausente» con el motivo, nunca 0; (2) cada resultado lleva su fórmula y su confianza;
// (3) si la métrica no es comparable en el perfil sectorial, es «no_aplica»; (4) un supuesto explícito convierte el resultado en «estimado».
import { ESTADOS, ausente, confianzaDe, minConfianza, redondear, tieneValor, diasEntre } from './modelo.js';

// ---------- fórmulas (se publican en el informe, una sola vez) ----------
export const FORMULAS = Object.freeze({
  beneficioBruto: { expr: 'ingresos − |coste de ventas|', unidad: 'moneda' },
  ebitda: { expr: 'resultado operativo + |amortizaciones|', unidad: 'moneda' },
  flujoLibre: { expr: 'flujo operativo − |capex| (CAPEX = compras de inmovilizado material, del mismo periodo; si las dos cifras no son de la misma fuente, el cálculo lo indica en «mezcla»)', unidad: 'moneda' },
  deudaFinanciera: { expr: 'deuda corriente + deuda a largo plazo (+ papel comercial/préstamos a corto plazo si la fuente los informa); SIN arrendamientos', unidad: 'moneda' },
  deudaConArrendamientos: { expr: 'deuda financiera + pasivos por arrendamientos (solo si el total de la fuente concilia con esa suma)', unidad: 'moneda' },
  conciliacionDeuda: { expr: 'el total de deuda de la fuente debe igualar la deuda financiera, o la deuda financiera + arrendamientos, con tolerancia 0,5 %; si no, la deuda es inconsistente y no alimenta otros cálculos', unidad: 'moneda' },
  capexMaterial: { expr: '|CAPEX del proveedor (inmovilizado material + intangibles)| − |compras de intangibles| (mismo proveedor y periodo)', unidad: 'moneda' },
  efectivoEInversiones: { expr: 'efectivo y equivalentes + inversiones financieras a corto plazo (misma fuente)', unidad: 'moneda' },
  tbvps: { expr: 'valor contable tangible / acciones en circulación (mismo proveedor y periodo)', unidad: 'moneda/acción' },
  costIncome: { expr: 'gastos de explotación no financieros / ingresos totales netos (solo con cifras oficiales de la misma fuente)', unidad: 'fracción' },
  pasivos: { expr: 'activos − patrimonio neto', unidad: 'moneda' },
  patrimonioAtribuible: { expr: 'patrimonio total (con minoritarios) − intereses minoritarios', unidad: 'moneda' },
  caja: { expr: 'efectivo e inversiones a corto plazo, o efectivo y equivalentes, preferentemente de la misma fuente que la deuda (el concepto usado se detalla en «entradas»)', unidad: 'moneda' },
  margenBruto: { expr: 'beneficio bruto / ingresos', unidad: 'fracción' },
  margenOperativo: { expr: 'resultado operativo / ingresos', unidad: 'fracción' },
  margenEbitda: { expr: 'EBITDA / ingresos', unidad: 'fracción' },
  margenNeto: { expr: 'beneficio neto / ingresos', unidad: 'fracción' },
  crecimiento: { expr: 'valor / valor del periodo comparable − 1 (solo si el comparable es positivo)', unidad: 'fracción' },
  conversionCaja: { expr: 'flujo operativo / beneficio neto (solo si el beneficio neto es positivo)', unidad: 'x' },
  conversionFcf: { expr: 'flujo libre / beneficio neto (solo si el beneficio neto es positivo)', unidad: 'x' },
  deudaNeta: { expr: 'deuda financiera (sin arrendamientos) − caja (ver «entradas»: concepto de caja, fuente y definición)', unidad: 'moneda' },
  deudaNetaConArrendamientos: { expr: 'deuda financiera con arrendamientos − caja', unidad: 'moneda' },
  ndEbitda: { expr: 'deuda neta / EBITDA (solo si EBITDA > 0)', unidad: 'x' },
  coberturaIntereses: { expr: 'resultado operativo / |gastos financieros|', unidad: 'x' },
  ratioCorriente: { expr: 'activos corrientes / pasivos corrientes', unidad: 'x' },
  fondoManiobra: { expr: 'activos corrientes − pasivos corrientes', unidad: 'moneda' },
  variacionFondoManiobra: { expr: 'fondo de maniobra − fondo de maniobra del ejercicio anterior', unidad: 'moneda' },
  roeMedio: { expr: 'beneficio neto / media(patrimonio inicial, final) (solo si > 0)', unidad: 'fracción' },
  roeFinal: { expr: 'beneficio neto / patrimonio final (no hay ejercicio anterior; solo si > 0)', unidad: 'fracción' },
  roaMedio: { expr: 'beneficio neto / media(activos inicial, final)', unidad: 'fracción' },
  roaFinal: { expr: 'beneficio neto / activos finales (no hay ejercicio anterior)', unidad: 'fracción' },
  capitalInvertido: { expr: 'patrimonio + deuda financiera (sin arrendamientos) − caja', unidad: 'moneda' },
  tasaEfectiva: { expr: '|impuestos| / resultado antes de impuestos (válida entre 0 % y 50 %)', unidad: 'fracción' },
  roicMedio: { expr: 'resultado operativo × (1 − tasa) / media(capital invertido inicial, final)', unidad: 'fracción' },
  roicFinal: { expr: 'resultado operativo × (1 − tasa) / capital invertido final (no hay ejercicio anterior)', unidad: 'fracción' },
  apalancamiento: { expr: 'activos / patrimonio neto', unidad: 'x' },
  dso: { expr: 'cuentas a cobrar / ingresos × 365', unidad: 'días' },
  dio: { expr: 'inventarios / |coste de ventas| × 365', unidad: 'días' },
  devengos: { expr: '(beneficio neto − flujo operativo) / activos finales', unidad: 'fracción' },
  'trimestre-por-diferencia': { expr: 'acumulado del periodo − acumulado del periodo anterior del mismo ejercicio', unidad: 'moneda' },
  ttm: { expr: 'suma de los 4 últimos trimestres consecutivos', unidad: 'moneda' },
  tendencia: { expr: 'último valor − valor del ejercicio anterior', unidad: 'fracción' },
});

// Métricas sin sentido comparable según perfil → «no_aplica» (con motivo)
const NO_APLICA = Object.freeze({
  financiero: {
    margenBruto: 'banca/seguros: no hay coste de ventas comparable', margenEbitda: 'banca/seguros: el EBITDA no es una medida comparable',
    ndEbitda: 'banca/seguros: la deuda es parte del negocio', deudaNeta: 'banca/seguros: la deuda es parte del negocio', coberturaIntereses: 'banca/seguros: los intereses son ingreso y coste operativo',
    deudaNetaConArrendamientos: 'banca/seguros: la deuda es parte del negocio', ratioCorriente: 'banca/seguros: balance sin corriente/no corriente', fondoManiobra: 'banca/seguros: balance sin corriente/no corriente', variacionFondoManiobra: 'banca/seguros: balance sin corriente/no corriente',
    roic: 'banca/seguros: no hay capital invertido operativo', dso: 'banca/seguros: no aplica', dio: 'banca/seguros: no aplica',
    conversionCaja: 'banca/seguros: el flujo operativo incluye movimientos de depósitos y cartera', conversionFcf: 'banca/seguros: el flujo libre no es comparable', flujoLibre: 'banca/seguros: el flujo libre no es comparable', devengos: 'banca/seguros: no aplica',
  },
  inmobiliario: {
    ratioCorriente: 'inmobiliario: balance sin corriente/no corriente', fondoManiobra: 'inmobiliario: no aplica', variacionFondoManiobra: 'inmobiliario: no aplica',
    dso: 'inmobiliario: no aplica', dio: 'inmobiliario: no aplica', margenBruto: 'inmobiliario: coste de ventas no comparable',
  },
});
export const noAplica = (perfil, metrica) => NO_APLICA[perfil]?.[metrica] ?? null;

// ---------- núcleo: calcular con trazabilidad ----------
// entradas: { nombre: dato }. fn recibe { nombre: valor } y devuelve número, { ns: 'motivo' } (no significativo) o { v, supuesto } (estimado).
const DEFINICIONES = Object.freeze({
  efectivo: 'efectivo y equivalentes de efectivo (sin inversiones financieras)',
  efectivoEInversiones: 'efectivo y equivalentes + inversiones financieras a corto plazo',
  inversionesCortoPlazo: 'valores negociables / inversiones financieras corrientes',
  deudaFinanciera: 'deuda corriente + deuda a largo plazo, sin arrendamientos',
  deudaConArrendamientos: 'deuda financiera + pasivos por arrendamientos',
  arrendamientos: 'pasivos por arrendamientos (según el proveedor)',
  capex: 'compras de inmovilizado material (sin intangibles)', flujoOperativo: 'flujo de caja de las actividades de explotación',
});
const fuentesDe = (d) => d?.fuentes ?? (d?.fuente ? [d.fuente] : []);
function trazar(entradas, periodo) {
  const lista = Object.entries(entradas).map(([k, d]) => ({
    concepto: k, v: tieneValor(d) ? d.v : null, estado: d?.estado ?? null, fuente: d?.fuente ?? (d?.fuentes ? d.fuentes.join('+') : null), tag: d?.tag ?? null,
    ...(d?.formula ? { formula: d.formula } : {}), periodo, ...(DEFINICIONES[d?.concepto ?? k] ? { definicion: DEFINICIONES[d?.concepto ?? k] } : {}),
  }));
  const fuentes = [...new Set(Object.values(entradas).flatMap(fuentesDe))].sort();
  return { entradas: lista, fuentes, ...(fuentes.length > 1 ? { mezcla: `cifras de fuentes distintas (${fuentes.join(' y ')}) en una misma fórmula` } : {}) };
}

// ---------- núcleo: calcular con trazabilidad ----------
// entradas: { nombre: dato }. fn recibe { nombre: valor } y devuelve número, { ns: 'motivo' } (no significativo) o { v, supuesto } (estimado).
// opciones.traza: añade `entradas` (concepto, valor, fuente, etiqueta, periodo, definición), `fuentes` y, si hay más de una, `mezcla`.
export function calcular(formula, entradas, fn, periodo = null, { traza = false } = {}) {
  const inconsistente = Object.entries(entradas).filter(([, d]) => d?.estado === ESTADOS.INCONSISTENTE);
  if (inconsistente.length) return ausente(`entrada inconsistente, no se usa: ${inconsistente.map(([k, d]) => `${k} (${d.motivo})`).join('; ')}`, formula, periodo);
  const faltan = Object.entries(entradas).filter(([, d]) => !tieneValor(d)).map(([k]) => k);
  if (faltan.length) return ausente(`faltan: ${faltan.join(', ')}`, formula, periodo);
  const vals = Object.fromEntries(Object.entries(entradas).map(([k, d]) => [k, d.v]));
  let r;
  try { r = fn(vals); } catch { r = null; }
  const base = { formula, ...(periodo ? { periodo } : {}), ...(traza ? trazar(entradas, periodo) : {}) };
  if (r && typeof r === 'object' && 'ns' in r) return { v: null, estado: ESTADOS.NO_SIGNIFICATIVO, motivo: r.ns, ...base };
  const supuesto = r && typeof r === 'object' ? r.supuesto : null;
  const v = r && typeof r === 'object' ? r.v : r;
  if (typeof v !== 'number' || !Number.isFinite(v)) return { v: null, estado: ESTADOS.NO_SIGNIFICATIVO, motivo: 'resultado no numérico', ...base };
  const confianza = supuesto ? 'baja' : minConfianza(Object.values(entradas).map(confianzaDe));
  return { v: redondear(v), estado: supuesto ? ESTADOS.ESTIMADO : ESTADOS.CALCULADO, confianza, ...(supuesto ? { supuesto } : {}), ...base };
}
const na = (perfil, metrica, periodo) => {
  const m = noAplica(perfil, metrica);
  return m ? { v: null, estado: ESTADOS.NO_APLICA, motivo: m, ...(periodo ? { periodo } : {}) } : null;
};
const ratio = (num, den, nsMotivo = null) => (x) => (x.den === 0 ? { ns: 'denominador cero' } : (nsMotivo && x.den < 0 ? { ns: nsMotivo } : x.num / x.den));

// ---------- completar derivados dentro de un periodo ----------
const TOL_CONCILIACION = 0.005; // 0,5 %: redondeos de la fuente, no un margen para esconder errores
const cercanoRel = (a, b) => Math.abs(a - b) <= TOL_CONCILIACION * Math.max(1, Math.abs(a), Math.abs(b));
const noAplicaDato = (motivo) => ({ v: null, estado: ESTADOS.NO_APLICA, motivo });
const inconsistente = (motivo, formula, detalle) => ({ v: null, estado: ESTADOS.INCONSISTENTE, motivo, formula, ...(detalle ? { detalle } : {}) });

// Deuda: se separa «deuda financiera» (sin arrendamientos) de la de «con arrendamientos» y se EXIGE que el total de la fuente concilie con sus componentes.
function resolverDeuda(o, per) {
  const comps = tieneValor(o.deudaCorriente) && tieneValor(o.deudaLargoPlazo);
  const total = tieneValor(o.deudaTotal) ? o.deudaTotal : null;
  if (!comps) {
    if (total) o.deudaFinanciera = inconsistente('la fuente solo da un total de deuda sin componentes: no se puede saber si incluye arrendamientos ni conciliarlo', 'conciliacionDeuda', { totalFuente: total.v, fuente: total.fuente });
    return;
  }
  // «Préstamos a corto plazo» (ShortTermBorrowings) que igualan o superan la parte corriente de la deuda a largo plazo la ENGLOBAN (caso JNJ); el papel comercial se suma.
  let corriente = o.deudaCorriente, otra = {};
  // Solo si ambas partidas son de la MISMA fuente: el «corriente» de otra fuente (p. ej. Yahoo) ya incluye los préstamos a corto plazo (CAT: sumarlos dos veces descuadraba el total)
  if (tieneValor(o.deudaCortoPlazoOtra) && corriente.tag !== 'DebtCurrent' && o.deudaCortoPlazoOtra.fuente === corriente.fuente) { // DebtCurrent ya incluye préstamos y papel comercial a corto plazo
    if (o.deudaCortoPlazoOtra.tag === 'ShortTermBorrowings' && o.deudaCortoPlazoOtra.v >= corriente.v) corriente = o.deudaCortoPlazoOtra;
    else otra = { deudaCortoPlazoOtra: o.deudaCortoPlazoOtra };
  }
  const fin = calcular('deudaFinanciera', { deudaCorriente: corriente, deudaLargoPlazo: o.deudaLargoPlazo, ...otra }, (x) => Object.values(x).reduce((a, b) => a + b, 0), per, { traza: true });
  const arr = tieneValor(o.arrendamientos) ? o.arrendamientos : null;
  const conArr = arr && tieneValor(fin) ? calcular('deudaConArrendamientos', { deudaFinanciera: fin, arrendamientos: arr }, (x) => x.deudaFinanciera + x.arrendamientos, per, { traza: true }) : null;
  if (!total) { o.deudaFinanciera = { ...fin, conciliacion: 'componentes de la misma fuente; no hay total externo con el que contrastar' }; if (conArr) o.deudaConArrendamientos = conArr; return; }
  if (cercanoRel(total.v, fin.v)) { o.deudaFinanciera = { ...fin, conciliacion: `conciliada: el total de la fuente (${total.v}) iguala corriente + largo plazo (el total no incluye arrendamientos)` }; if (conArr) o.deudaConArrendamientos = conArr; return; }
  if (conArr && cercanoRel(total.v, conArr.v)) { o.deudaFinanciera = { ...fin, conciliacion: `conciliada: el total de la fuente (${total.v}) = corriente + largo plazo + arrendamientos (${arr.v}); el total INCLUYE arrendamientos` }; o.deudaConArrendamientos = conArr; return; }
  const detalle = { totalFuente: total.v, componentes: fin.v ?? null, arrendamientos: arr?.v ?? null, conArrendamientos: conArr?.v ?? null };
  o.deudaFinanciera = inconsistente(`el total de deuda (${total.v}) no concilia con sus componentes (${fin.v}${arr ? `; con arrendamientos ${conArr?.v}` : '; sin dato de arrendamientos'})`, 'conciliacionDeuda', detalle);
}

// Devuelve una copia de los items con los derivados que falten (o que se prefieren calculados: EBITDA y flujo libre). Con perfil «financiero» los indicadores industriales son no_aplica.
export function completar(items, perfil = 'industrial', per = null) {
  const o = { ...items };
  const poner = (k, d) => { if (d.estado === ESTADOS.CALCULADO) o[k] = d; };
  if (!tieneValor(o.beneficioBruto)) poner('beneficioBruto', calcular('beneficioBruto', { ingresos: o.ingresos, costeVentas: o.costeVentas }, (x) => x.ingresos - Math.abs(x.costeVentas)));
  if (!tieneValor(o.pasivos)) poner('pasivos', calcular('pasivos', { activos: o.activos, patrimonio: o.patrimonioTotal ?? o.patrimonio }, (x) => x.activos - x.patrimonio));
  // Si la fuente solo informa el patrimonio TOTAL (con minoritarios) como «patrimonio» (AT&T), el atribuible a la matriz se deriva: total − minoritarios.
  // Así el ROE y el apalancamiento no usan un patrimonio que incluye a los minoritarios frente a un beneficio atribuible.
  if (tieneValor(o.patrimonio) && /^StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest$/.test(o.patrimonio.tag ?? '') && tieneValor(o.minoritarios) && o.minoritarios.v > 0 && (o.minoritarios.fuente ?? o.patrimonio.fuente) === o.patrimonio.fuente) {
    poner('patrimonio', calcular('patrimonioAtribuible', { patrimonioTotal: o.patrimonio, minoritarios: o.minoritarios }, (x) => x.patrimonioTotal - x.minoritarios, per, { traza: true }));
  }
  // caja de una sola fuente: efectivo + inversiones a corto plazo SI ambos vienen de la misma fuente; sustituye a un total de otra fuente (que queda como referencia externa)
  if (tieneValor(o.efectivo) && tieneValor(o.inversionesCortoPlazo) && o.efectivo.fuente && o.efectivo.fuente === o.inversionesCortoPlazo.fuente && !(tieneValor(o.efectivoEInversiones) && o.efectivoEInversiones.fuente === o.efectivo.fuente)) {
    poner('efectivoEInversiones', calcular('efectivoEInversiones', { efectivo: o.efectivo, inversionesCortoPlazo: o.inversionesCortoPlazo }, (x) => x.efectivo + x.inversionesCortoPlazo, per, { traza: true }));
  }
  if (perfil !== 'financiero' && tieneValor(o.capex) && o.capex.estado === ESTADOS.PROVEEDOR && /CapitalExpenditure$/.test(o.capex.tag ?? '') && tieneValor(o.capexIntangibles) && o.capexIntangibles.fuente === o.capex.fuente) {
    poner('capex', calcular('capexMaterial', { capex: o.capex, capexIntangibles: o.capexIntangibles }, (x) => -(Math.abs(x.capex) - Math.abs(x.capexIntangibles)), per, { traza: true }));
  }
  if (perfil === 'financiero') {
    const m = 'banca/seguros: no es comparable con empresas industriales';
    o.ebitda = noAplicaDato(m); o.flujoLibre = noAplicaDato(m); o.deudaFinanciera = noAplicaDato(m); o.deudaConArrendamientos = noAplicaDato(m);
    return o;
  }
  poner('ebitda', calcular('ebitda', { resultadoOperativo: o.resultadoOperativo, amortizaciones: o.amortizaciones }, (x) => x.resultadoOperativo + Math.abs(x.amortizaciones)));
  // el flujo libre SIEMPRE se calcula (flujo operativo − capex); el de Yahoo solo queda como referencia externa
  poner('flujoLibre', calcular('flujoLibre', { flujoOperativo: o.flujoOperativo, capex: o.capex }, (x) => x.flujoOperativo - Math.abs(x.capex), per, { traza: true }));
  resolverDeuda(o, per);
  return o;
}

// Caja para la deuda neta: misma fuente que la deuda si es posible; se prefiere efectivo + inversiones y, si no, efectivo. Una mezcla de fuentes se acepta pero queda marcada.
export function elegirCaja(it, deuda) {
  const fd = fuentesDe(deuda);
  const cand = [it.efectivoEInversiones, it.efectivo].filter(tieneValor);
  const misma = cand.find((c) => fd.length === 1 && fuentesDe(c).length === 1 && fuentesDe(c)[0] === fd[0]);
  return { ...(misma ?? cand[0] ?? ausente('sin efectivo')), concepto: (misma ?? cand[0]) === it.efectivoEInversiones ? 'efectivoEInversiones' : 'efectivo' };
}
const caja = (it) => elegirCaja(it, it.deudaFinanciera);

// Identidad del balance: activos = pasivos + patrimonio total (atribuible + minoritarios). Sin tolerancia «a medida»: solo el redondeo de la fuente.
export const TOL_BALANCE = 0.005;
export function verificarBalance(it) {
  const A = tieneValor(it.activos) ? it.activos.v : null, P = tieneValor(it.pasivos) ? it.pasivos.v : null;
  if (A == null || P == null) return { estado: 'no_verificable', motivo: 'faltan activos o pasivos' };
  if (it.pasivos.estado === ESTADOS.CALCULADO) return { estado: 'no_verificable', motivo: 'los pasivos se han derivado del propio patrimonio (activos − patrimonio): la identidad sería circular' };
  // La identidad solo es DEFINITIVA si todos sus términos vienen de la MISMA fuente: SEC y Yahoo definen distinto el patrimonio total (p. ej. Yahoo incluye
  // las participaciones rescatables en los minoritarios: SBAC) y a veces una fuente reexpresa el balance (EBAY). Con fuentes mezcladas, una diferencia es «no concluyente».
  const fu = (d) => (tieneValor(d) ? (fuentesDe(d).length === 1 ? fuentesDe(d)[0] : 'mixta') : null);
  const S = fu(it.activos);
  const misma = (d) => tieneValor(d) && fu(d) === S;
  let mezcla = fu(it.pasivos) !== S;
  let nota = null;
  let tot = misma(it.patrimonioTotal) ? it.patrimonioTotal : null;
  const pat = misma(it.patrimonio) ? it.patrimonio : null, mi = misma(it.minoritarios) ? it.minoritarios : null;
  // un patrimonio total MENOR que el atribuible implicaría minoritarios negativos: dato no fiable (Agilent: total −226 M$ frente a atribuible 6.741 M$); se descarta y se declara
  if (tot && pat && tot.v - pat.v < -TOL_BALANCE * Math.abs(A)) { nota = `patrimonio total descartado: es inferior al atribuible (${tot.v} < ${pat.v}), lo que implicaría minoritarios negativos`; tot = null; }
  let E = null, via = null, concluyente = true;
  if (tot) { E = tot.v; via = 'patrimonioTotal'; }
  else if (pat && mi) { E = pat.v + mi.v; via = 'patrimonio + minoritarios'; }
  else if (pat) { E = pat.v; via = 'patrimonio atribuible (sin minoritarios informados)'; concluyente = !nota ? false : true; }
  else if (tieneValor(it.patrimonioTotal)) { E = it.patrimonioTotal.v; via = `patrimonioTotal de otra fuente (${fu(it.patrimonioTotal)})`; mezcla = true; }
  else if (tieneValor(it.patrimonio) && tieneValor(it.minoritarios)) { E = it.patrimonio.v + it.minoritarios.v; via = 'patrimonio + minoritarios de otra fuente'; mezcla = true; }
  else if (tieneValor(it.patrimonio)) { E = it.patrimonio.v; via = 'patrimonio atribuible de otra fuente (sin minoritarios informados)'; mezcla = true; concluyente = false; }
  if (E == null) return { estado: 'no_verificable', motivo: 'falta el patrimonio' };
  const T = misma(it.patrimonioTemporal) ? it.patrimonioTemporal.v : 0;
  if (T) via += ' + patrimonio temporal';
  E += T;
  const dif = A - P - E, difPct = Math.abs(dif) / Math.abs(A);
  const base = { via, activos: A, pasivos: P, patrimonio: E, dif: redondear(dif), difPct: Number(difPct.toFixed(5)), tolerancia: TOL_BALANCE, ...(mezcla ? { mezclaFuentes: true } : {}), ...(nota ? { nota } : {}) };
  if (difPct <= TOL_BALANCE) return { estado: 'cuadra', ...base };
  if (mezcla) return { estado: 'no_concluyente', ...base, motivo: 'activos, pasivos y patrimonio proceden de fuentes distintas, que definen el patrimonio de forma diferente: la diferencia no es concluyente' };
  return { estado: concluyente ? 'no_cuadra' : 'no_concluyente', ...base, ...(concluyente ? {} : { motivo: 'no se informan los intereses minoritarios: la diferencia puede deberse a ellos' }) };
}

// Contraste con cifras externas (proveedor) que NO se usan en el cálculo: diferencia y, si se puede, su causa documentada.
export function compararReferencias(p, perfil = 'industrial') {
  if (perfil === 'financiero') return [];
  const it = completar(p.items, perfil, p.fin), alt = p.alt ?? {};
  const out = [];
  const ref = (k) => (tieneValor(alt[k]) ? alt[k] : (p.items[k]?.estado === ESTADOS.PROVEEDOR && it[k]?.estado === ESTADOS.CALCULADO ? p.items[k] : null));
  const refDeuda = alt.deudaTotal ?? null;
  if (tieneValor(refDeuda)) {
    const cands = [it.deudaFinanciera, it.deudaConArrendamientos].filter(tieneValor);
    const ok = cands.find((c) => cercanoRel(c.v, refDeuda.v));
    const c = ok ?? cands[0];
    if (c) {
      const dif = c.v - refDeuda.v;
      out.push({ concepto: 'deudaTotal', calculado: c.v, fuenteCalculo: (c.fuentes ?? [c.fuente]).filter(Boolean).join('+') || null, referencia: refDeuda.v, fuenteReferencia: refDeuda.fuente, tagReferencia: refDeuda.tag, dif: redondear(dif), difPct: Number(((Math.abs(dif) / Math.max(Math.abs(c.v), 1)) * 100).toFixed(2)), coincide: Boolean(ok),
        ...(ok ? {} : { explicacion: 'causa no identificada con los datos disponibles: la deuda del proveedor puede incluir arrendamientos u otras partidas que las etiquetas de la SEC no recogen' }) });
    }
  }
  for (const k of ['flujoLibre', 'efectivoEInversiones']) {
    const r = ref(k), c = it[k];
    if (!r || !tieneValor(c)) continue;
    const dif = c.v - r.v, difPct = Math.abs(dif) / Math.max(Math.abs(c.v), 1);
    const fila = { concepto: k, calculado: c.v, fuenteCalculo: (c.fuentes ?? [c.fuente]).filter(Boolean).join('+') || null, referencia: r.v, fuenteReferencia: r.fuente, tagReferencia: r.tag, dif: redondear(dif), difPct: Number((difPct * 100).toFixed(2)), coincide: difPct <= TOL_CONCILIACION };
    if (!fila.coincide && k === 'flujoLibre') {
      const intang = tieneValor(it.capexIntangibles) ? Math.abs(it.capexIntangibles.v) : null;
      if (intang != null && Math.abs(Math.abs(dif) - intang) <= TOL_CONCILIACION * Math.max(1, intang) + 1) fila.explicacion = `el flujo libre del proveedor resta además las compras de intangibles (${intang}); el cálculo del agente solo resta inmovilizado material`;
      else fila.explicacion = 'causa no identificada con los datos disponibles: definición de CAPEX distinta o dato del proveedor';
    }
    if (!fila.coincide && k === 'efectivoEInversiones') fila.explicacion = 'definición de caja distinta entre fuentes (inversiones financieras incluidas o no)';
    out.push(fila);
  }
  return out;
}

// ---------- búsqueda de periodos comparables ----------
export function buscarPeriodo(lista, fin, objetivoDias, tol) {
  return lista.find((p) => Math.abs(diasEntre(p.fin, fin) - objetivoDias) <= tol) ?? null;
}
const crecimiento = (act, prev, periodo) => calcular('crecimiento', { act, prev }, (x) => (x.prev > 0 ? x.act / x.prev - 1 : { ns: 'periodo comparable no positivo' }), periodo);

// ---------- métricas de un periodo ----------
// ctx: { perfil, tasaLegal, previo (ejercicio anterior, para medias y crecimiento), anterior (trimestre previo, secuencial) }
export function metricasPeriodo(p, { perfil = 'industrial', tasaLegal = null, previo = null, anterior = null, anual = true } = {}) {
  const it = completar(p.items, perfil, p.fin), pit = previo ? completar(previo.items, perfil, previo.fin) : null;
  const per = p.fin;
  const M = {};
  const def = (nombre, fn) => { M[nombre] = na(perfil, nombre, per) ?? fn(); };

  def('margenBruto', () => calcular('margenBruto', { num: it.beneficioBruto, den: it.ingresos }, ratio()));
  def('margenOperativo', () => calcular('margenOperativo', { num: it.resultadoOperativo, den: it.ingresos }, ratio(), per));
  def('margenEbitda', () => calcular('margenEbitda', { num: it.ebitda, den: it.ingresos }, ratio(), per));
  def('margenNeto', () => calcular('margenNeto', { num: it.beneficioNeto, den: it.ingresos }, ratio(), per));
  M.margenBruto.periodo ??= per;

  // crecimiento: interanual (ejercicio anterior, o mismo trimestre del año anterior) y secuencial (trimestres)
  const cmp = pit;
  const g = (k) => crecimiento(it[k], cmp?.[k], per);
  M.crecimientoIngresos = g('ingresos');
  M.crecimientoBeneficioNeto = g('beneficioNeto');
  M.crecimientoBpa = g('bpa');
  if (!anual && anterior) { const ant = completar(anterior.items); M.crecimientoIngresosSecuencial = crecimiento(it.ingresos, ant.ingresos, per); M.crecimientoBeneficioNetoSecuencial = crecimiento(it.beneficioNeto, ant.beneficioNeto, per); }

  // balance (valen en cualquier periodo)
  def('fondoManiobra', () => calcular('fondoManiobra', { ac: it.activosCorrientes, pc: it.pasivosCorrientes }, (x) => x.ac - x.pc, per));
  def('ratioCorriente', () => calcular('ratioCorriente', { ac: it.activosCorrientes, pc: it.pasivosCorrientes }, (x) => (x.pc > 0 ? x.ac / x.pc : { ns: 'pasivos corrientes no positivos' }), per));
  const cajaD = caja(it);
  def('deudaNeta', () => calcular('deudaNeta', { deudaFinanciera: it.deudaFinanciera, [cajaD.concepto ?? 'efectivo']: cajaD }, (x) => x.deudaFinanciera - x[cajaD.concepto ?? 'efectivo'], per, { traza: true }));
  def('deudaNetaConArrendamientos', () => calcular('deudaNetaConArrendamientos', { deudaConArrendamientos: it.deudaConArrendamientos, [cajaD.concepto ?? 'efectivo']: cajaD }, (x) => x.deudaConArrendamientos - x[cajaD.concepto ?? 'efectivo'], per, { traza: true }));
  def('apalancamiento', () => (perfil === 'financiero' ? calcular('apalancamiento', { activos: it.activos, patrimonio: it.patrimonio }, (x) => (x.patrimonio > 0 ? x.activos / x.patrimonio : { ns: 'patrimonio no positivo' }), per) : { v: null, estado: ESTADOS.NO_APLICA, motivo: 'solo se calcula en el perfil financiero', periodo: per }));
  M.deudaNeta ??= ausente('sin calcular');
  if (perfil === 'financiero') {
    // Ratios bancarios: solo con cifras fiables y de definición comparable; el resto figura como NO DISPONIBLE (nunca estimado)
    const oficial = (d) => tieneValor(d) && d.estado === ESTADOS.VERIFICADO;
    const nd = (motivo, requiere) => ({ ...ausente(`no disponible: ${motivo}`, null, per), requiere });
    M.tbvps = calcular('tbvps', { valorContableTangible: it.valorContableTangible, accionesCirculacion: it.accionesCirculacion }, (x) => (x.accionesCirculacion > 0 ? x.valorContableTangible / x.accionesCirculacion : { ns: 'acciones no positivas' }), per, { traza: true });
    M.costIncome = oficial(it.gastosNoFinancieros) && oficial(it.ingresos)
      ? calcular('costIncome', { gastosNoFinancieros: it.gastosNoFinancieros, ingresos: it.ingresos }, (x) => (x.ingresos > 0 ? x.gastosNoFinancieros / x.ingresos : { ns: 'ingresos no positivos' }), per, { traza: true })
      : nd('solo hay datos de proveedor y su definición de gastos no coincide con la publicada por el banco', 'informe anual oficial / ESEF: gastos de explotación e ingresos totales');
    M.cet1 = nd('no figura en las fuentes automáticas', 'informe de Pilar 3 o informe anual (CNMV / ESEF)');
    M.rote = nd('requiere beneficio atribuible a ordinarios y valor contable tangible medio de fuente oficial', 'informe anual oficial');
    M.morosidad = nd('la morosidad (NPL) no figura en las fuentes automáticas', 'informe anual / Pilar 3');
    M.coberturaDudosos = nd('requiere dudosos y provisiones de fuente oficial', 'informe anual / Pilar 3');
    M.costeRiesgo = nd('requiere dotaciones y cartera crediticia media de la misma fuente oficial', 'informe anual oficial');
    M.margenIntereses = nd('requiere margen de intereses y activos rentables medios de fuente oficial', 'informe anual oficial');
    M.loanToDeposit = nd('las fuentes automáticas no dan depósitos de clientes', 'informe anual oficial');
  }

  if (anual) {
    const aut = (nombre, ent, fn) => def(nombre, () => calcular(nombre, ent, fn, per));
    // flujos de caja
    aut('conversionCaja', { num: it.flujoOperativo, den: it.beneficioNeto }, (x) => (x.den > 0 ? x.num / x.den : { ns: 'beneficio neto no positivo' }));
    aut('conversionFcf', { num: it.flujoLibre, den: it.beneficioNeto }, (x) => (x.den > 0 ? x.num / x.den : { ns: 'beneficio neto no positivo' }));
    aut('devengos', { ni: it.beneficioNeto, ocf: it.flujoOperativo, activos: it.activos }, (x) => (x.activos > 0 ? (x.ni - x.ocf) / x.activos : { ns: 'activos no positivos' }));
    // solvencia
    aut('ndEbitda', { nd: M.deudaNeta, ebitda: it.ebitda }, (x) => (x.ebitda > 0 ? x.nd / x.ebitda : { ns: 'EBITDA no positivo' }));
    aut('coberturaIntereses', { ebit: it.resultadoOperativo, int: it.gastosFinancieros }, (x) => (x.int !== 0 ? x.ebit / Math.abs(x.int) : { ns: 'sin gastos financieros' }));
    // rentabilidad (con medias si hay ejercicio anterior)
    const media = (k) => (pit && tieneValor(pit[k]) && tieneValor(it[k]) ? { v: (it[k].v + pit[k].v) / 2, estado: ESTADOS.CALCULADO, confianza: minConfianza([confianzaDe(it[k]), confianzaDe(pit[k])]) } : null);
    const eqM = media('patrimonio'), asM = media('activos');
    def('roe', () => (eqM ? calcular('roeMedio', { ni: it.beneficioNeto, eq: eqM }, (x) => (x.eq > 0 ? x.ni / x.eq : { ns: 'patrimonio no positivo' }), per) : calcular('roeFinal', { ni: it.beneficioNeto, eq: it.patrimonio }, (x) => (x.eq > 0 ? x.ni / x.eq : { ns: 'patrimonio no positivo' }), per)));
    def('roa', () => (asM ? calcular('roaMedio', { ni: it.beneficioNeto, as: asM }, (x) => x.ni / x.as, per) : calcular('roaFinal', { ni: it.beneficioNeto, as: it.activos }, (x) => x.ni / x.as, per)));
    const capInv = (x) => calcular('capitalInvertido', { eq: x.patrimonio, deuda: x.deudaFinanciera, caja: caja(x) }, (v) => v.eq + v.deuda - v.caja);
    const tasa = calcular('tasaEfectiva', { imp: it.impuestos, pre: it.antesImpuestos }, (x) => (x.pre > 0 && Math.abs(x.imp) / x.pre >= 0 && Math.abs(x.imp) / x.pre <= 0.5 ? Math.abs(x.imp) / x.pre : { ns: 'tasa efectiva no utilizable' }));
    def('roic', () => {
      const ci = capInv(it), cp = pit ? capInv(pit) : null;
      const usaMedia = tieneValor(ci) && tieneValor(cp);
      const cap = usaMedia ? { v: (ci.v + cp.v) / 2, estado: ESTADOS.CALCULADO, confianza: minConfianza([confianzaDe(ci), confianzaDe(cp)]) } : ci;
      const tieneTasa = tieneValor(tasa);
      return calcular(usaMedia ? 'roicMedio' : 'roicFinal', { ebit: it.resultadoOperativo, cap, ...(tieneTasa ? { tasa } : {}) }, (x) => {
        if (!(x.cap > 0)) return { ns: 'capital invertido no positivo' };
        if (tieneTasa) return (x.ebit * (1 - x.tasa)) / x.cap;
        if (tasaLegal == null) return { ns: 'sin tasa impositiva utilizable' };
        return { v: (x.ebit * (1 - tasaLegal)) / x.cap, supuesto: `tasa efectiva no utilizable: se usa la tasa legal de referencia (${Math.round(tasaLegal * 100)} %)` };
      }, per);
    });
    // calidad: rotaciones
    aut('dso', { cl: it.clientes, ing: it.ingresos }, (x) => (x.ing > 0 ? (x.cl / x.ing) * 365 : { ns: 'ingresos no positivos' }));
    aut('dio', { inv: it.inventarios, coste: it.costeVentas }, (x) => (Math.abs(x.coste) > 0 ? (x.inv / Math.abs(x.coste)) * 365 : { ns: 'coste de ventas cero' }));
    // circulante y acciones
    def('variacionFondoManiobra', () => (pit ? calcular('variacionFondoManiobra', { act: M.fondoManiobra, prev: calcular('fondoManiobra', { ac: pit.activosCorrientes, pc: pit.pasivosCorrientes }, (x) => x.ac - x.pc) }, (x) => x.act - x.prev, per) : ausente('sin ejercicio anterior', 'variacionFondoManiobra', per)));
    const acc = (x) => (tieneValor(x.accionesCirculacion) ? x.accionesCirculacion : x.accionesMedias);
    M.variacionAcciones = calcular('crecimiento', { act: acc(it), prev: pit ? acc(pit) : null }, (x) => (x.prev > 0 ? x.act / x.prev - 1 : { ns: 'acciones previas no positivas' }), per);
  }
  for (const k of Object.keys(M)) if (M[k] && M[k].periodo === undefined) M[k].periodo = per;
  return M;
}

// ---------- TTM (4 trimestres consecutivos) ----------
const FLUJOS_TTM = ['ingresos', 'resultadoOperativo', 'amortizaciones', 'beneficioNeto', 'flujoOperativo', 'capex', 'impuestos', 'antesImpuestos', 'gastosFinancieros'];
const p0items = (t, k) => t[0].items[k];
export function calcularTtm(trimestres, { perfil = 'industrial' } = {}) {
  const t = trimestres.slice(0, 4);
  if (t.length < 4) return { disponible: false, motivo: `solo hay ${t.length} trimestre(s) con datos` };
  for (let i = 0; i < 3; i++) { const gap = diasEntre(t[i + 1].fin, t[i].fin); if (gap < 70 || gap > 115) return { disponible: false, motivo: `los trimestres no son consecutivos (hueco de ${gap} días entre ${t[i + 1].fin} y ${t[i].fin})` }; }
  const items = {};
  const dentro = t.map((p) => completar(p.items, perfil, p.fin));
  for (const k of FLUJOS_TTM) {
    items[k] = calcular('ttm', Object.fromEntries(dentro.map((x, i) => [`q${i}`, x[k]])), (x) => Object.values(x).reduce((a, b) => a + b, 0));
    if (items[k].estado === ESTADOS.CALCULADO) items[k].periodo = `${t[3].fin}..${t[0].fin}`;
  }
  const ult = dentro[0];
  for (const k of ['activos', 'patrimonio', 'efectivo', 'efectivoEInversiones', 'inversionesCortoPlazo', 'deudaTotal', 'deudaCorriente', 'deudaLargoPlazo', 'deudaCortoPlazoOtra', 'arrendamientos', 'activosCorrientes', 'pasivosCorrientes']) if (p0items(t, k)) items[k] = p0items(t, k);
  const p = { fin: t[0].fin, items };
  const m = metricasPeriodo(p, { perfil, anual: false });
  const it = completar(items, perfil, t[0].fin);
  const out = { disponible: true, desde: t[3].fin, hasta: t[0].fin, items: {}, metricas: {} };
  for (const k of ['ingresos', 'resultadoOperativo', 'ebitda', 'beneficioNeto', 'flujoOperativo', 'flujoLibre']) out.items[k] = it[k] ?? ausente('sin dato');
  for (const k of ['margenOperativo', 'margenEbitda', 'margenNeto']) out.metricas[k] = m[k];
  const flags = {
    deudaNeta: m.deudaNeta,
    ndEbitda: na(perfil, 'ndEbitda', t[0].fin) ?? calcular('ndEbitda', { nd: m.deudaNeta, ebitda: it.ebitda }, (x) => (x.ebitda > 0 ? x.nd / x.ebitda : { ns: 'EBITDA no positivo' }), t[0].fin),
    conversionFcf: na(perfil, 'conversionFcf', t[0].fin) ?? calcular('conversionFcf', { num: it.flujoLibre, den: it.beneficioNeto }, (x) => (x.den > 0 ? x.num / x.den : { ns: 'beneficio neto no positivo' }), t[0].fin),
  };
  Object.assign(out.metricas, flags);
  return out;
}

// ---------- tendencias ----------
const UMBRAL = { margenOperativo: 0.01, margenNeto: 0.01, margenBruto: 0.01, margenEbitda: 0.01, roic: 0.02, roe: 0.02, conversionFcf: 0.1, conversionCaja: 0.1 };
export function tendencia(serie, umbral) {
  // serie: [{ fin, dato }] de más reciente a más antiguo
  const v = serie.filter((s) => tieneValor(s.dato));
  if (v.length < 2) return { disponible: false, motivo: 'menos de dos ejercicios con dato' };
  const [a, b] = v;
  const delta = redondear(a.dato.v - b.dato.v);
  const direccion = delta > umbral ? 'mejora' : delta < -umbral ? 'deterioro' : 'estable';
  return { disponible: true, desde: b.fin, hasta: a.fin, anterior: b.dato.v, ultimo: a.dato.v, delta, direccion, formula: 'tendencia', umbral, confianza: minConfianza([confianzaDe(a.dato), confianzaDe(b.dato)]) };
}

// ---------- empresa completa ----------
// ds: { perfil, tasaLegal, anual: [{fin, items}], trimestral: [{fin, items}] } (periodos de más reciente a más antiguo)
export function calcularEmpresa(ds) {
  const perfil = ds.perfil ?? 'industrial';
  const anual = ds.anual.map((p) => ({ fin: p.fin, metricas: metricasPeriodo(p, { perfil, tasaLegal: ds.tasaLegal, previo: buscarPeriodo(ds.anual, p.fin, 365, 25) }) }));
  const trimestral = ds.trimestral.map((p) => ({
    fin: p.fin,
    metricas: metricasPeriodo(p, { perfil, tasaLegal: ds.tasaLegal, previo: buscarPeriodo(ds.trimestral, p.fin, 365, 25), anterior: buscarPeriodo(ds.trimestral, p.fin, 91, 25), anual: false }),
  }));
  const ttm = calcularTtm(ds.trimestral, { perfil });
  const tendencias = {};
  for (const k of Object.keys(UMBRAL)) {
    if (noAplica(perfil, k)) continue;
    tendencias[k] = tendencia(anual.map((a) => ({ fin: a.fin, dato: a.metricas[k] })), UMBRAL[k]);
  }
  return { anual, trimestral, ttm, tendencias };
}
