// Capa SHADOW: análisis enriquecido con información contable, SOLO PARA COMPARAR. Función pura y determinista (sin red, sin escritura, sin IA).
//
// Reglas que este módulo cumple por construcción:
//  · NO modifica el análisis original: lo copia (con huella) y lo deja intacto; el veredicto y la puntuación enriquecidos NO existen.
//  · NO emite recomendaciones de inversión: describe, compara y señala. `influyeEnDecisiones` es siempre false.
//  · Fail-closed: si el informe contable no es apto (fuente oficial verificada + calidad suficiente) o está caducado, NO se usan cifras en la comparación;
//    las cifras quedan aparte como «referencia no verificada» y la confianza «se mantiene».
//  · Las cifras de los textos las formatea el código a partir de los cálculos del agente contable; aquí no se calcula ninguna métrica nueva.
//  · La confianza no sube por tener más datos: depende de la calidad (nivel «alto») y de que las comprobaciones confirmen o contradigan el original.
import crypto from 'node:crypto';
import { tieneValor, diasEntre, aFecha } from '../src/modelo.js';
import { pct, veces, numero, importe, dias as fdias } from '../src/formato.js';

export const ESQUEMA = 'shadow-1';
export const AVISO_MODO = 'COMPARACIÓN DE REFERENCIA (shadow): contrasta la información contable con el análisis original del agente bursátil (antes de aplicar la contabilidad). Este documento solo compara y NO interviene en las decisiones. La influencia contable efectiva, acotada y trazable, está en el análisis integrado del agente bursátil.';

// ---------- utilidades ----------
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((c) => [c, v[c]])) : v));
export const huella = (x) => crypto.createHash('sha256').update(canon(x)).digest('hex').slice(0, 16);
const val = (d) => (tieneValor(d) ? d.v : null);

// Métricas que el agente contable puede aportar (id → nombre, formato, tipo de valor). El análisis original NO incorpora las marcadas «nuevo».
const METRICAS = [
  ['crecimientoIngresos', 'Crecimiento de ingresos', pct, false], ['margenBruto', 'Margen bruto', pct, false], ['margenOperativo', 'Margen operativo', pct, false],
  ['margenEbitda', 'Margen EBITDA', pct, true], ['margenNeto', 'Margen neto', pct, false], ['crecimientoBeneficioNeto', 'Crecimiento del beneficio neto', pct, false],
  ['crecimientoBpa', 'Crecimiento del BPA', pct, false], ['conversionCaja', 'Flujo operativo / beneficio neto', (v) => veces(v, 2), true], ['conversionFcf', 'Flujo de caja libre / beneficio neto', (v) => veces(v, 2), true],
  ['deudaNeta', 'Deuda neta (sin arrendamientos)', 'importe', true], ['deudaNetaConArrendamientos', 'Deuda neta con arrendamientos', 'importe', true],
  ['ndEbitda', 'Deuda neta / EBITDA', veces, true], ['coberturaIntereses', 'Cobertura de intereses', veces, true], ['ratioCorriente', 'Ratio corriente', numero, false],
  ['roe', 'ROE', pct, false], ['roa', 'ROA', pct, true], ['roic', 'ROIC', pct, true], ['devengos', 'Devengos (calidad del beneficio)', pct, true],
  ['dso', 'Días de cobro (DSO)', fdias, true], ['dio', 'Días de inventario (DIO)', fdias, true], ['variacionAcciones', 'Variación del número de acciones (dilución)', pct, true],
];
const fmtValor = (f, v, moneda) => (f === 'importe' ? importe(v, moneda) : f(v));

