// Ensamblado del informe contable (JSON versionado) y su validación.
// Bloques, con origen siempre separado:
//   datos           cifras ORIGINALES de las fuentes (verificado / proveedor), cada una con fuente, etiqueta, fecha de presentación y de obtención
//   calculos        resultados del CÓDIGO (ratios, tendencias, derivados), cada uno con fórmula y confianza
//   evaluacion      conclusiones por REGLAS sobre los cálculos (fortalezas, debilidades, anomalías, resumen); determinista
//   interpretacion  texto de un narrador (reglas o IA) SIN cifras propias; se añade aparte y nunca altera los bloques anteriores
import { FORMULA_SUMA_DIMENSIONAL } from './fuentes/sec-instancia.js';
import crypto from 'node:crypto';
import { fusionar } from './fusion.js';
import { calcularEmpresa, completar, compararReferencias, verificarBalance, FORMULAS } from './calculos.js';
import { detectarAnomalias } from './anomalias.js';
import { ESTADOS, tieneValor, confianzaDe, diasEntre, aFecha, sumarDias } from './modelo.js';
import { pct, pp, veces, numero, importe } from './formato.js';

export const ESQUEMA = 1;
export const MOSTRAR_ANUAL = 5, MOSTRAR_TRIMESTRAL = 8;
const VIGENCIA_DIAS = 14;

// Conceptos que deberían existir para considerar «completo» un ejercicio, según perfil
const CLAVE = {
  industrial: ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'capex', 'activos', 'activosCorrientes', 'pasivosCorrientes', 'patrimonio', 'efectivo', 'deudaFinanciera', 'amortizaciones'],
  financiero: ['ingresos', 'beneficioNeto', 'activos', 'patrimonio', 'bpa'],
};
CLAVE.servicios_publicos = CLAVE.industrial; CLAVE.inmobiliario = ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'activos', 'patrimonio', 'efectivo', 'deudaFinanciera'];

const sinFechas = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'obtenido' ? undefined : v)));
const val = (d) => (tieneValor(d) ? d.v : null);

