// Señales contables para el agente bursátil (INTERPRETACIONES del agente contable, no decisiones).
// Es la capa 3 de la separación de responsabilidades: datos originales → cálculos → INTERPRETACIONES (este módulo) → análisis bursátil → decisiones.
//
// Reglas por construcción:
//  · Fuente única: el informe contable ya calculado. Aquí no se calcula ninguna métrica nueva ni se completa ningún dato ausente.
//  · Fail-closed: un informe no apto (sin fuente oficial verificada o calidad insuficiente) o caducado no emite señales; la ausencia de información no es una señal negativa.
//  · Cada señal conserva su evidencia trazable: métrica, valor, unidad, moneda, periodo, fecha de publicación, fuente, fórmula, estado de verificación y confianza.
//  · La magnitud base de una señal sale de su severidad (alta 1, media 0,5) y NO de un peso ad hoc por métrica; cuánto influye en el agente bursátil
//    lo decide este último (mandato), proporcionalmente a la confianza y a la calidad de los datos.
//  · Las anomalías de la categoría «contable» o «datos» generan REVISIÓN (0 puntos), nunca una penalización automática.
//  · No emite recomendaciones, órdenes, pesos ni veredictos.
import crypto from 'node:crypto';
import { tieneValor } from '../src/modelo.js';
import { aptitud } from '../shadow/shadow.js';

export const ESQUEMA_SENALES = 'senales-1';
export const AVISO_SENALES = 'Interpretación del agente contable para el agente bursátil: no es una recomendación ni una orden. Solo el agente bursátil decide.';
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((c) => [c, v[c]])) : v));
export const huellaSenales = (x) => crypto.createHash('sha256').update(canon(x)).digest('hex').slice(0, 16);

// dimensión de cada regla del agente contable (solo para agrupar y explicar; no pondera)
const DIMENSION = {
  'patrimonio-negativo': 'solvencia', 'liquidez-ajustada': 'solvencia', 'cobertura-intereses-baja': 'solvencia', 'apalancamiento-alto': 'solvencia', 'caja-neta': 'solvencia', 'apalancamiento-bajo': 'solvencia', 'cobertura-alta': 'solvencia', 'liquidez-holgada': 'solvencia',
  'caja-operativa-negativa': 'caja', 'conversion-caja-baja': 'caja', 'fcf-negativo-recurrente': 'caja', 'devengos-altos': 'caja', 'conversion-baja': 'caja', 'conversion-alta': 'caja',
  'perdidas-recurrentes': 'rentabilidad', 'beneficio-negativo': 'rentabilidad', 'roic-bajo': 'rentabilidad', 'roic-alto': 'rentabilidad', 'roe-bajo': 'rentabilidad', 'roe-alto': 'rentabilidad', 'margen-deterioro': 'rentabilidad', 'margen-mejora': 'rentabilidad', 'roe-deterioro': 'rentabilidad', 'roe-mejora': 'rentabilidad',
  'ingresos-caen': 'crecimiento', 'crecimiento-ingresos': 'crecimiento', 'acciones-reducen': 'accionistas', 'dilucion': 'accionistas',
  'clientes-vs-ingresos': 'calidad_beneficios', 'inventarios-acumulados': 'calidad_beneficios', 'deterioros-relevantes': 'calidad_beneficios', 'partidas-extraordinarias': 'calidad_beneficios',
};
// la misma realidad medida por dos reglas cuenta una sola vez (se queda la de mayor magnitud)
const GRUPO = {
  'conversion-baja': 'conversion', 'conversion-caja-baja': 'conversion', 'beneficio-negativo': 'perdidas', 'perdidas-recurrentes': 'perdidas', 'caja-operativa-negativa': 'caja-neg', 'fcf-negativo-recurrente': 'caja-neg',
  'apalancamiento-alto': 'apalancamiento', 'cobertura-intereses-baja': 'cobertura', 'roic-bajo': 'roic', 'roic-alto': 'roic', 'roe-bajo': 'roe', 'roe-alto': 'roe', 'roe-deterioro': 'roe-tend', 'roe-mejora': 'roe-tend', 'margen-deterioro': 'margen-tend', 'margen-mejora': 'margen-tend',
};
const UNIDAD = { crecimientoIngresos: 'fracción', margenBruto: 'fracción', margenOperativo: 'fracción', margenEbitda: 'fracción', margenNeto: 'fracción', roe: 'fracción', roa: 'fracción', roic: 'fracción', devengos: 'fracción', variacionAcciones: 'fracción', conversionCaja: 'veces', conversionFcf: 'veces', ndEbitda: 'veces', coberturaIntereses: 'veces', ratioCorriente: 'veces', deudaNeta: 'importe', patrimonioNeto: 'importe' };
const DATOS = new Set(['datos-desactualizados', 'fuentes-discrepan', 'historico-corto', 'balance-descuadrado', 'balance-no-concluyente', 'deuda-inconsistente', 'signos-incoherentes', 'reexpresion-cifras']); // incertidumbre sobre el propio dato
const MAGNITUD = { alta: 1, media: 0.5 };
const peor = (a, b) => (a === 'baja' || b === 'baja' ? 'baja' : a === 'media' || b === 'media' ? 'media' : 'alta');

