// Ensamblado del informe contable (JSON versionado) y su validación.
// Bloques, con origen siempre separado:
//   datos           cifras ORIGINALES de las fuentes (verificado / proveedor), cada una con fuente, etiqueta, fecha de presentación y de obtención
//   calculos        resultados del CÓDIGO (ratios, tendencias, derivados), cada uno con fórmula y confianza
//   evaluacion      conclusiones por REGLAS sobre los cálculos (fortalezas, debilidades, anomalías, resumen); determinista
//   interpretacion  texto de un narrador (reglas o IA) SIN cifras propias; se añade aparte y nunca altera los bloques anteriores
import crypto from 'node:crypto';
import { fusionar } from './fusion.js';
import { calcularEmpresa, completar, FORMULAS } from './calculos.js';
import { detectarAnomalias } from './anomalias.js';
import { ESTADOS, tieneValor, confianzaDe, diasEntre, aFecha, sumarDias } from './modelo.js';
import { pct, pp, veces, numero, importe } from './formato.js';

export const ESQUEMA = 1;
export const MOSTRAR_ANUAL = 5, MOSTRAR_TRIMESTRAL = 8;
const VIGENCIA_DIAS = 14;

// Conceptos que deberían existir para considerar «completo» un ejercicio, según perfil
const CLAVE = {
  industrial: ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'capex', 'activos', 'activosCorrientes', 'pasivosCorrientes', 'patrimonio', 'efectivo', 'deudaTotal', 'amortizaciones'],
  financiero: ['ingresos', 'beneficioNeto', 'activos', 'patrimonio', 'bpa'],
};
CLAVE.servicios_publicos = CLAVE.industrial; CLAVE.inmobiliario = ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'activos', 'patrimonio', 'efectivo', 'deudaTotal'];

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
  partes.push(`Calidad de los datos: ${cal.nivel} (cobertura ${pct(cal.cobertura, 0)}, fuente principal ${ds.fuentes.sec ? 'oficial (SEC)' : 'proveedor (Yahoo), sin contraste oficial'}).`);
  return partes.join(' ');
}