// ---------- evaluación por reglas ----------
function evaluar(ds, calc, alertas) {
  const perfil = ds.perfil, m0 = calc.anual[0]?.metricas, fin0 = calc.anual[0]?.fin;
  const F = [], D = [];
  if (!m0) return { fortalezas: F, debilidades: D };
  const add = (lista, id, texto, refs, datos) => lista.push({ id, texto, evidencia: refs.filter((r) => r.valor != null), confianza: datos.filter(Boolean).map(confianzaDe).reduce((a, c) => (a === 'baja' || c === 'baja' ? 'baja' : a === 'media' || c === 'media' ? 'media' : 'alta'), 'alta') });
  const ref = (n, v) => ({ ref: n, periodo: fin0, valor: v });
  const industrial = perfil === 'industrial', operativo = perfil !== 'financiero';
  const nd = val(m0.deudaNeta), ndE = val(m0.ndEbitda), roic = val(m0.roic), roe = val(m0.roe), cf = val(m0.conversionFcf), g = val(m0.crecimientoIngresos);
  const ni = val(m0.margenNeto), cc = val(m0.coberturaIntereses), rc = val(m0.ratioCorriente), acc = val(m0.variacionAcciones);
  const tendOp = calc.tendencias?.margenOperativo, tendRoe = calc.tendencias?.roe;

  if (operativo) {
    if (nd != null && nd < 0) add(F, 'caja-neta', `Caja neta: el efectivo supera a la deuda financiera en ${importe(-nd, ds.moneda)}.`, [ref('deudaNeta', nd)], [m0.deudaNeta]);
    else if (ndE != null && ndE <= 1) add(F, 'apalancamiento-bajo', `Endeudamiento bajo: deuda neta/EBITDA de ${veces(ndE)}.`, [ref('ndEbitda', ndE)], [m0.ndEbitda]);
    if (cc != null && cc >= 10) add(F, 'cobertura-alta', `Gran holgura para pagar intereses: el resultado operativo los cubre ${veces(cc)}.`, [ref('coberturaIntereses', cc)], [m0.coberturaIntereses]);
    if (industrial && rc != null && rc >= 1.5) add(F, 'liquidez-holgada', `Liquidez corriente holgada (ratio corriente ${numero(rc)}).`, [ref('ratioCorriente', rc)], [m0.ratioCorriente]);
    if (industrial && cf != null && cf >= 0.9) add(F, 'conversion-alta', `Alta conversión del beneficio en caja libre (${veces(cf, 2)} el beneficio neto).`, [ref('conversionFcf', cf)], [m0.conversionFcf]);
    if (industrial && roic != null && roic >= 0.15) add(F, 'roic-alto', `Rentabilidad sobre el capital invertido alta (ROIC ${pct(roic)}${m0.roic.estado === ESTADOS.ESTIMADO ? ', con tasa impositiva estimada' : ''}).`, [ref('roic', roic)], [m0.roic]);
    if (industrial && roic != null && roic < 0.05 && val(m0.margenOperativo) != null) add(D, 'roic-bajo', `Rentabilidad sobre el capital invertido baja (ROIC ${pct(roic)}).`, [ref('roic', roic)], [m0.roic]);
    if (ndE != null && ndE >= 3) add(D, 'apalancamiento-alto', `Endeudamiento notable: deuda neta/EBITDA de ${veces(ndE)}.`, [ref('ndEbitda', ndE)], [m0.ndEbitda]);
    if (industrial && cf != null && cf < 0.5) add(D, 'conversion-baja', `Baja conversión del beneficio en caja libre (${veces(cf, 2)} el beneficio neto).`, [ref('conversionFcf', cf)], [m0.conversionFcf]);
    if (tendOp?.disponible && tendOp.direccion === 'mejora') add(F, 'margen-mejora', `El margen operativo mejora (${pp(tendOp.delta)} frente al ejercicio anterior).`, [ref('margenOperativo', tendOp.ultimo)], []);
    if (tendOp?.disponible && tendOp.direccion === 'deterioro') add(D, 'margen-deterioro', `El margen operativo se deteriora (${pp(tendOp.delta)} frente al ejercicio anterior).`, [ref('margenOperativo', tendOp.ultimo)], []);
  } else {
    if (roe != null && roe >= 0.12) add(F, 'roe-alto', `Rentabilidad sobre recursos propios alta (ROE ${pct(roe)}).`, [ref('roe', roe)], [m0.roe]);
    if (roe != null && roe < 0.06) add(D, 'roe-bajo', `Rentabilidad sobre recursos propios baja (ROE ${pct(roe)}).`, [ref('roe', roe)], [m0.roe]);
    if (tendRoe?.disponible && tendRoe.direccion === 'deterioro') add(D, 'roe-deterioro', `El ROE se deteriora (${pp(tendRoe.delta)} frente al ejercicio anterior).`, [ref('roe', tendRoe.ultimo)], []);
    if (tendRoe?.disponible && tendRoe.direccion === 'mejora') add(F, 'roe-mejora', `El ROE mejora (${pp(tendRoe.delta)} frente al ejercicio anterior).`, [ref('roe', tendRoe.ultimo)], []);
  }
  if (g != null && g >= 0.1) add(F, 'crecimiento-ingresos', `Los ingresos crecen ${pct(g)} frente al ejercicio anterior.`, [ref('crecimientoIngresos', g)], [m0.crecimientoIngresos]);
  if (g != null && g < 0) add(D, 'ingresos-caen', `Los ingresos caen ${pct(-g)} frente al ejercicio anterior.`, [ref('crecimientoIngresos', g)], [m0.crecimientoIngresos]);
  if (acc != null && acc <= -0.02) add(F, 'acciones-reducen', `El número de acciones se reduce un ${pct(-acc)} (menos acciones entre las que repartir el beneficio).`, [ref('variacionAcciones', acc)], [m0.variacionAcciones]);
  if (ni != null && ni < 0) add(D, 'beneficio-negativo', `La empresa pierde dinero: margen neto de ${pct(ni)}.`, [ref('margenNeto', ni)], [m0.margenNeto]);
  return { fortalezas: F, debilidades: D };
}

function resumen(ds, calc, ev, alertas, cal) {
  const m0 = calc.anual[0]?.metricas;
  if (!m0) return `Sin datos suficientes para resumir la situación contable de ${ds.nombre} (${ds.simbolo}).`;
  const ing = ds.anual[0].items.ingresos;
  const partes = [`${ds.nombre} (${ds.simbolo}, perfil ${ds.perfil}). Último ejercicio cerrado: ${ds.anual[0].fin}.`];
  const cifras = [];
  if (tieneValor(ing)) cifras.push(`ingresos de ${importe(ing.v, ds.moneda)}${tieneValor(m0.crecimientoIngresos) ? ` (${pct(m0.crecimientoIngresos.v)} interanual)` : ''}`);
  if (tieneValor(m0.margenOperativo)) cifras.push(`margen operativo de ${pct(m0.margenOperativo.v)}`);
  if (tieneValor(m0.margenNeto)) cifras.push(`margen neto de ${pct(m0.margenNeto.v)}`);
  if (tieneValor(m0.roe)) cifras.push(`ROE de ${pct(m0.roe.v)}`);
  if (tieneValor(m0.ndEbitda)) cifras.push(`deuda neta/EBITDA de ${veces(m0.ndEbitda.v)}`);
  if (cifras.length) partes.push(`Cifras: ${cifras.join(', ')}.`);
  partes.push(`${ev.fortalezas.length} fortaleza(s) y ${ev.debilidades.length} debilidad(es) según las reglas; ${alertas.length} señal(es) a revisar${alertas[0] ? ` (la más relevante: ${alertas[0].titulo.toLowerCase()})` : ''}.`);
  const dm = cal.dimensiones;
  partes.push(`Calidad de los datos: global ${cal.nivel}, el peor de cuatro dimensiones: cobertura ${dm.cobertura.nivel} (${pct(cal.cobertura, 0)}), fuente ${dm.fuente.nivel} (${pct(dm.fuente.porcentajeOficial, 0)} de los indicadores clave, oficial verificado), consistencia ${dm.consistencia.nivel}, actualidad ${dm.actualidad.nivel}.`);
  const apt = cal.aptitudDecisionesInversion;
  partes.push(apt.apta ? 'Apto para decisiones de inversión: fuente oficial verificada y sin dimensión de calidad baja.' : `NO APTO PARA DECISIONES DE INVERSIÓN: información contable no verificada (${apt.motivos[0]}).`);
  return partes.join(' ');
}

