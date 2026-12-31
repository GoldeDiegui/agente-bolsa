// Genera las señales contables que lee el agente bursátil. Lee SOLO los informes del agente contable y escribe únicamente en <dir>/integracion/:
//   integracion/<SIMBOLO>.json   señales vigentes (interpretación del agente contable; ver senales.js)
//   integracion/indice.json      resumen y control de frescura (generadoEn, total, aptos)
// Fail-closed: si un informe falla o desaparece, su fichero de señales se ELIMINA (nunca se deja uno antiguo que el agente bursátil pudiera usar).
import fs from 'node:fs';
import path from 'node:path';
import { listarInformes, leerJson, escribirSiCambia, nombreFichero, DIR_POR_DEFECTO } from '../src/almacen.js';
import { esExcluido } from '../src/universo.js';
import { construirSenales, validarSenales } from './senales.js';

export const leerSenales = (simbolo, dir = DIR_POR_DEFECTO) => leerJson(path.join(dir, 'integracion', nombreFichero(simbolo)));
export function listarSenales(dir = DIR_POR_DEFECTO) {
  try { return fs.readdirSync(path.join(dir, 'integracion')).filter((f) => f.endsWith('.json') && f !== 'indice.json').map((f) => leerJson(path.join(dir, 'integracion', f))).filter(Boolean); } catch { return []; }
}
const borrar = (dir, simbolo) => { try { fs.unlinkSync(path.join(dir, 'integracion', nombreFichero(simbolo))); return true; } catch { return false; } };

export function generarSenales({ dir = DIR_POR_DEFECTO, simbolos = null, ahora = Date.now(), log = () => {} } = {}) {
  const informes = listarInformes(dir).filter((i) => !esExcluido(i.empresa)).filter((i) => !simbolos?.length || simbolos.includes(i.empresa.simbolo));
  const res = { estado: informes.length ? 'ok' : 'vacio', esperados: informes.length, procesados: 0, errores: [], purgados: 0, aptos: 0 };
  if (!informes.length) return { ...res, mensaje: 'no hay informes contables: no se generan señales' };
  const vistos = new Set();
  for (const inf of informes) {
    const s = inf.empresa.simbolo; vistos.add(s);
    try {
      const doc = construirSenales(inf, { ahora });
      const v = validarSenales(doc);
      if (!v.ok) throw new Error('señales no válidas: ' + v.errores.slice(0, 3).join(' | '));
      escribirSiCambia(path.join(dir, 'integracion', nombreFichero(s)), doc);
      res.procesados++; if (doc.apto) res.aptos++;
    } catch (e) { res.errores.push({ simbolo: s, error: e.message }); log(`${s}: ${e.message}`); if (borrar(dir, s)) res.purgados++; }
  }
  // el IBEX 35 nunca conserva señales: se eliminan siempre (aunque se genere solo un símbolo)
  for (const d of listarSenales(dir)) if (esExcluido({ simbolo: d.simbolo, mercado: d.mercado }) && borrar(dir, d.simbolo)) res.purgados++;
  // ejecución completa: se purgan las señales de valores que ya no tienen informe (nada antiguo sobrevive a un fallo)
  if (!simbolos?.length) for (const d of listarSenales(dir)) if (!vistos.has(d.simbolo) && borrar(dir, d.simbolo)) res.purgados++;
  escribirSiCambia(path.join(dir, 'integracion', 'indice.json'), { esquema: 1, generadoEn: new Date(ahora).toISOString(), esperados: res.esperados, procesados: res.procesados, aptos: res.aptos, errores: res.errores.length });
  return res;
}