// ---------- calidad de los datos ----------
function calidadDatos(ds, ahora, alertas) {
  const claves = CLAVE[ds.perfil] ?? CLAVE.industrial;
  const ultimos = ds.anual.slice(0, 3);
  let presentes = 0, total = 0;
  for (const p of ultimos) for (const k of claves) { total++; const it = completar(p.items); if (tieneValor(it[k])) presentes++; }
  const cobertura = total ? presentes / total : 0;
  const a0 = ds.anual[0] ? completar(ds.anual[0].items) : {};
  const ausentes = claves.filter((k) => !tieneValor(a0[k]));
  const estados = {};
  for (const d of Object.values(ds.anual[0]?.items ?? {})) estados[d.estado] = (estados[d.estado] ?? 0) + 1;
  const hoy = aFecha(ahora);
  const obt = Object.values(ds.fuentes).map((f) => f.obtenido).filter(Boolean).sort();
  const lim = [];
  if (!ds.fuentes.sec) lim.push('Sin fuente oficial para esta empresa: todas las cifras proceden de un proveedor no oficial (Yahoo Finance) y no se han contrastado.');
  if (ds.mercado === 'IBEX 35') lim.push('IBEX 35: la historia trimestral de Yahoo es irregular (muchas empresas publican semestralmente) y a veces solo hay 4-5 ejercicios.');
  if (ds.perfil === 'financiero') lim.push('Perfil financiero: EBITDA, deuda neta, circulante, FCF y ROIC no se calculan por no ser comparables en banca y seguros.');
  if (ds.perfil === 'inmobiliario') lim.push('Perfil inmobiliario: sin circulante ni rotaciones; no se calculan FFO ni valoraciones de activos.');
  if (ds.fuentes.sec && ds.fuentes.yahoo) lim.push('Importes en la moneda de la fuente; la deuda de Yahoo incluye arrendamientos y la suma de la SEC no: no se mezclan en un mismo periodo.');
  if (ds.anual.length < 5) lim.push(`Solo hay ${ds.anual.length} de los 5 ejercicios anuales buscados.`);
  if (ds.trimestral.length < 8) lim.push(`Solo hay ${ds.trimestral.length} de los 8 trimestres buscados.`);
  for (const a of ds.avisos ?? []) lim.push(a.charAt(0).toUpperCase() + a.slice(1) + '.');
  const nivel = ds.fuentes.sec && cobertura >= 0.85 && !(ds.discrepancias?.length) ? 'alto' : cobertura >= 0.6 ? 'medio' : 'bajo';
  return {
    nivel, cobertura: Number(cobertura.toFixed(3)), clave: claves, ausentes, estadosUltimoEjercicio: estados,
    antiguedadDias: { ultimoAnual: ds.anual[0] ? diasEntre(ds.anual[0].fin, hoy) : null, ultimoTrimestre: ds.trimestral[0] ? diasEntre(ds.trimestral[0].fin, hoy) : null },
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
  const derivados = (p) => Object.fromEntries(Object.entries(completar(p.items)).filter(([k, d]) => d.estado === ESTADOS.CALCULADO && (!p.items[k] || p.items[k].estado !== ESTADOS.CALCULADO)));
  const calculos = {
    formulas: {},
    anual: calc.anual.slice(0, MOSTRAR_ANUAL).map((c, i) => ({ fin: c.fin, derivados: derivados(aSlice[i]), metricas: c.metricas })),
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
    datos: { anual: aSlice.map((p) => ({ fin: p.fin, origen: p.origen, items: p.items })), trimestral: qSlice.map((p) => ({ fin: p.fin, origen: p.origen, items: p.items })) },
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
      const conValor = [ESTADOS.VERIFICADO, ESTADOS.PROVEEDOR, ESTADOS.CALCULADO, ESTADOS.ESTIMADO].includes(nodo.estado);
      if (conValor && !(typeof nodo.v === 'number' && Number.isFinite(nodo.v))) e.push(`${ruta}: valor no numérico en estado ${nodo.estado}`);
      if (!conValor && nodo.v !== null) e.push(`${ruta}: ${nodo.estado} debe tener v = null`);
      // en «datos» solo caben cifras originales; la única excepción es el trimestre obtenido por diferencia de acumulados publicados
      if (bloque === 'datos' && ![ESTADOS.VERIFICADO, ESTADOS.PROVEEDOR].includes(nodo.estado) && !(nodo.estado === ESTADOS.CALCULADO && nodo.formula === 'trimestre-por-diferencia')) e.push(`${ruta}: en «datos» solo caben cifras originales`);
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
  if (JSON.stringify(inf).includes('NaN') || JSON.stringify(inf).includes('Infinity')) e.push('contiene NaN o Infinity');
  if (inf.interpretacion && inf.interpretacion.origen === 'ia' && JSON.stringify(inf.interpretacion.texto ?? {}).match(/\d/)) e.push('interpretacion de IA con dígitos sin marcador');
  return { ok: e.length === 0, errores: e.slice(0, 30), datosRevisados: datos };
}

// Vista compacta pensada para el agente bursátil (la que se usará al integrar)
export function resumenCompacto(inf) {
  const m0 = inf.calculos.anual[0]?.metricas ?? {}, v = (k) => (tieneValor(m0[k]) ? m0[k].v : null);
  return {
    simbolo: inf.empresa.simbolo, ejercicio: inf.ejercicio.etiqueta, actualizadoEn: inf.actualizadoEn, vigenteHasta: inf.calidadDatos.vigenteHasta,
    nivelDatos: inf.calidadDatos.nivel, cobertura: inf.calidadDatos.cobertura,
    ratios: { margenOperativo: v('margenOperativo'), margenNeto: v('margenNeto'), roe: v('roe'), roic: v('roic'), ndEbitda: v('ndEbitda'), conversionFcf: v('conversionFcf'), crecimientoIngresos: v('crecimientoIngresos') },
    fortalezas: inf.evaluacion.fortalezas.map((x) => x.id), debilidades: inf.evaluacion.debilidades.map((x) => x.id),
    anomalias: inf.evaluacion.anomalias.map((a) => ({ id: a.id, severidad: a.severidad })), resumen: inf.evaluacion.resumen,
  };
}
