// Ejecución de la capa shadow: lee el estado del agente bursátil SOLO EN LECTURA (site/analyses.json y data/fundamentals.json de la carpeta `estado`),
// lee los informes contables y escribe únicamente en <dir>/shadow/ (la rama de datos del agente contable). No importa ningún módulo del agente bursátil.
//   shadow/<SIMBOLO>.json                    comparación vigente (original y enriquecido, separados dentro del documento)
//   shadow/historial/<SIMBOLO>/<fecha>.json  instantáneas cuando algo cambia (para comparar en el tiempo); se conservan las últimas 60
//   shadow/indice.json                       resumen agregado: cuántas veces la información contable confirma, cuestiona o no aporta
import fs from 'node:fs';
import path from 'node:path';
import { leerJson, leerInforme, escribirSiCambia, nombreFichero, DIR_POR_DEFECTO } from '../src/almacen.js';
import { esExcluido } from '../src/universo.js';
import { aFecha } from '../src/modelo.js';
import { construirShadow, validarShadow, huella } from './shadow.js';

const MAX_HISTORIAL = 60;

export function originalDe(a) {
  const o = a?.integracion?.original;
  if (!o) return a;
  const { integracion, ...resto } = a;
  return { ...resto, verdict: o.verdict, score: o.score, confidence: o.confidence, reasons: (a.reasons ?? []).filter((r) => r.fuente !== 'contable') };
}
export function leerOriginales(dirEstado) {
  if (!dirEstado) return null;
  const an = leerJson(path.join(dirEstado, 'site', 'analyses.json'));
  if (!an?.analyses) return null;
  const fu = leerJson(path.join(dirEstado, 'data', 'fundamentals.json'));
  // Con la integración, analyses.json ya lleva la contabilidad aplicada: la comparación shadow debe partir del análisis ORIGINAL (antes de la contabilidad), si no sería circular.
  const analyses = Object.fromEntries(Object.entries(an.analyses).map(([s, a]) => [s, originalDe(a)]));
  return { analyses, actualizadoEn: an.updatedAt ? new Date(an.updatedAt).toISOString() : null, metricas: fu?.fundamentals ?? {} };
}

export const leerShadow = (simbolo, dir = DIR_POR_DEFECTO) => leerJson(path.join(dir, 'shadow', nombreFichero(simbolo)));
export function listarShadow(dir = DIR_POR_DEFECTO) {
  try { return fs.readdirSync(path.join(dir, 'shadow')).filter((f) => f.endsWith('.json') && f !== 'indice.json').map((f) => leerJson(path.join(dir, 'shadow', f))).filter(Boolean); } catch { return []; }
}

function guardarHistorial(doc, dir, ahora) {
  const carpeta = path.join(dir, 'shadow', 'historial', nombreFichero(doc.simbolo).replace(/\.json$/, ''));
  const firma = huella({ o: doc.integridad.hashOriginal, c: doc.integridad.hashContable, k: doc.comparacion, a: doc.contable.apto });
  let previos = [];
  try { previos = fs.readdirSync(carpeta).filter((f) => f.endsWith('.json')).sort(); } catch { /* primera vez */ }
  const ultimo = previos.length ? leerJson(path.join(carpeta, previos.at(-1))) : null;
  if (ultimo?._firma === firma) return false;
  escribirSiCambia(path.join(carpeta, `${aFecha(ahora)}.json`), { ...doc, _firma: firma });
  const todos = [...new Set([...previos, `${aFecha(ahora)}.json`])].sort();
  for (const f of todos.slice(0, Math.max(0, todos.length - MAX_HISTORIAL))) { try { fs.unlinkSync(path.join(carpeta, f)); } catch { /* ya no existe */ } }
  return true;
}