// ---------- calidad de los datos: cuatro dimensiones SEPARADAS ----------
//   cobertura     ¿cuántos indicadores clave tienen dato?            (tener muchos datos)
//   fuente        ¿de dónde vienen? oficial verificado / proveedor / calculado / estimado / ausente   (tener datos fiables)
//   consistencia  ¿cuadran las relaciones contables y las fórmulas?
//   actualidad    ¿cómo de antiguo es el último periodo?
// El nivel global es el PEOR de las cuatro: muchos campos rellenos con datos de proveedor o con descuadres no pueden dar «alto».
const ORD = { alta: 3, media: 2, baja: 1 };
const peor = (...n) => ['baja', 'media', 'alta'].find((x) => n.some((y) => y === x)) ?? 'baja';
const NIVEL_GLOBAL = { alta: 'alto', media: 'medio', baja: 'bajo' };

function clasificar(d) {
  if (!d) return 'ausente';
  switch (d.estado) {
    case ESTADOS.VERIFICADO: return 'oficial_verificado';
    case ESTADOS.PROVEEDOR: return 'proveedor';
    case ESTADOS.CALCULADO: return d.confianza === 'alta' ? 'calculado_sobre_oficial' : 'calculado_sobre_proveedor';
    case ESTADOS.ESTIMADO: return 'estimado';
    case ESTADOS.INCONSISTENTE: return 'inconsistente';
    case ESTADOS.NO_APLICA: return 'no_aplica';
    default: return 'ausente';
  }
}

// ---------- actualidad ----------
// Antes se medía SOLO el último ejercicio anual (≤400 días = «alta»): un dato de hace 351 días salía «alta» aunque hubiera trimestres
// más recientes (o no los hubiera) y sin distinguir empresas trimestrales, semestrales o solo anuales.
// Ahora: se toma el periodo MÁS RECIENTE disponible (anual o trimestral), se detecta la frecuencia de publicación por la separación entre
// periodos y se compara con el ciclo + el retraso razonable de publicación. Además, un dato de más de 300 días no puede ser «alta» y el
// último anual no puede estar atrasado respecto de su calendario (ejercicio + 120 días).
export const ACTUALIDAD = Object.freeze({
  ciclo: { trimestral: 91, semestral: 182, anual: 365 },
  retraso: { trimestral: 60, semestral: 90, anual: 120 },
  maxAlta: 300,
  anualAtrasado: 365 + 120,
  anualMuyAtrasado: 365 + 240,
});
export function detectarFrecuencia(periodos) {
  const f = (periodos ?? []).map((p) => p.fin).filter(Boolean).sort().reverse();
  if (f.length < 2) return { frecuencia: null, mediana: null };
  const gaps = f.slice(0, 6).slice(1).map((x, i) => diasEntre(x, f[i])).sort((a, b) => a - b);
  const mediana = gaps[Math.floor(gaps.length / 2)];
  return { frecuencia: mediana <= 120 ? 'trimestral' : mediana <= 220 ? 'semestral' : 'anual', mediana };
}
export function evaluarActualidad(ds, hoy) {
  const a0 = ds.anual[0], q0 = ds.trimestral[0];
  const edadAnual = a0 ? diasEntre(a0.fin, hoy) : null, edadTrim = q0 ? diasEntre(q0.fin, hoy) : null;
  const det = detectarFrecuencia(ds.trimestral);
  const frecuencia = det.frecuencia ?? 'anual';
  const edades = [edadAnual, edadTrim].filter((x) => x != null);
  const edadReciente = edades.length ? Math.min(...edades) : null;
  const periodoReferencia = edadReciente == null ? null : edadReciente === edadTrim ? { tipo: 'trimestral', fin: q0.fin } : { tipo: 'anual', fin: a0.fin };
  const umbral = ACTUALIDAD.ciclo[frecuencia] + ACTUALIDAD.retraso[frecuencia];
  const motivos = [];
  let nivelPeriodo = 'baja';
  if (edadReciente != null) {
    nivelPeriodo = edadReciente <= Math.min(umbral, ACTUALIDAD.maxAlta) ? 'alta' : edadReciente <= umbral * 1.5 ? 'media' : 'baja';
    if (edadReciente > ACTUALIDAD.maxAlta && edadReciente <= umbral) motivos.push(`el dato más reciente tiene ${edadReciente} días (más de ${ACTUALIDAD.maxAlta} días): no se considera actualidad alta aunque encaje con la frecuencia ${frecuencia}`);
    else if (nivelPeriodo !== 'alta') motivos.push(`el periodo más reciente (${periodoReferencia.tipo}, ${periodoReferencia.fin}) tiene ${edadReciente} días; el umbral para frecuencia ${frecuencia} es ${umbral}`);
  } else motivos.push('sin ningún periodo disponible');
  let nivelAnual = 'alta';
  if (edadAnual == null) nivelAnual = 'baja';
  else if (edadAnual > ACTUALIDAD.anualMuyAtrasado) nivelAnual = 'baja';
  else if (edadAnual > ACTUALIDAD.anualAtrasado) nivelAnual = 'media';
  if (nivelAnual !== 'alta') motivos.push(`el último ejercicio anual (${a0?.fin ?? 'n/d'}) tiene ${edadAnual ?? 'n/d'} días: debería haberse publicado uno más reciente`);
  const nivel = peor(nivelPeriodo, nivelAnual);
  return {
    nivel, criterio: 'periodo más reciente (anual o trimestral) frente a la frecuencia de publicación detectada; ver ACTUALIDAD en informe.js',
    frecuenciaDetectada: det.frecuencia ?? 'sin trimestres suficientes (se asume anual)', separacionMedianaDias: det.mediana, umbralDias: umbral,
    periodoReferencia, antiguedadReferenciaDias: edadReciente,
    ultimoAnual: a0?.fin ?? null, ultimoTrimestre: q0?.fin ?? null, antiguedadAnualDias: edadAnual, antiguedadTrimestreDias: edadTrim,
    motivos,
  };
}

