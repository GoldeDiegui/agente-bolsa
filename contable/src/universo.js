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

export function cargarUniverso(file = UNIVERSO_FILE) {
  const lista = JSON.parse(fs.readFileSync(file, 'utf8'));
  return lista
    .filter((u) => u.market === 'S&P 500' || u.market === 'IBEX 35')
    .map((u) => ({ simbolo: u.symbol, nombre: u.name, sector: u.sector, mercado: u.market, moneda: u.currency, perfil: perfilDe(u.sector), tasaLegal: TASA_LEGAL[u.market] ?? null }));
}