function evidencia(informe, ev, a0, moneda) {
  const d = a0?.metricas?.[ev.ref] ?? a0?.derivados?.[ev.ref];
  const u = UNIDAD[ev.ref] ?? null;
  return { metrica: ev.ref, valor: ev.valor ?? null, unidad: u, moneda: u === 'importe' ? moneda : null, periodo: ev.periodo ?? a0?.fin ?? null,
    publicadoEn: d?.presentado ?? d?.obtenido ?? informe.actualizadoEn ?? null, fuente: d?.fuente ?? null, formula: d?.formula ?? null, estado: d?.estado ?? null, confianza: d?.confianza ?? null };
}

export function construirSenales(informe, { ahora = Date.now() } = {}) {
  const simbolo = informe?.empresa?.simbolo ?? null;
  const base = { esquema: ESQUEMA_SENALES, simbolo, mercado: informe?.empresa?.mercado ?? null, generadoEn: new Date(ahora).toISOString(), aviso: AVISO_SENALES, influyeEnDecisiones: false };
  if (!informe) return { ...base, disponible: false, apto: false, motivosNoApto: ['sin informe contable'], senales: [], contrastes: {}, limitaciones: [] };
  const ap = aptitud(informe, ahora), cal = informe.calidadDatos ?? {};
  const doc = { ...base, disponible: true, apto: ap.apto, motivosNoApto: ap.motivosNoApto, vigenteHasta: ap.hasta ?? null, informeActualizadoEn: informe.actualizadoEn ?? null, hashCalculos: informe.hashCalculos ?? null,
    ejercicio: informe.ejercicio?.etiqueta ?? null, moneda: informe.empresa?.moneda ?? 'USD', perfil: informe.empresa?.perfil ?? null, fuenteOficial: Boolean(ap.apt.fuenteOficial), verificado: Boolean(ap.apt.informacionContableVerificada),
    calidad: cal.nivel ?? null, limitaciones: (cal.limitaciones ?? []).slice(0, 8), senales: [], contrastes: {} };
  if (!ap.apto) return { ...doc, hash: huellaSenales({ ...doc, generadoEn: null }) };

  const a0 = informe.calculos?.anual?.[0], ev = informe.evaluacion ?? {}, moneda = doc.moneda;
  const lista = [];
  const alta = (x) => ({ confianza: x.confianza ?? 'baja', estado: x.estado ?? 'calculado' });
  for (const a of ev.anomalias ?? []) {
    const cat = a.categoria, sev = a.severidad;
    const esDato = cat === 'datos' || DATOS.has(a.id);
    const revision = esDato || cat === 'contable' || !MAGNITUD[sev];
    lista.push({ id: a.id, tipo: revision ? 'revision' : 'riesgo', dimension: esDato ? 'datos' : (DIMENSION[a.id] ?? cat), grupo: GRUPO[a.id] ?? a.id, severidad: sev, unidades: revision ? 0 : MAGNITUD[sev], ...alta(a), texto: `${a.titulo}${a.detalle ? `: ${a.detalle}` : ''}`,
      motivoRevision: revision ? (esDato ? 'incertidumbre sobre el propio dato: se revisa, no puntúa' : cat === 'contable' ? 'anomalía contable: requiere revisión, no una penalización automática' : 'severidad baja') : null,
      evidencia: (a.evidencia ?? []).map((e) => evidencia(informe, e, a0, moneda)) });
  }
  for (const d of ev.debilidades ?? []) {
    if (!DIMENSION[d.id]) continue;
    lista.push({ id: d.id, tipo: 'riesgo', dimension: DIMENSION[d.id], grupo: GRUPO[d.id] ?? d.id, severidad: 'media', unidades: MAGNITUD.media, ...alta(d), texto: d.texto, motivoRevision: null, evidencia: (d.evidencia ?? []).map((e) => evidencia(informe, e, a0, moneda)) });
  }
  for (const f of ev.fortalezas ?? []) {
    if (!DIMENSION[f.id]) continue;
    lista.push({ id: f.id, tipo: 'fortaleza', dimension: DIMENSION[f.id], grupo: GRUPO[f.id] ?? f.id, severidad: 'media', unidades: MAGNITUD.media, ...alta(f), texto: f.texto, motivoRevision: null, evidencia: (f.evidencia ?? []).map((e) => evidencia(informe, e, a0, moneda)) });
  }
  // el estado de verificación de una señal es el peor de su evidencia (calculado a partir de la SEC verificada → «verificado»)
  for (const s of lista) {
    const confs = s.evidencia.map((e) => e.confianza).filter(Boolean);
    if (confs.length) s.confianza = confs.reduce(peor, s.confianza);
    s.verificacion = s.evidencia.length && s.evidencia.every((e) => e.fuente === 'sec' || e.estado === 'verificado' || (e.estado === 'calculado' && doc.fuenteOficial)) && doc.verificado ? 'verificada_en_fuente_oficial' : 'no_verificada';
    if (s.tipo !== 'revision' && s.verificacion !== 'verificada_en_fuente_oficial') { s.tipoOriginal = s.tipo; s.tipo = 'revision'; s.unidades = 0; s.motivoRevision = 'la evidencia no está verificada en fuente oficial: se revisa, no puntúa'; }
  }
  // misma realidad por dos reglas: cuenta una vez
  const mejor = new Map();
  for (const s of lista) { const k = `${s.tipo === 'fortaleza' ? 'f' : 'r'}:${s.grupo}`; if (s.tipo !== 'revision' && (!mejor.has(k) || s.unidades > mejor.get(k).unidades)) mejor.set(k, s); }
  doc.senales = lista.map((s) => (s.tipo === 'revision' || mejor.get(`${s.tipo === 'fortaleza' ? 'f' : 'r'}:${s.grupo}`) === s ? s : { ...s, tipo: 'revision', unidades: 0, motivoRevision: 'duplica otra señal sobre la misma realidad (cuenta una sola vez)' }));

  // contraste de cifras con el proveedor del agente bursátil: solo márgenes con la misma base (últimos 12 meses). El resto no es comparable (periodos distintos).
  const t = informe.calculos?.ttm;
  if (t?.disponible) for (const id of ['margenNeto', 'margenOperativo']) {
    const m = t.metricas?.[id];
    if (tieneValor(m)) doc.contrastes[id] = { valor: m.v, desde: t.desde, hasta: t.hasta, estado: m.estado, confianza: m.confianza ?? null, formula: m.formula ?? null, fuente: 'agente contable (SEC)' };
  }
  doc.hash = huellaSenales({ ...doc, generadoEn: null });
  return doc;
}