// ---------- aptitud para decisiones de inversión ----------
// Indicador EXPLÍCITO y fail-closed: solo es «apta» una empresa con fuente oficial verificada (SEC) y sin dimensión de calidad «baja».
// Un informe cuyos datos proceden solo de un proveedor (Yahoo) NUNCA puede ser apto, con independencia de lo completo o coherente que parezca.
export function evaluarAptitud({ tieneFuenteOficial, dims, global }) {
  const motivos = [];
  if (!tieneFuenteOficial) motivos.push('sin fuente oficial: todas las cifras proceden de un proveedor no oficial (Yahoo Finance) y ninguna está verificada');
  if (dims.fuente !== 'alta') motivos.push(`calidad de fuente ${dims.fuente}: menos del 85 % de los indicadores clave son oficiales verificados`);
  if (dims.consistencia === 'baja') motivos.push('consistencia baja: hay relaciones contables que no cuadran');
  if (dims.actualidad === 'baja') motivos.push('actualidad baja: los datos están desfasados');
  if (dims.cobertura === 'baja') motivos.push('cobertura baja: faltan muchos indicadores clave');
  if (global === 'baja') motivos.push('calidad global baja');
  const apta = motivos.length === 0;
  return {
    apta, estado: apta ? 'apta' : 'no_apta', informacionContableVerificada: apta, fuenteOficial: Boolean(tieneFuenteOficial), motivos,
    aviso: apta ? null : 'NO USAR PARA DECISIONES DE INVERSIÓN: información contable no verificada. Los datos pueden consultarse solo como referencia informativa.',
    criterios: 'apta = fuente oficial presente + fuente alta + consistencia, actualidad y cobertura no bajas (nivel global no bajo). Cualquier otro caso es no_apta.',
  };
}

