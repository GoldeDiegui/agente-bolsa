// API de consulta para el agente bursátil. PREPARADA PERO NO CONECTADA: ningún módulo existente la importa todavía.
// Cuando se apruebe la integración (ver contable/INTEGRACION.md) bastará con importar getContable desde analysis.js / agent.js.
// Solo lectura: nunca descarga ni escribe.
import { leerInforme, DIR_POR_DEFECTO } from './almacen.js';
import { resumenCompacto } from './informe.js';
import { diasEntre, aFecha } from './modelo.js';

// Devuelve { informe, vigente, motivo } o null si no existe. «vigente» = dentro de su fecha de caducidad.
export function getContable(simbolo, { dir = DIR_POR_DEFECTO, ahora = Date.now() } = {}) {
  const informe = leerInforme(simbolo, dir);
  if (!informe) return null;
  const hasta = informe.calidadDatos?.vigenteHasta;
  const vigente = Boolean(hasta) && diasEntre(aFecha(ahora), hasta) >= 0;
  return { informe, vigente, motivo: vigente ? null : `informe caducado (vigente hasta ${hasta ?? 'desconocido'})` };
}
export function getResumenContable(simbolo, opts) {
  const r = getContable(simbolo, opts);
  return r ? { ...resumenCompacto(r.informe), vigente: r.vigente } : null;
}