export function validarSenales(doc) {
  const e = [];
  if (doc?.esquema !== ESQUEMA_SENALES) e.push('esquema desconocido');
  if (doc?.influyeEnDecisiones !== false) e.push('influyeEnDecisiones debe ser false');
  for (const k of ['recomendacion', 'orden', 'pesos', 'veredicto', 'puntuacion', 'comprar', 'vender']) if (k in (doc ?? {})) e.push(`campo prohibido: ${k}`);
  if (!doc?.apto && (doc?.senales ?? []).length) e.push('un informe no apto no puede emitir señales');
  for (const s of doc?.senales ?? []) {
    if (s.tipo !== 'revision' && !(s.evidencia?.length)) e.push(`señal sin evidencia: ${s.id}`);
    if (s.tipo !== 'revision' && s.verificacion !== 'verificada_en_fuente_oficial') e.push(`señal que puntúa sin verificación oficial: ${s.id}`);
    if (s.tipo === 'revision' && s.unidades !== 0) e.push(`una revisión no puede puntuar: ${s.id}`);
    if (!['riesgo', 'fortaleza', 'revision'].includes(s.tipo)) e.push(`tipo desconocido: ${s.id}`);
  }
  if (doc?.hash) { const { hash, ...r } = doc; if (hash !== huellaSenales({ ...r, generadoEn: null })) e.push('huella no coincide'); }
  return { ok: e.length === 0, errores: e };
}