function calidadDatos(ds, ahora, alertas) {
  const claves = CLAVE[ds.perfil] ?? CLAVE.industrial;
  const ultimos = ds.anual.slice(0, 3);
  let presentes = 0, total = 0;
  for (const p of ultimos) { const it = completar(p.items, ds.perfil, p.fin); for (const k of claves) { total++; if (tieneValor(it[k])) presentes++; } }
  const cobertura = total ? presentes / total : 0;
  const a0 = ds.anual[0], c0 = a0 ? completar(a0.items, ds.perfil, a0.fin) : {};
  const ausentes = claves.filter((k) => !tieneValor(c0[k]));
  const estados = {};
  for (const d of Object.values(a0?.items ?? {})) estados[d.estado] = (estados[d.estado] ?? 0) + 1;
  const hoy = aFecha(ahora);
  const obt = Object.values(ds.fuentes).map((f) => f.obtenido).filter(Boolean).sort();

  // B. fuente (sobre los indicadores clave del último ejercicio)
  const clases = {};
  for (const k of claves) (clases[clasificar(c0[k])] ??= []).push(k);
  const n = (c) => (clases[c] ?? []).length;
  const baseF = claves.length - n('no_aplica');
  const oficial = n('oficial_verificado') + n('calculado_sobre_oficial');
  const shareOficial = baseF ? oficial / baseF : 0;
  const nivelFuente = shareOficial >= 0.85 ? 'alta' : shareOficial >= 0.5 ? 'media' : 'baja';

  // C. consistencia
  const chequeos = [];
  if (a0) {
    const bal = verificarBalance(c0);
    chequeos.push({ id: 'balance', estado: { cuadra: 'ok', no_cuadra: 'fallo', no_concluyente: 'aviso', no_verificable: 'no_verificable' }[bal.estado], detalle: bal.estado === 'cuadra' ? `activos = pasivos + patrimonio total (dif. ${(bal.difPct * 100).toFixed(2)} %, vía ${bal.via})` : (bal.motivo ?? `dif. ${(bal.difPct * 100).toFixed(2)} % de los activos (vía ${bal.via})`) });
    const dd = c0.deudaFinanciera;
    if (dd?.estado === ESTADOS.INCONSISTENTE) chequeos.push({ id: 'deuda', estado: 'fallo', detalle: dd.motivo });
    else if (dd?.conciliacion) chequeos.push({ id: 'deuda', estado: dd.conciliacion.startsWith('conciliada') ? 'ok' : 'no_verificable', detalle: dd.conciliacion });
    if (c0.flujoLibre?.mezcla) chequeos.push({ id: 'flujoLibre-fuentes', estado: 'aviso', detalle: c0.flujoLibre.mezcla });
    const refs = compararReferencias(a0, ds.perfil).filter((r) => !r.coincide);
    for (const r of refs) chequeos.push({ id: `referencia-${r.concepto}`, estado: r.explicacion?.startsWith('causa no identificada') ? 'aviso' : 'informativo', detalle: `${r.concepto}: calculado ${r.calculado} frente a ${r.fuenteReferencia} ${r.referencia} (${r.difPct} %): ${r.explicacion}` });
  }
  if (a0) {
    // plausibilidad: un margen operativo superior al 100 % de los ingresos es imposible si los ingresos son el total de la actividad: delata una etiqueta de ingresos parcial
    const mp = calcularEmpresa(ds).anual[0]?.metricas ?? {};
    if (tieneValor(mp.margenOperativo) && mp.margenOperativo.v > 1) chequeos.push({ id: 'plausibilidad-margen-operativo', estado: 'fallo', detalle: `margen operativo de ${(mp.margenOperativo.v * 100).toFixed(0)} % de los ingresos: los ingresos informados no pueden ser el total de la actividad` });
    else if (tieneValor(mp.margenNeto) && mp.margenNeto.v > 1) chequeos.push({ id: 'plausibilidad-margen-neto', estado: 'aviso', detalle: `beneficio neto superior a los ingresos (${(mp.margenNeto.v * 100).toFixed(0)} %): revisar la definición de ingresos o partidas extraordinarias` });
  }
  if (ds.discrepancias?.length) chequeos.push({ id: 'fuentes', estado: 'aviso', detalle: `${ds.discrepancias.length} cifra(s) difieren más de un 2 % entre SEC y Yahoo` });
  const hayFallo = chequeos.some((c) => c.estado === 'fallo'), hayAviso = chequeos.some((c) => c.estado === 'aviso');
  const verificables = chequeos.filter((c) => !['no_verificable', 'informativo'].includes(c.estado)).length;
  const nivelConsistencia = hayFallo ? 'baja' : hayAviso || verificables === 0 ? 'media' : 'alta';

  // D. actualidad (ver evaluarActualidad: mide el periodo MÁS RECIENTE disponible según la frecuencia de publicación de la empresa)
  const act = evaluarActualidad(ds, hoy);
  const edadAnual = act.antiguedadAnualDias, edadTrim = act.antiguedadTrimestreDias;
  const nivelActualidad = act.nivel;
  const nivelCobertura = cobertura >= 0.85 ? 'alta' : cobertura >= 0.6 ? 'media' : 'baja';

  const dims = { cobertura: nivelCobertura, fuente: nivelFuente, consistencia: nivelConsistencia, actualidad: nivelActualidad };
  const global = peor(...Object.values(dims));
  const motivoNivel = Object.entries(dims).filter(([, v]) => v === global && global !== 'alta').map(([k]) => k);

  const lim = [];
  if (!ds.fuentes.sec) lim.push('Sin fuente oficial para esta empresa: todas las cifras proceden de un proveedor no oficial (Yahoo Finance) y NINGUNA está verificada.');
  if (ds.mercado === 'IBEX 35') lim.push('IBEX 35: la historia trimestral de Yahoo es irregular (muchas empresas publican semestralmente) y a veces solo hay 4-5 ejercicios. Las cifras oficiales (ESEF/CNMV) aún no están integradas.');
  if (ds.perfil === 'financiero') lim.push('Perfil financiero: EBITDA, deuda neta, circulante, FCF y ROIC son «no aplica»; los ratios bancarios (CET1, NPL, coste del riesgo…) solo aparecen si hay fuente oficial.');
  if (ds.perfil === 'inmobiliario') lim.push('Perfil inmobiliario: sin circulante ni rotaciones; no se calculan FFO ni valoraciones de activos.');
  if (ds.fuentes.sec && ds.fuentes.yahoo) lim.push('SEC y Yahoo definen distinto algunas cifras (deuda con/sin arrendamientos, CAPEX con/sin intangibles): el cálculo usa una sola definición y declara las mezclas de fuente.');
  if (ds.anual.length < 5) lim.push(`Solo hay ${ds.anual.length} de los 5 ejercicios anuales buscados.`);
  if (ds.trimestral.length < 8) lim.push(`Solo hay ${ds.trimestral.length} de los 8 trimestres buscados.`);
  for (const a of ds.avisos ?? []) lim.push(a.charAt(0).toUpperCase() + a.slice(1) + '.');
  const aptitud = evaluarAptitud({ tieneFuenteOficial: Boolean(ds.fuentes.sec), dims, global });
  return {
    nivel: NIVEL_GLOBAL[global], motivoNivel, aptitudDecisionesInversion: aptitud,
    nota: 'El nivel global es el peor de las cuatro dimensiones: tener muchos datos (cobertura) no equivale a tener datos fiables (fuente) ni coherentes (consistencia).',
    dimensiones: {
      cobertura: { nivel: nivelCobertura, valor: Number(cobertura.toFixed(3)), ausentes },
      fuente: { nivel: nivelFuente, porcentajeOficial: Number(shareOficial.toFixed(3)), clases, principal: ds.fuentes.sec ? 'oficial (SEC) con huecos de proveedor' : 'proveedor no oficial (Yahoo), sin verificar' },
      consistencia: { nivel: nivelConsistencia, chequeos },
      actualidad: act,
    },
    cobertura: Number(cobertura.toFixed(3)), clave: claves, ausentes, estadosUltimoEjercicio: estados,
    antiguedadDias: { ultimoAnual: edadAnual, ultimoTrimestre: edadTrim },
    discrepancias: ds.discrepancias ?? [], reexpresiones: (ds.reexpresiones ?? []).length,
    vigenteHasta: obt.length ? sumarDias(obt[0], VIGENCIA_DIAS) : null,
    limitaciones: lim,
  };
}

