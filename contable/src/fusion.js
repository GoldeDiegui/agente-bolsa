// Fusión de fuentes: la fuente oficial (SEC) manda; el proveedor (Yahoo) completa lo que falta y contrasta lo que coincide.
// Cada dato conserva su fuente. Si dos fuentes discrepan en una cifra clave, se registra (no se promedia ni se esconde).
import { diasEntre } from './modelo.js';

const CHEQUEO = ['ingresos', 'beneficioNeto', 'activos', 'patrimonio', 'flujoOperativo'];
const TOL_FECHA = 10;           // Yahoo redondea los cierres a fin de mes; la SEC usa la fecha exacta (p. ej. 28-sep frente a 30-sep)
const REFERENCIAS = new Set(['flujoLibre', 'capex', 'efectivoEInversiones', 'efectivo', 'deudaTotal', 'patrimonio']); // lo que Yahoo aporta como contraste cuando ya hay dato oficial
const TOL_DISCREPANCIA = 0.02;  // diferencia relativa a partir de la cual se registra
export const MAX_ANUAL = 6, MAX_TRIMESTRAL = 12; // se conserva un periodo más que los mostrados para poder calcular el crecimiento del más antiguo

function cercano(claves, fin) {
  let mejor = null;
  for (const k of claves) { const d = Math.abs(diasEntre(k, fin)); if (d <= TOL_FECHA && (!mejor || d < mejor.d)) mejor = { k, d }; }
  return mejor?.k ?? null;
}

function fusionarTipo(sec, yahoo, tipo, discrepancias, avisos) {
  const res = {};
  for (const [fin, items] of Object.entries(sec ?? {})) res[fin] = { fin, origen: 'sec', items: { ...items } };
  for (const [yfin, yitems] of Object.entries(yahoo ?? {})) {
    const k = cercano(Object.keys(sec ?? {}), yfin);
    if (k == null) { res[yfin] = { fin: yfin, origen: 'yahoo', items: { ...yitems } }; continue; }
    const p = res[k];
    let aporta = false;
    for (const [concepto, d] of Object.entries(yitems)) {
      const s = p.items[concepto];
      if (!s) {
        // la deuda de Yahoo incluye arrendamientos; si la SEC da deuda corriente y a largo plazo se usa esa (el total de Yahoo queda como referencia externa)
        if (concepto === 'deudaTotal' && p.items.deudaCorriente && p.items.deudaLargoPlazo) { (p.alt ??= {})[concepto] = d; avisos.add('deuda: se usa la suma de la SEC (sin arrendamientos), no el total de Yahoo'); continue; }
        p.items[concepto] = d; aporta = true; continue;
      }
      // dato oficial ya existente: el de Yahoo no se descarta, queda como «referencia externa» para contrastar
      if (REFERENCIAS.has(concepto) && typeof d.v === 'number') (p.alt ??= {})[concepto] = d;
      if (CHEQUEO.includes(concepto) && typeof s.v === 'number' && typeof d.v === 'number') {
        const dif = Math.abs(s.v - d.v) / Math.max(Math.abs(s.v), Math.abs(d.v), 1);
        if (dif > TOL_DISCREPANCIA) discrepancias.push({ tipo, concepto, fin: k, sec: s.v, yahoo: d.v, difPct: +(dif * 100).toFixed(1) });
      }
    }
    if (aporta) p.origen = 'mixto';
  }
  return Object.values(res).sort((a, b) => (a.fin < b.fin ? 1 : -1));
}

// crudos: { sec?: {...normalizado}, yahoo?: {...normalizado} }; meta: datos de la empresa del universo
export function fusionar(crudos, meta) {
  const discrepancias = [], avisos = new Set();
  const sec = crudos.sec ?? null, yahoo = crudos.yahoo ?? null;
  if (sec && yahoo && sec.moneda && yahoo.moneda && sec.moneda !== yahoo.moneda) avisos.add(`monedas distintas (SEC ${sec.moneda}, Yahoo ${yahoo.moneda}): no se mezclan importes`);
  const mezclar = !(sec && yahoo && sec.moneda && yahoo.moneda && sec.moneda !== yahoo.moneda);
  const anual = fusionarTipo(sec?.anual, mezclar ? yahoo?.anual : (sec ? null : yahoo?.anual), 'anual', discrepancias, avisos).slice(0, MAX_ANUAL);
  const trimestral = fusionarTipo(sec?.trimestral, mezclar ? yahoo?.trimestral : (sec ? null : yahoo?.trimestral), 'trimestral', discrepancias, avisos).slice(0, MAX_TRIMESTRAL);
  return {
    simbolo: meta.simbolo, nombre: meta.nombre, mercado: meta.mercado, sector: meta.sector, perfil: meta.perfil, tasaLegal: meta.tasaLegal ?? null,
    moneda: sec?.moneda ?? yahoo?.moneda ?? meta.moneda ?? null,
    anual, trimestral,
    fuentes: {
      ...(sec ? { sec: { nombre: 'SEC EDGAR · companyfacts (XBRL)', tipo: 'oficial', obtenido: sec.obtenido, entidad: sec.entidad ?? null, cik: sec.cik ?? null, url: 'https://data.sec.gov/api/xbrl/companyfacts/' } } : {}),
      ...(yahoo ? { yahoo: { nombre: 'Yahoo Finance · fundamentals-timeseries', tipo: 'proveedor no oficial', obtenido: yahoo.obtenido, url: 'https://finance.yahoo.com/' } } : {}),
    },
    reexpresiones: sec?.reexpresiones ?? [],
    discrepancias: discrepancias.sort((a, b) => b.difPct - a.difPct).slice(0, 20),
    avisos: [...avisos],
  };
}