// Equivalencias entre las señales del original (texto de sus razones) y las reglas del agente contable
const RECLAMOS = [
  { re: /^Deuda\/recursos propios/i, nombre: 'endeudamiento', confirma: { pos: ['caja-neta', 'apalancamiento-bajo', 'cobertura-alta'], neg: ['apalancamiento-alto', 'cobertura-intereses-baja'] }, contradice: { pos: ['apalancamiento-alto', 'cobertura-intereses-baja', 'patrimonio-negativo'], neg: ['caja-neta', 'apalancamiento-bajo'] } },
  { re: /^Liquidez ajustada/i, nombre: 'liquidez', confirma: { neg: ['liquidez-ajustada'] }, contradice: { neg: ['liquidez-holgada'] } },
  { re: /^Ingresos creciendo/i, nombre: 'crecimiento de ingresos', soloContexto: true, confirma: { pos: ['crecimiento-ingresos'], neg: ['ingresos-caen'] }, contradice: { pos: ['ingresos-caen'], neg: ['crecimiento-ingresos'] } },
  { re: /^La empresa no tiene beneficios/i, nombre: 'rentabilidad', confirma: { neg: ['beneficio-negativo', 'perdidas-recurrentes'] }, contradice: { neg: [] } },
];
// Señales contables que NO aportan un riesgo nuevo, sino incertidumbre sobre los propios datos
const ANOMALIAS_DE_DATOS = new Set(['datos-desactualizados', 'fuentes-discrepan', 'historico-corto', 'balance-descuadrado', 'balance-no-concluyente', 'deuda-inconsistente', 'signos-incoherentes', 'reexpresion-cifras']);
// Comparaciones numéricas con las métricas del proveedor del agente bursátil: [id, métrica original (en %), métrica contable, nombre, tolerancia «coincide» (pp), tolerancia «matiza» (pp), base temporal].
// El proveedor publica cifras de los ÚLTIMOS 12 MESES (y crecimientos del último trimestre/TTM); el agente contable calcula sobre el último EJERCICIO CERRADO.
// Solo se comparan como «coincide / matiza / discrepa» las que tienen la misma base (márgenes TTM contra márgenes TTM). El resto son «no comparables»: se muestran
// como contexto, nunca como discrepancia ni como posible error (una comparación de periodos distintos daría falsos errores, como mostró la primera ejecución con datos reales).
const NUMERICAS = [
  ['margenNeto', 'netMargin', 'margenNeto', 'Margen neto', 2, 5, 'ttm'], ['margenOperativo', 'opMargin', 'margenOperativo', 'Margen operativo', null, null, 'ambigua'],
  ['roe', 'roe', 'roe', 'ROE', null, null, 'anual'], ['crecimientoIngresos', 'revGrowth', 'crecimientoIngresos', 'Crecimiento de ingresos', null, null, 'anual'], ['crecimientoBpa', 'epsGrowth', 'crecimientoBpa', 'Crecimiento del BPA', null, null, 'anual'],
];

// Aptitud de un informe para usarse en el análisis (compartida con la integración): apta según el agente contable Y vigente. Un informe no apto o caducado no aporta cifras.
export function aptitud(informe, ahora) {
  const cal = informe?.calidadDatos ?? {}, apt = cal.aptitudDecisionesInversion ?? { apta: false, motivos: ['informe sin indicador de aptitud'], aviso: 'NO USAR PARA DECISIONES DE INVERSIÓN' };
  const hasta = cal.vigenteHasta;
  const vigente = Boolean(hasta) && diasEntre(aFecha(ahora), hasta) >= 0;
  const apto = Boolean(apt.apta) && vigente;
  const motivosNoApto = apto ? [] : [...(apt.apta ? [] : apt.motivos ?? []), ...(vigente ? [] : [`informe caducado (vigente hasta ${hasta ?? 'desconocido'})`])];
  return { apt, apto, vigente, hasta, motivosNoApto };
}