// ---------- construcción ----------
export function construirInforme(crudos, meta, { ahora = Date.now() } = {}) {
  const ds = fusionar(crudos, meta);
  const calc = calcularEmpresa(ds);
  const { alertas, noEvaluable } = detectarAnomalias(ds, calc, { ahora });
  const ev = evaluar(ds, calc, alertas);
  const cal = calidadDatos(ds, ahora, alertas);

  const aSlice = ds.anual.slice(0, MOSTRAR_ANUAL), qSlice = ds.trimestral.slice(0, MOSTRAR_TRIMESTRAL);
  // en banca, las cifras industriales siguen siendo datos originales de la fuente pero se marcan como NO comparables (no se usan en ningún cálculo)
  const NO_COMPARABLES = ['ebitda', 'flujoLibre', 'capex', 'flujoOperativo', 'deudaTotal', 'deudaCorriente', 'deudaLargoPlazo', 'arrendamientos', 'activosCorrientes', 'pasivosCorrientes', 'inventarios', 'clientes', 'efectivoEInversiones', 'inversionesCortoPlazo'];
  const itemsDe = (p) => (ds.perfil === 'financiero' ? Object.fromEntries(Object.entries(p.items).map(([k, d]) => [k, NO_COMPARABLES.includes(k) ? { ...d, noComparable: 'banca/seguros: cifra original de la fuente, no comparable con la de una empresa industrial ni usada en los cálculos' } : d])) : p.items);
  const filaDatos = (p) => ({ fin: p.fin, origen: p.origen, items: itemsDe(p), ...(p.alt ? { referenciasExternas: p.alt } : {}) });
  const derivados = (p) => Object.fromEntries(Object.entries(completar(p.items, ds.perfil, p.fin)).filter(([k, d]) => [ESTADOS.CALCULADO, ESTADOS.INCONSISTENTE].includes(d.estado) && (!p.items[k] || p.items[k].estado !== d.estado)));
  const calculos = {
    formulas: {},
    anual: calc.anual.slice(0, MOSTRAR_ANUAL).map((c, i) => ({ fin: c.fin, derivados: derivados(aSlice[i]), metricas: c.metricas, referenciasExternas: compararReferencias(aSlice[i], ds.perfil), balance: verificarBalance(completar(aSlice[i].items, ds.perfil, aSlice[i].fin)) })),
    trimestral: calc.trimestral.slice(0, MOSTRAR_TRIMESTRAL).map((c, i) => ({ fin: c.fin, derivados: derivados(qSlice[i]), metricas: c.metricas })),
    ttm: calc.ttm, tendencias: calc.tendencias,
  };
  const usadas = new Set();
  JSON.stringify([calculos, aSlice, qSlice], (k, v) => { if (k === 'formula' && typeof v === 'string') usadas.add(v); return v; });
  for (const id of [...usadas].sort()) calculos.formulas[id] = FORMULAS[id] ?? { expr: 'fórmula no documentada', unidad: '?' };

  const informe = {
    esquema: ESQUEMA,
    empresa: { simbolo: ds.simbolo, nombre: ds.nombre, mercado: ds.mercado, sector: ds.sector, perfil: ds.perfil, moneda: ds.moneda },
    actualizadoEn: new Date(ahora).toISOString(),
    ejercicio: { ultimoAnual: ds.anual[0]?.fin ?? null, ultimoTrimestre: ds.trimestral[0]?.fin ?? null, etiqueta: ds.anual[0] ? `FY${ds.anual[0].fin.slice(0, 4)}` : null },
    fuentes: ds.fuentes,
    datos: { anual: aSlice.map(filaDatos), trimestral: qSlice.map(filaDatos) },
    calculos,
    evaluacion: { origen: 'reglas', fortalezas: ev.fortalezas, debilidades: ev.debilidades, anomalias: alertas, noEvaluable, resumen: resumen(ds, calc, ev, alertas, cal) },
    calidadDatos: cal,
    interpretacion: null,
  };
  informe.hashCalculos = crypto.createHash('sha1').update(JSON.stringify(sinFechas({ datos: informe.datos, calculos: informe.calculos, evaluacion: informe.evaluacion }))).digest('hex').slice(0, 16);
  return informe;
}