export function generarShadow({ dir = DIR_POR_DEFECTO, dirEstado = process.env.CONTABLE_ESTADO || null, simbolos = null, ahora = Date.now(), log = () => {} } = {}) {
  const o = leerOriginales(dirEstado);
  if (!o) return { estado: 'sin_original', procesados: 0, errores: [], mensaje: 'no hay análisis original publicado (estado/site/analyses.json): nada que comparar' };
  const lista = (simbolos?.length ? simbolos : Object.keys(o.analyses)).filter((s) => o.analyses[s]).filter((s) => !esExcluido({ simbolo: s, mercado: leerInforme(s, dir)?.empresa?.mercado }));
  const res = { estado: lista.length ? 'ok' : 'vacio', esperados: lista.length, procesados: 0, errores: [], historial: 0, purgados: 0 };
  if (!lista.length) return { ...res, mensaje: 'no hay ningún valor que procesar: una ejecución sin procesar nada NO es un éxito' };
  for (const s of lista) {
    try {
      const informe = leerInforme(s, dir);
      const doc = construirShadow({ simbolo: s, original: o.analyses[s], proveedor: o.metricas[s]?.m ?? null, informe, originalActualizadoEn: o.actualizadoEn, ahora });
      const v = validarShadow(doc);
      if (!v.ok) throw new Error('shadow no válido: ' + v.errores.slice(0, 3).join(' | '));
      escribirSiCambia(path.join(dir, 'shadow', nombreFichero(s)), doc);
      if (guardarHistorial(doc, dir, ahora)) res.historial++;
      res.procesados++;
    } catch (e) {
      res.errores.push({ simbolo: s, error: e.message }); log(`${s}: ${e.message}`);
      // fail-closed: un documento anterior no debe sobrevivir a un fallo de generación (la web mostraría una comparación antigua como vigente)
      try { fs.unlinkSync(path.join(dir, 'shadow', nombreFichero(s))); res.purgados++; } catch { /* no había */ }
    }
  }
  // ejecución completa: se eliminan los documentos de valores que ya no se procesan
  if (!simbolos?.length) for (const d of listarShadow(dir)) if (!lista.includes(d.simbolo)) { try { fs.unlinkSync(path.join(dir, 'shadow', nombreFichero(d.simbolo))); res.purgados++; } catch { /* ya no existe */ } }
  escribirIndiceShadow(dir, o.actualizadoEn, ahora);
  return res;
}

export function escribirIndiceShadow(dir = DIR_POR_DEFECTO, originalActualizadoEn = null, ahora = Date.now()) {
  const docs = listarShadow(dir);
  const cuenta = (f) => docs.reduce((a, d) => { const k = f(d); a[k] = (a[k] ?? 0) + 1; return a; }, {});
  const filas = docs.map((d) => ({ simbolo: d.simbolo, veredictoOriginal: d.original?.veredicto ?? null, apto: d.contable.apto, calidad: d.contable.calidad?.nivel ?? null, impacto: d.comparacion.impactoPotencial, confianza: d.comparacion.confianza.sentido,
    confirmadas: d.comparacion.confirmadas.length, cambiadas: d.comparacion.cambiadas.length, riesgosAdicionales: d.comparacion.riesgosAdicionales.length, posiblesErrores: d.comparacion.posiblesErroresOriginal.length })).sort((a, b) => (a.simbolo < b.simbolo ? -1 : 1));
  const aptos = docs.filter((d) => d.contable.apto);
  const idx = { esquema: 1, modo: 'experimental', influyeEnDecisiones: false, generadoEn: new Date(ahora).toISOString(), originalActualizadoEn, total: docs.length,
    resumen: { conInformeApto: aptos.length, sinInformeApto: docs.length - aptos.length, porImpacto: cuenta((d) => d.comparacion.impactoPotencial), porConfianza: cuenta((d) => d.comparacion.confianza.sentido),
      aptosConPosiblesErrores: aptos.filter((d) => d.comparacion.posiblesErroresOriginal.length).length, aptosConRiesgosAdicionales: aptos.filter((d) => d.comparacion.riesgosAdicionales.length).length },
    valores: filas };
  escribirSiCambia(path.join(dir, 'shadow', 'indice.json'), idx);
  return idx;
}