// ---------- sección contable ----------
function seccionContable(informe, ahora) {
  if (!informe) return { disponible: false, motivo: 'sin informe del agente contable para este valor', apto: false, vigente: false, motivosNoApto: ['sin informe contable'] };
  const cal = informe.calidadDatos ?? {};
  const { apt, apto, vigente, hasta, motivosNoApto } = aptitud(informe, ahora);
  const a0 = informe.calculos?.anual?.[0], m0 = a0?.metricas ?? {}, der = a0?.derivados ?? {}, moneda = informe.empresa?.moneda ?? 'USD';
  const ttm = informe.calculos?.ttm;
  const lista = [], ausentes = [];
  for (const [id, nombre, f, nuevo] of METRICAS) {
    const d = m0[id] ?? der[id];
    if (tieneValor(d)) lista.push({ id, nombre, valor: d.v, texto: fmtValor(f, d.v, moneda), estado: d.estado, confianza: d.confianza ?? null, periodo: d.periodo ?? a0?.fin ?? null, formula: d.formula ?? id, aportaAlOriginal: nuevo });
    else ausentes.push({ id, nombre, estado: d?.estado ?? 'ausente', motivo: d?.motivo ?? 'sin dato suficiente' });
  }
  const base = {
    disponible: true, vigente, apto, estadoAptitud: apt.estado ?? (apt.apta ? 'apta' : 'no_apta'), informacionContableVerificada: Boolean(apt.informacionContableVerificada),
    fuenteOficial: Boolean(apt.fuenteOficial), motivosNoApto, aviso: apt.aviso ?? null,
    ejercicio: informe.ejercicio?.etiqueta ?? null, actualizadoEn: informe.actualizadoEn ?? null, vigenteHasta: hasta ?? null, moneda, hashCalculos: informe.hashCalculos ?? null,
    calidad: { nivel: cal.nivel ?? null, motivo: cal.motivoNivel ?? null, cobertura: cal.cobertura ?? null, dimensiones: Object.fromEntries(Object.entries(cal.dimensiones ?? {}).map(([k, x]) => [k, x.nivel])), antiguedadDias: cal.antiguedadDias ?? null },
    fuentes: { sec: Boolean(informe.fuentes?.sec), yahoo: Boolean(informe.fuentes?.yahoo) },
    limitaciones: cal.limitaciones ?? [], discrepanciasFuentes: (cal.discrepancias ?? []).slice(0, 10), noEvaluable: (informe.evaluacion?.noEvaluable ?? []).map((x) => x.texto),
  };
  if (!apto) {
    // fail-closed: ninguna cifra se presenta como información contable; solo «referencia no verificada», separada y etiquetada
    return { ...base, metricas: [], ausentes: [], tendencias: [], fortalezas: [], debilidades: [], riesgos: [],
      referenciaNoVerificada: { etiqueta: 'NO VERIFICADO: solo referencia informativa; no se usa en la comparación ni debe leerse como información contable fiable', metricas: lista.map(({ id, nombre, texto, estado, periodo }) => ({ id, nombre, texto, estado, periodo })) } };
  }
  const tend = Object.entries(informe.calculos?.tendencias ?? {}).filter(([, t]) => t?.disponible).map(([id, t]) => ({ id, desde: t.desde, hasta: t.hasta, anterior: t.anterior, ultimo: t.ultimo, direccion: t.direccion, confianza: t.confianza }));
  const ev = informe.evaluacion ?? {};
  const ttmMetricas = ttm?.disponible ? ['margenOperativo', 'margenNeto', 'margenEbitda'].filter((id) => tieneValor(ttm.metricas?.[id])).map((id) => ({ id, valor: ttm.metricas[id].v, texto: pct(ttm.metricas[id].v), estado: ttm.metricas[id].estado, confianza: ttm.metricas[id].confianza ?? null, periodo: `${ttm.desde}..${ttm.hasta}` })) : [];
  return { ...base, metricas: lista, ausentes, ttm: ttm?.disponible ? { desde: ttm.desde, hasta: ttm.hasta } : null, ttmMetricas, tendencias: tend, referenciaNoVerificada: null,
    fortalezas: (ev.fortalezas ?? []).map((x) => ({ id: x.id, texto: x.texto, confianza: x.confianza })),
    debilidades: (ev.debilidades ?? []).map((x) => ({ id: x.id, texto: x.texto, confianza: x.confianza })),
    riesgos: (ev.anomalias ?? []).map((x) => ({ id: x.id, titulo: x.titulo, severidad: x.severidad, categoria: x.categoria, detalle: x.detalle, confianza: x.confianza })),
    resumen: ev.resumen ?? null };
}

