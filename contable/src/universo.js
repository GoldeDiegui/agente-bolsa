// Universo de empresas y perfiles sectoriales. Lee universe.json de la raíz SOLO en lectura (nunca lo modifica).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UNIVERSO_FILE = process.env.CONTABLE_UNIVERSO || path.join(__dirname, '..', '..', 'universe.json');

// Perfil contable según el sector GICS en español de universe.json. Decide qué métricas tienen sentido.
//   industrial          métricas completas (por defecto)
//   servicios_publicos  como industrial, pero capex alto y FCF negativo son habituales: umbrales más laxos
//   financiero          bancos, aseguradoras y gestoras: sin EBITDA, circulante, FCF, ROIC ni deuda neta comparables
//   inmobiliario        sin circulante ni rotaciones; deuda/EBITDA sí, con umbrales más laxos
export const PERFIL_POR_SECTOR = Object.freeze({
  'Finanzas': 'financiero',
  'Inmobiliario': 'inmobiliario',
  'Servicios públicos': 'servicios_publicos',
});
export const perfilDe = (sector) => PERFIL_POR_SECTOR[sector] ?? 'industrial';

// Tasa impositiva legal de referencia, solo como supuesto explícito (y marcado «estimado») si la efectiva no es utilizable
export const TASA_LEGAL = Object.freeze({ 'S&P 500': 0.21, 'IBEX 35': 0.25 });

// ---------- exclusión del IBEX 35 (y valores sin estados financieros propios) ----------
// El IBEX 35 está EXCLUIDO de la influencia contable: no hay fuente contable oficial automatizable y fiable (solo Yahoo, proveedor no oficial; ver FUENTES-OFICIALES-IBEX.md).
// La exclusión no depende de una sola cosa: se aplica por la etiqueta de mercado del universo Y por esta lista de guarda de símbolos (fotografía del universo a 31-12-2026),
// de modo que un cambio de etiqueta o de mercado no deja entrar a una empresa del IBEX. Una prueba exige que la lista siga cubriendo todo valor etiquetado «IBEX 35».
export const MERCADOS_EXCLUIDOS = Object.freeze({
  'IBEX 35': 'Excluido de la influencia contable: no existe una fuente contable oficial automatizable y fiable (solo Yahoo Finance, proveedor no oficial)',
});
export const MERCADOS_NO_APLICA = Object.freeze({
  'Referencia': 'No aplica: instrumento de referencia (ETF/índice), sin estados financieros propios',
});
export const IBEX35_GUARDA = Object.freeze(new Set([
  'ANA.MC', 'ANE.MC', 'ACX.MC', 'ACS.MC', 'AENA.MC', 'AMS.MC', 'MTS.MC', 'SAB.MC', 'SAN.MC', 'BKT.MC', 'BBVA.MC', 'CABK.MC', 'CLNX.MC', 'ENG.MC', 'ELE.MC', 'FER.MC', 'FDR.MC', 'GRF.MC', 'IAG.MC', 'IBE.MC', 'ITX.MC', 'COL.MC', 'LOG.MC', 'MAP.MC', 'MEL.MC', 'MRL.MC', 'NTGY.MC', 'PUIG.MC', 'REE.MC', 'REP.MC', 'ROVI.MC', 'SCYR.MC', 'SLR.MC', 'TEF.MC', 'UNI.MC', 'IDR.MC', 'CIE.MC', 'PHM.MC',
]));
// Clasificación de una entrada del universo: elegible (recibe tratamiento contable ordinario), excluido (IBEX) o no_aplica (referencia).
export function clasificar({ simbolo, mercado } = {}) {
  const s = String(simbolo ?? '').toUpperCase();
  if (MERCADOS_EXCLUIDOS[mercado]) return { clase: 'excluido', motivo: MERCADOS_EXCLUIDOS[mercado] };
  if (IBEX35_GUARDA.has(s)) return { clase: 'excluido', motivo: `${MERCADOS_EXCLUIDOS['IBEX 35']} (detectado por la lista de guarda: el valor figura con el mercado «${mercado ?? 'desconocido'}»)` };
  if (MERCADOS_NO_APLICA[mercado]) return { clase: 'no_aplica', motivo: MERCADOS_NO_APLICA[mercado] };
  return { clase: 'elegible', motivo: null };
}
export const esExcluido = (x) => clasificar(x).clase === 'excluido';

const mapear = (u) => ({ simbolo: u.symbol, nombre: u.name, sector: u.sector, mercado: u.market, moneda: u.currency, perfil: perfilDe(u.sector), tasaLegal: TASA_LEGAL[u.market] ?? null });
// Universo COMPLETO del agente bursátil (todas las entradas, con su clasificación): es la base del registro de cobertura (nada desaparece en silencio).
export function cargarUniversoCompleto(file = UNIVERSO_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).map((u) => ({ ...mapear(u), ...clasificar({ simbolo: u.symbol, mercado: u.market }) }));
}
// Universo ELEGIBLE: las empresas a las que se descarga y se calculan informes. Nunca incluye el IBEX 35 ni los instrumentos de referencia.
export function cargarUniverso(file = UNIVERSO_FILE) {
  return cargarUniversoCompleto(file).filter((u) => u.clase === 'elegible').map(({ clase, motivo, ...u }) => u);
}