// ---------- validación del contrato ----------
const ESTADOS_VALIDOS = new Set(Object.values(ESTADOS));
export function validarInforme(inf) {
  const e = [];
  if (!inf || typeof inf !== 'object') return { ok: false, errores: ['no es un objeto'] };
  if (inf.esquema !== ESQUEMA) e.push(`esquema ${inf.esquema} (se esperaba ${ESQUEMA})`);
  for (const k of ['empresa', 'actualizadoEn', 'ejercicio', 'fuentes', 'datos', 'calculos', 'evaluacion', 'calidadDatos', 'hashCalculos']) if (inf[k] === undefined) e.push(`falta «${k}»`);
  if (e.length) return { ok: false, errores: e };
  let datos = 0;
  const visitar = (nodo, ruta, bloque) => {
    if (Array.isArray(nodo)) return nodo.forEach((x, i) => visitar(x, `${ruta}[${i}]`, bloque));
    if (!nodo || typeof nodo !== 'object') return;
    if ('estado' in nodo && 'v' in nodo) {
      datos++;
      if (!ESTADOS_VALIDOS.has(nodo.estado)) e.push(`${ruta}: estado «${nodo.estado}» no válido`);
      if (nodo.estado === ESTADOS.VERIFICADO && nodo.fuente !== 'sec') e.push(`${ruta}: solo un dato de una fuente oficial (SEC) puede ser «verificado»; fuente «${nodo.fuente}» no lo es`);
      const conValor = [ESTADOS.VERIFICADO, ESTADOS.PROVEEDOR, ESTADOS.CALCULADO, ESTADOS.ESTIMADO].includes(nodo.estado);
      if (conValor && !(typeof nodo.v === 'number' && Number.isFinite(nodo.v))) e.push(`${ruta}: valor no numérico en estado ${nodo.estado}`);
      if (!conValor && nodo.v !== null) e.push(`${ruta}: ${nodo.estado} debe tener v = null`);
      // en «datos» solo caben cifras originales; excepciones: el trimestre obtenido por diferencia de acumulados publicados y la suma de hechos
      // dimensionales publicados en un filing de la SEC (con sus componentes y accession, y la suma debe coincidir con ellos)
      const sumaDimensional = nodo.estado === ESTADOS.CALCULADO && nodo.formula === FORMULA_SUMA_DIMENSIONAL && nodo.fuente === 'sec' && nodo.accn && Array.isArray(nodo.componentes) && nodo.componentes.length > 0
        && Math.abs(nodo.componentes.reduce((a, c) => a + c.v, 0) - nodo.v) < 1;
      if (bloque === 'datos' && ![ESTADOS.VERIFICADO, ESTADOS.PROVEEDOR].includes(nodo.estado) && !(nodo.estado === ESTADOS.CALCULADO && nodo.formula === 'trimestre-por-diferencia') && !sumaDimensional) e.push(`${ruta}: en «datos» solo caben cifras originales`);
      if ((bloque === 'datos') && !(nodo.fuente && nodo.tag && nodo.obtenido)) e.push(`${ruta}: falta fuente, etiqueta o fecha de obtención`);
      if ([ESTADOS.CALCULADO, ESTADOS.ESTIMADO].includes(nodo.estado) && !(nodo.formula && nodo.confianza)) e.push(`${ruta}: calculado sin fórmula o confianza`);
      if (nodo.estado === ESTADOS.ESTIMADO && !nodo.supuesto) e.push(`${ruta}: estimado sin supuesto explícito`);
      if (nodo.formula && !inf.calculos.formulas[nodo.formula]) e.push(`${ruta}: fórmula «${nodo.formula}» sin documentar`);
      return;
    }
    for (const [k, x] of Object.entries(nodo)) visitar(x, `${ruta}.${k}`, bloque);
  };
  visitar(inf.datos, 'datos', 'datos');
  visitar(inf.calculos.anual, 'calculos.anual', 'calculos');
  visitar(inf.calculos.trimestral, 'calculos.trimestral', 'calculos');
  visitar(inf.calculos.ttm, 'calculos.ttm', 'calculos');
  // blindaje de la aptitud para decisiones de inversión (fail-closed): coherente con la fuente y con las dimensiones
  const apt = inf.calidadDatos?.aptitudDecisionesInversion, dm = inf.calidadDatos?.dimensiones;
  if (!apt || typeof apt.apta !== 'boolean') e.push('calidadDatos.aptitudDecisionesInversion ausente o sin booleano «apta»');
  else {
    const hayOficial = Boolean(inf.fuentes?.sec);
    if (!hayOficial && apt.apta) e.push('aptitud: un informe sin fuente oficial nunca puede ser apto para decisiones de inversión');
    if (apt.apta && (dm?.fuente?.nivel !== 'alta' || inf.calidadDatos.nivel === 'bajo' || ['consistencia', 'actualidad', 'cobertura'].some((k) => dm?.[k]?.nivel === 'baja'))) e.push('aptitud: «apta» incompatible con las dimensiones de calidad');
    if (apt.informacionContableVerificada !== apt.apta) e.push('aptitud: informacionContableVerificada debe coincidir con apta');
    if (!apt.apta && !(Array.isArray(apt.motivos) && apt.motivos.length && apt.aviso)) e.push('aptitud: un informe no apto debe exponer motivos y aviso');
    if (dm) {
      const re = evaluarAptitud({ tieneFuenteOficial: hayOficial, dims: Object.fromEntries(Object.entries(dm).map(([k, v]) => [k, v.nivel])), global: { alto: 'alta', medio: 'media', bajo: 'baja' }[inf.calidadDatos.nivel] });
      if (re.apta !== apt.apta) e.push('aptitud: no coincide con la recalculada a partir de las dimensiones');
    }
  }
  if (JSON.stringify(inf).includes('NaN') || JSON.stringify(inf).includes('Infinity')) e.push('contiene NaN o Infinity');
  if (inf.interpretacion && inf.interpretacion.origen === 'ia' && JSON.stringify(inf.interpretacion.texto ?? {}).match(/\d/)) e.push('interpretacion de IA con dígitos sin marcador');
  return { ok: e.length === 0, errores: e.slice(0, 30), datosRevisados: datos };
}