// ---------- comparación ----------
const clasifica = (dif, tolOk, tolMatiza) => (dif <= tolOk ? 'coincide' : dif <= tolMatiza ? 'matiza' : 'discrepa');

function comparar(original, proveedor, c, informe) {
  const out = { aporte: [], confirmadas: [], cambiadas: [], riesgosAdicionales: [], posiblesErroresOriginal: [], incertidumbres: [], comprobaciones: [], impactoPotencial: null, confianza: null };
  const incert = (t) => { if (!out.incertidumbres.includes(t)) out.incertidumbres.push(t); };
  for (const l of c.limitaciones ?? []) incert(l);
  for (const t of c.noEvaluable ?? []) incert(t);
  for (const d of c.discrepanciasFuentes ?? []) incert(`Discrepancia entre fuentes en ${d.concepto ?? d.id ?? 'un dato'}${d.difPct != null ? ` (${numero(d.difPct, 1)} %)` : ''}.`);

  // sin información contable utilizable: no se compara con cifras
  if (!c.disponible || !c.apto) {
    const motivos = c.disponible ? c.motivosNoApto : ['sin informe contable'];
    out.impactoPotencial = 'sin_evidencia_verificada';
    out.confianza = { sentido: 'se_mantiene', motivos: [`No hay información contable verificada utilizable (${motivos.join('; ') || 'no apta'}): no cambia la confianza en la tesis original.`] };
    incert('La tesis original se apoya en datos del proveedor; el agente contable no ha podido verificarlos con fuente oficial.');
    return out;
  }

  // 1) información que el original no incorporaba
  for (const m of c.metricas.filter((x) => x.aportaAlOriginal)) out.aporte.push({ id: m.id, texto: `${m.nombre}: ${m.texto} (${m.estado}${m.confianza ? `, confianza ${m.confianza}` : ''}, ${m.periodo})`, estado: m.estado });
  for (const a of c.ausentes.filter((x) => x.estado !== 'no_aplica' && ['ndEbitda', 'roic', 'conversionFcf', 'coberturaIntereses'].includes(x.id))) incert(`${a.nombre}: no disponible (${a.motivo}).`);

  // 2) comparación numérica con las métricas del proveedor del agente bursátil
  const cm = Object.fromEntries(c.metricas.map((m) => [m.id, m])), ct = Object.fromEntries((c.ttmMetricas ?? []).map((m) => [m.id, m]));
  const noComp = [];
  for (const [id, mp, mc, nombre, tolOk, tolMat, base] of NUMERICAS) {
    const o = proveedor?.[mp], k = base === 'ttm' ? ct[mc] : (base === 'ambigua' ? (ct[mc] ?? cm[mc]) : cm[mc]);
    if (!Number.isFinite(o)) continue;
    if (base !== 'ttm') {
      if (!k) continue;
      const dif = Math.abs(o - k.valor * 100);
      out.comprobaciones.push({ id, concepto: nombre, original: { valor: +o.toFixed(2), unidad: '%', fuente: 'proveedor del agente bursátil (últimos 12 meses / trimestre más reciente)' }, contable: { valor: +(k.valor * 100).toFixed(2), unidad: '%', periodo: k.periodo, estado: k.estado, confianza: k.confianza }, diferenciaPp: +dif.toFixed(2), resultado: 'no_comparable', motivo: base === 'ambigua' ? 'base temporal del proveedor ambigua (Yahoo publica el último trimestre; Finnhub, los últimos 12 meses)' : 'periodos distintos: el proveedor usa los últimos 12 meses y la contabilidad el último ejercicio cerrado' });
      noComp.push(base === 'ambigua' ? `${nombre} ${numero(o, 1)} % (proveedor, trimestre o 12 meses según fuente) frente a ${k.texto} (${k.periodo})` : `${nombre} ${numero(o, 1)} % (proveedor, TTM) frente a ${k.texto} (ejercicio cerrado ${k.periodo})`);
      continue;
    }
    if (!k) { out.comprobaciones.push({ id, concepto: nombre, original: { valor: +o.toFixed(2), unidad: '%' }, resultado: 'no_comparable', motivo: 'sin margen TTM contable con la misma base' }); continue; }
    const dif = Math.abs(o - k.valor * 100);
    const resultado = clasifica(dif, tolOk, tolMat);
    out.comprobaciones.push({ id, concepto: nombre, original: { valor: +o.toFixed(2), unidad: '%', fuente: 'proveedor del agente bursátil (últimos 12 meses)' }, contable: { valor: +(k.valor * 100).toFixed(2), unidad: '%', periodo: k.periodo, estado: k.estado, confianza: k.confianza }, diferenciaPp: +dif.toFixed(2), tolerancias: { coincide: tolOk, matiza: tolMat }, resultado });
    const t = `${nombre} (últimos 12 meses): original ${numero(o, 1)} % frente a ${k.texto} en la contabilidad (${k.periodo})`;
    if (resultado === 'coincide') out.confirmadas.push({ id, texto: `${t}: coincide dentro de ${tolOk} pp.` });
    else if (resultado === 'matiza') out.cambiadas.push({ id, tipo: 'matiza', texto: `${t}: diferencia de ${numero(dif, 1)} pp.` });
    else {
      out.cambiadas.push({ id, tipo: 'discrepa', texto: `${t}: diferencia de ${numero(dif, 1)} pp.` });
      if (k.confianza === 'alta' && k.estado !== 'estimado') out.posiblesErroresOriginal.push({ id, texto: `${nombre}: el valor del proveedor usado por el análisis original difiere materialmente (${numero(dif, 1)} pp) de la cifra contable de confianza alta con la misma base temporal. Puede ser un error del proveedor o una diferencia de definición; no se corrige automáticamente: requiere revisión.`, original: o, contable: +(k.valor * 100).toFixed(2) });
    }
  }
  if (noComp.length) incert(`No comparables (periodos distintos, no son discrepancias): ${noComp.join('; ')}.`);

  // 3) razones cualitativas del original frente a las reglas contables
  const idsF = new Set(c.fortalezas.map((x) => x.id)), idsD = new Set(c.debilidades.map((x) => x.id)), idsA = new Set(c.riesgos.map((x) => x.id));
  const tiene = (ids) => (ids ?? []).filter((i) => idsF.has(i) || idsD.has(i) || idsA.has(i));
  const razones = original?.reasons ?? [];
  const reflejados = new Set();
  for (const r of razones) {
    for (const rc of RECLAMOS) {
      if (!rc.re.test(r.text)) continue;
      const conf = tiene(rc.confirma?.[r.type]), con = tiene(rc.contradice?.[r.type]);
      for (const i of [...conf, ...con]) reflejados.add(i);
      if (con.length && rc.soloContexto) incert(`La lectura del original sobre ${rc.nombre} («${r.text}») difiere de la contabilidad (${con.join(', ')}), pero el proveedor usa un periodo reciente distinto del ejercicio cerrado: no se trata como contradicción.`);
      else if (con.length) out.cambiadas.push({ id: `razon-${rc.nombre}`, tipo: 'contradice', texto: `El original señala ${rc.nombre} («${r.text}») pero las reglas contables detectan lo contrario (${con.join(', ')}).` });
      else if (conf.length) out.confirmadas.push({ id: `razon-${rc.nombre}`, texto: `La lectura del original sobre ${rc.nombre} («${r.text}») se confirma con la contabilidad (${conf.join(', ')}).` });
    }
  }

  // 4) riesgos y señales contables que el original no recogía
  const altaMedia = (a) => a.severidad === 'alta' || a.severidad === 'media';
  for (const a of c.riesgos) {
    if (ANOMALIAS_DE_DATOS.has(a.id)) { incert(`${a.titulo}${a.detalle ? `: ${a.detalle}` : ''}`); continue; }
    if (altaMedia(a) && !reflejados.has(a.id)) out.riesgosAdicionales.push({ id: a.id, severidad: a.severidad, texto: `${a.titulo}${a.detalle ? `: ${a.detalle}` : ''}`, confianza: a.confianza });
  }
  for (const d of c.debilidades) if (!reflejados.has(d.id) && !out.riesgosAdicionales.some((r) => r.id === d.id)) out.riesgosAdicionales.push({ id: d.id, severidad: 'media', texto: d.texto, confianza: d.confianza });
  const altos = out.riesgosAdicionales.filter((r) => r.severidad === 'alta');

  // 5) impacto potencial y confianza (cualitativo; no cambia veredicto ni puntuación)
  const contradicciones = out.cambiadas.filter((x) => x.tipo === 'contradice' || x.tipo === 'discrepa').length;
  const confirm = out.confirmadas.length;
  const nivelAlto = c.calidad?.nivel === 'alto';
  const veredicto = original?.verdict ?? null;
  const resumenBase = { contradicciones, confirmadas: confirm, riesgosAltos: altos.length, riesgosAdicionales: out.riesgosAdicionales.length };
  if (contradicciones || altos.length) {
    out.impactoPotencial = 'cuestiona';
    out.confianza = { sentido: 'disminuye', motivos: [`Hay ${contradicciones} contradicción(es) con el original y ${altos.length} riesgo(s) contable(s) de severidad alta no recogidos por él.`, ...(veredicto === 'Atractiva' ? ['El original valora la empresa como atractiva: estas señales merecen revisión antes de confiar en la tesis.'] : [])], resumen: resumenBase };
  } else if (confirm >= 2 && nivelAlto) {
    out.impactoPotencial = 'refuerza';
    out.confianza = { sentido: 'aumenta', motivos: [`${confirm} comprobaciones independientes confirman al original, sin contradicciones, con datos contables de calidad alta (fuente oficial verificada).`], resumen: resumenBase };
  } else {
    out.impactoPotencial = out.riesgosAdicionales.length || out.cambiadas.length ? 'matiza' : confirm ? 'refuerza_debil' : 'sin_cambios';
    out.confianza = { sentido: 'se_mantiene', motivos: [confirm >= 2 && !nivelAlto ? 'Las comprobaciones coinciden pero la calidad global de los datos contables no es «alta»: no basta para aumentar la confianza.' : 'La información contable no aporta evidencia suficiente para cambiar la confianza.', ...(out.riesgosAdicionales.length ? [`Señala ${out.riesgosAdicionales.length} aspecto(s) a vigilar de severidad media.`] : [])], resumen: resumenBase };
  }
  if (!out.comprobaciones.some((x) => x.resultado !== 'no_comparable')) incert('No hay métricas del proveedor con la misma base temporal que las contables: la comparación numérica no se ha podido hacer.');
  return out;
}

