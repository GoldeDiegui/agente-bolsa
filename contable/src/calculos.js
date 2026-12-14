// Motor de cálculo DETERMINISTA: ratios, tendencias y series a partir de periodos normalizados. Sin red, sin IA, sin azar.
// Reglas de oro: (1) si falta una entrada, el resultado es «ausente» con el motivo, nunca 0; (2) cada resultado lleva su fórmula y su confianza;
// (3) si la métrica no es comparable en el perfil sectorial, es «no_aplica»; (4) un supuesto explícito convierte el resultado en «estimado».
import { ESTADOS, ausente, confianzaDe, minConfianza, redondear, tieneValor, diasEntre } from './modelo.js';

// ---------- fórmulas (se publican en el informe, una sola vez) ----------
export const FORMULAS = Object.freeze({
  beneficioBruto: { expr: 'ingresos − |coste de ventas|', unidad: 'moneda' },
  ebitda: { expr: 'resultado operativo + |amortizaciones|', unidad: 'moneda' },
  flujoLibre: { expr: 'flujo operativo − |capex|', unidad: 'moneda' },
  deudaTotal: { expr: 'deuda corriente + deuda a largo plazo (sin arrendamientos si la fuente no los incluye)', unidad: 'moneda' },
  pasivos: { expr: 'activos − patrimonio neto', unidad: 'moneda' },
  caja: { expr: 'efectivo e inversiones a corto plazo (si existen) o efectivo y equivalentes', unidad: 'moneda' },
  margenBruto: { expr: 'beneficio bruto / ingresos', unidad: 'fracción' },
  margenOperativo: { expr: 'resultado operativo / ingresos', unidad: 'fracción' },
  margenEbitda: { expr: 'EBITDA / ingresos', unidad: 'fracción' },
  margenNeto: { expr: 'beneficio neto / ingresos', unidad: 'fracción' },
  crecimiento: { expr: 'valor / valor del periodo comparable − 1 (solo si el comparable es positivo)', unidad: 'fracción' },
  conversionCaja: { expr: 'flujo operativo / beneficio neto (solo si el beneficio neto es positivo)', unidad: 'x' },
  conversionFcf: { expr: 'flujo libre / beneficio neto (solo si el beneficio neto es positivo)', unidad: 'x' },
  deudaNeta: { expr: 'deuda financiera total − caja', unidad: 'moneda' },
  ndEbitda: { expr: 'deuda neta / EBITDA (solo si EBITDA > 0)', unidad: 'x' },
  coberturaIntereses: { expr: 'resultado operativo / |gastos financieros|', unidad: 'x' },
  ratioCorriente: { expr: 'activos corrientes / pasivos corrientes', unidad: 'x' },
  fondoManiobra: { expr: 'activos corrientes − pasivos corrientes', unidad: 'moneda' },
  variacionFondoManiobra: { expr: 'fondo de maniobra − fondo de maniobra del ejercicio anterior', unidad: 'moneda' },
  roeMedio: { expr: 'beneficio neto / media(patrimonio inicial, final) (solo si > 0)', unidad: 'fracción' },
  roeFinal: { expr: 'beneficio neto / patrimonio final (no hay ejercicio anterior; solo si > 0)', unidad: 'fracción' },
  roaMedio: { expr: 'beneficio neto / media(activos inicial, final)', unidad: 'fracción' },
  roaFinal: { expr: 'beneficio neto / activos finales (no hay ejercicio anterior)', unidad: 'fracción' },
  capitalInvertido: { expr: 'patrimonio + deuda financiera total − caja', unidad: 'moneda' },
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
    ratioCorriente: 'banca/seguros: balance sin corriente/no corriente', fondoManiobra: 'banca/seguros: balance sin corriente/no corriente', variacionFondoManiobra: 'banca/seguros: balance sin corriente/no corriente',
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
export function calcular(formula, entradas, fn, periodo = null) {
  const faltan = Object.entries(entradas).filter(([, d]) => !tieneValor(d)).map(([k]) => k);
  if (faltan.length) return ausente(`faltan: ${faltan.join(', ')}`, formula, periodo);
  const vals = Object.fromEntries(Object.entries(entradas).map(([k, d]) => [k, d.v]));
  let r;
  try { r = fn(vals); } catch { r = null; }
  const base = { formula, ...(periodo ? { periodo } : {}) };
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
// Devuelve una copia de los items con los conceptos derivados que falten (o que se prefieren calculados: EBITDA y flujo libre).
export function completar(items) {
  const o = { ...items };
  const poner = (k, d) => { if (d.estado === ESTADOS.CALCULADO) o[k] = d; };
  if (!tieneValor(o.beneficioBruto)) poner('beneficioBruto', calcular('beneficioBruto', { ingresos: o.ingresos, costeVentas: o.costeVentas }, (x) => x.ingresos - Math.abs(x.costeVentas)));
  poner('ebitda', calcular('ebitda', { resultadoOperativo: o.resultadoOperativo, amortizaciones: o.amortizaciones }, (x) => x.resultadoOperativo + Math.abs(x.amortizaciones)));
  poner('flujoLibre', calcular('flujoLibre', { flujoOperativo: o.flujoOperativo, capex: o.capex }, (x) => x.flujoOperativo - Math.abs(x.capex)));
  if (!tieneValor(o.deudaTotal)) poner('deudaTotal', calcular('deudaTotal', { deudaCorriente: o.deudaCorriente, deudaLargoPlazo: o.deudaLargoPlazo }, (x) => x.deudaCorriente + x.deudaLargoPlazo));
  if (!tieneValor(o.pasivos)) poner('pasivos', calcular('pasivos', { activos: o.activos, patrimonio: o.patrimonio }, (x) => x.activos - x.patrimonio));
  return o;
}
const caja = (it) => (tieneValor(it.efectivoEInversiones) ? it.efectivoEInversiones : it.efectivo);

// ---------- búsqueda de periodos comparables ----------
export function buscarPeriodo(lista, fin, objetivoDias, tol) {
  return lista.find((p) => Math.abs(diasEntre(p.fin, fin) - objetivoDias) <= tol) ?? null;
}
const crecimiento = (act, prev, periodo) => calcular('crecimiento', { act, prev }, (x) => (x.prev > 0 ? x.act / x.prev - 1 : { ns: 'periodo comparable no positivo' }), periodo);

// ---------- métricas de un periodo ----------
// ctx: { perfil, tasaLegal, previo (ejercicio anterior, para medias y crecimiento), anterior (trimestre previo, secuencial) }
export function metricasPeriodo(p, { perfil = 'industrial', tasaLegal = null, previo = null, anterior = null, anual = true } = {}) {
  const it = completar(p.items), pit = previo ? completar(previo.items) : null;
  const per = p.fin;
  const M = {};
  const def = (nombre, fn) => { M[nombre] = na(perfil, nombre, per) ?? fn(); };

  def('margenBruto', () => calcular('margenBruto', { num: it.beneficioBruto, den: it.ingresos }, ratio()));
  def('margenOperativo', () => calcular('margenOperativo', { num: it.resultadoOperativo, den: it.ingresos }, ratio(), per));
  def('margenEbitda', () => calcular('margenEbitda', { num: it.ebitda, den: it.ingresos }, ratio(), per));
  def('margenNeto', () => calcular('margenNeto', { num: it.beneficioNeto, den: it.ingresos }, ratio(), per));
  M.margenBruto.periodo ??= per;

  // crecimiento: interanual (ejercicio anterior, o mismo trimestre del año anterior) y secuencial (trimestres)
  const cmp = previo ? completar(previo.items) : null;
  const g = (k) => crecimiento(it[k], cmp?.[k], per);
  M.crecimientoIngresos = g('ingresos');
  M.crecimientoBeneficioNeto = g('beneficioNeto');
  M.crecimientoBpa = g('bpa');
  if (!anual && anterior) { const ant = completar(anterior.items); M.crecimientoIngresosSecuencial = crecimiento(it.ingresos, ant.ingresos, per); M.crecimientoBeneficioNetoSecuencial = crecimiento(it.beneficioNeto, ant.beneficioNeto, per); }

  // balance (valen en cualquier periodo)
  def('fondoManiobra', () => calcular('fondoManiobra', { ac: it.activosCorrientes, pc: it.pasivosCorrientes }, (x) => x.ac - x.pc, per));
  def('ratioCorriente', () => calcular('ratioCorriente', { ac: it.activosCorrientes, pc: it.pasivosCorrientes }, (x) => (x.pc > 0 ? x.ac / x.pc : { ns: 'pasivos corrientes no positivos' }), per));
  def('deudaNeta', () => calcular('deudaNeta', { deuda: it.deudaTotal, caja: caja(it) }, (x) => x.deuda - x.caja, per));
  def('apalancamiento', () => (perfil === 'financiero' ? calcular('apalancamiento', { activos: it.activos, patrimonio: it.patrimonio }, (x) => (x.patrimonio > 0 ? x.activos / x.patrimonio : { ns: 'patrimonio no positivo' }), per) : { v: null, estado: ESTADOS.NO_APLICA, motivo: 'solo se calcula en el perfil financiero', periodo: per }));
  M.deudaNeta ??= ausente('sin calcular');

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
    const capInv = (x) => calcular('capitalInvertido', { eq: x.patrimonio, deuda: x.deudaTotal, caja: caja(x) }, (v) => v.eq + v.deuda - v.caja);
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
export function calcularTtm(trimestres, { perfil = 'industrial' } = {}) {
  const t = trimestres.slice(0, 4);
  if (t.length < 4) return { disponible: false, motivo: `solo hay ${t.length} trimestre(s) con datos` };
  for (let i = 0; i < 3; i++) { const gap = diasEntre(t[i + 1].fin, t[i].fin); if (gap < 70 || gap > 115) return { disponible: false, motivo: `los trimestres no son consecutivos (hueco de ${gap} días entre ${t[i + 1].fin} y ${t[i].fin})` }; }
  const items = {};
  const dentro = t.map((p) => completar(p.items));
  for (const k of FLUJOS_TTM) {
    items[k] = calcular('ttm', Object.fromEntries(dentro.map((x, i) => [`q${i}`, x[k]])), (x) => Object.values(x).reduce((a, b) => a + b, 0));
    if (items[k].estado === ESTADOS.CALCULADO) items[k].periodo = `${t[3].fin}..${t[0].fin}`;
  }
  const ult = dentro[0];
  for (const k of ['activos', 'patrimonio', 'efectivo', 'efectivoEInversiones', 'deudaTotal', 'deudaCorriente', 'deudaLargoPlazo', 'activosCorrientes', 'pasivosCorrientes']) items[k] = ult[k];
  const p = { fin: t[0].fin, items };
  const m = metricasPeriodo(p, { perfil, anual: false });
  const it = completar(items);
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