// Vista compacta pensada para el agente bursátil (la que se usará al integrar)
export function resumenCompacto(inf) {
  const m0 = inf.calculos.anual[0]?.metricas ?? {}, v = (k) => (tieneValor(m0[k]) ? m0[k].v : null);
  const apt = inf.calidadDatos.aptitudDecisionesInversion ?? { apta: false, estado: 'no_apta', informacionContableVerificada: false, motivos: ['informe sin indicador de aptitud'], aviso: 'NO USAR PARA DECISIONES DE INVERSIÓN: informe sin indicador de aptitud.' };
  const ratios = { margenOperativo: v('margenOperativo'), margenNeto: v('margenNeto'), roe: v('roe'), roic: v('roic'), ndEbitda: v('ndEbitda'), conversionFcf: v('conversionFcf'), crecimientoIngresos: v('crecimientoIngresos') };
  return {
    simbolo: inf.empresa.simbolo, ejercicio: inf.ejercicio.etiqueta, actualizadoEn: inf.actualizadoEn, vigenteHasta: inf.calidadDatos.vigenteHasta,
    nivelDatos: inf.calidadDatos.nivel, cobertura: inf.calidadDatos.cobertura,
    dimensiones: Object.fromEntries(Object.entries(inf.calidadDatos.dimensiones ?? {}).map(([k, x]) => [k, x.nivel])),
    // Fail-closed: si no es apto, «ratios» es null. Quien solo lea «ratios» nunca recibe cifras no verificadas como si lo estuvieran;
    // las cifras quedan aparte, con nombre explícito, solo como referencia informativa.
    aptoDecisionesInversion: apt.apta, informacionContableVerificada: apt.informacionContableVerificada, motivosNoApto: apt.apta ? [] : apt.motivos, aviso: apt.aviso,
    ratios: apt.apta ? ratios : null,
    ratiosSoloReferenciaNoVerificados: apt.apta ? null : ratios,
    fortalezas: inf.evaluacion.fortalezas.map((x) => x.id), debilidades: inf.evaluacion.debilidades.map((x) => x.id),
    anomalias: inf.evaluacion.anomalias.map((a) => ({ id: a.id, severidad: a.severidad })), resumen: inf.evaluacion.resumen,
  };
}