// ---------- API ----------
// original: análisis tal como lo publicó el agente bursátil (site/analyses.json); proveedor: sus métricas `m` (data/fundamentals.json); informe: informe contable.
export function construirShadow({ simbolo, original, proveedor = null, informe = null, originalActualizadoEn = null, ahora = Date.now() }) {
  const orig = original ? {
    analizadoEn: originalActualizadoEn, veredicto: original.verdict, puntuacion: original.score, confianza: original.confidence, puntuaciones: original.scores ?? {},
    razones: (original.reasons ?? []).map((r) => ({ tipo: r.type, texto: r.text })), alertasGraves: original.redFlags ?? 0, fuenteDatos: original.source ?? null, antiguedadDatosH: original.dataAgeH ?? null,
    nombre: original.name, sector: original.sector, mercado: original.market,
  } : null;
  const contable = seccionContable(informe, ahora);
  const comparacion = original ? comparar(original, proveedor, contable, informe) : { aporte: [], confirmadas: [], cambiadas: [], riesgosAdicionales: [], posiblesErroresOriginal: [], incertidumbres: ['No hay análisis original publicado para este valor: no hay nada que comparar.'], comprobaciones: [], impactoPotencial: 'sin_original', confianza: { sentido: 'se_mantiene', motivos: ['sin análisis original'] } };
  const doc = {
    esquema: ESQUEMA, modo: 'experimental', influyeEnDecisiones: false, aviso: AVISO_MODO, simbolo, generadoEn: new Date(ahora).toISOString(),
    original: orig, contable, comparacion,
    integridad: { hashOriginal: orig ? huella(orig) : null, hashContable: contable.hashCalculos ?? null, nota: 'El análisis original se copia sin modificar; el veredicto y la puntuación enriquecidos no existen: la capa shadow solo compara.' },
  };
  return doc;
}

// Comprobación del contrato: invariantes que nunca deben romperse (se usa en `validar-shadow` y en las pruebas)
export function validarShadow(doc) {
  const e = [];
  if (doc?.esquema !== ESQUEMA) e.push('esquema desconocido');
  if (doc?.influyeEnDecisiones !== false) e.push('influyeEnDecisiones debe ser false');
  if (doc?.modo !== 'experimental' || !/NO interviene/.test(doc?.aviso ?? '')) e.push('falta el aviso de modo experimental');
  for (const k of ['veredictoEnriquecido', 'puntuacionEnriquecida', 'recomendacion', 'orden', 'pesos']) if (k in (doc ?? {}) || k in (doc?.comparacion ?? {})) e.push(`campo prohibido «${k}»`);
  const c = doc?.contable;
  if (!c) e.push('falta la sección contable');
  else if (!c.apto) {
    if (c.metricas?.length || c.fortalezas?.length || c.debilidades?.length || c.riesgos?.length) e.push('informe no apto con cifras o juicios fuera de «referenciaNoVerificada»');
    if (doc.comparacion?.confirmadas?.length || doc.comparacion?.cambiadas?.length || doc.comparacion?.aporte?.length) e.push('informe no apto usado en la comparación');
    if (doc.comparacion?.confianza?.sentido !== 'se_mantiene') e.push('con informe no apto la confianza solo puede mantenerse');
    if (c.referenciaNoVerificada && !/NO VERIFICADO/.test(c.referenciaNoVerificada.etiqueta)) e.push('referencia no verificada sin etiqueta');
  } else {
    if (!c.informacionContableVerificada || !c.fuenteOficial) e.push('apto sin fuente oficial verificada');
    for (const m of c.metricas) if (!m.estado || !m.periodo) e.push(`métrica ${m.id} sin estado o periodo`);
  }
  if (doc?.comparacion?.confianza?.sentido === 'aumenta' && !(c?.apto && c.calidad?.nivel === 'alto')) e.push('la confianza solo puede aumentar con datos aptos y calidad alta');
  if (doc?.original && doc.integridad?.hashOriginal !== huella(doc.original)) e.push('la huella del original no coincide: el original fue alterado');
  return { ok: e.length === 0, errores: e };
}

// Texto para consola / chat (formato lo decide el código)
export function textoShadow(doc) {
  const L = [`${doc.original?.nombre ?? doc.simbolo} (${doc.simbolo}) — ${AVISO_MODO}`];
  if (doc.original) L.push(`ORIGINAL: ${doc.original.veredicto} · ${doc.original.puntuacion}/100 · confianza del modelo ${Math.round((doc.original.confianza ?? 0) * 100)} %`);
  const c = doc.contable;
  L.push(`CONTABLE: ${!c.disponible ? 'sin informe' : c.apto ? `apto para decisiones (calidad ${c.calidad.nivel}, ${c.ejercicio})` : `NO APTO — ${c.motivosNoApto.join('; ')}`}`);
  const k = doc.comparacion;
  L.push(`IMPACTO POTENCIAL: ${k.impactoPotencial} · CONFIANZA: ${k.confianza.sentido.replace('_', ' ')} (${k.confianza.motivos[0]})`);
  const sec = (t, l) => { if (l.length) L.push(`${t}:`, ...l.map((x) => `  · ${x.texto ?? x}`)); };
  sec('Aporta (el original no lo incorporaba)', k.aporte); sec('Confirmado', k.confirmadas); sec('Cambiado o matizado', k.cambiadas); sec('Riesgos adicionales', k.riesgosAdicionales);
  sec('Posibles errores del original', k.posiblesErroresOriginal); sec('Incertidumbres', k.incertidumbres.slice(0, 8));
  return L.join('\n');
}
