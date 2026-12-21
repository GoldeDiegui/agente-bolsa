// Patrimonio temporal con DIMENSIONES, leído de la instancia XBRL del propio filing.
// Motivo (BLK, 31-dic-2025): el balance presentado separa «Temporary equity: Redeemable noncontrolling interests» en dos hechos con dimensión
// (2.636 M$ y 2.791 M$) y ninguno sin dimensión. La API `companyfacts` de la SEC solo publica hechos sin dimensión, así que el agente no los veía
// y la identidad activos = pasivos + patrimonio temporal + patrimonio quedaba descuadrada un 3,19 %.
// Solo se consulta el filing cuando la identidad de una sola fuente (SEC) NO cuadra y no hay patrimonio temporal informado; nunca se inventa una cifra residual:
// el valor es la suma de hechos publicados (etiqueta, dimensiones, filing y periodo se conservan) y se acepta únicamente si, con él, el balance cuadra dentro de la tolerancia.
import { pedir } from './red.js';
import { SEC_UA } from './sec.js';
import { verificarBalance } from '../calculos.js';
import { ESTADOS } from '../modelo.js';

export const FORMULA_SUMA_DIMENSIONAL = 'suma de hechos dimensionales publicados en el filing';
export const TAGS_TEMPORAL = Object.freeze([
  'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests',
  'TemporaryEquityCarryingAmountAttributableToParent',
  'RedeemableNoncontrollingInterestEquityCarryingAmount',
  'RedeemableNoncontrollingInterestEquityCommonCarryingAmount',
]);

// Pura: extrae de una instancia XBRL los hechos dimensionales (monetarios, instantáneos en `fin`) de las etiquetas de patrimonio temporal.
export function extraerTemporalDimensional(xml, fin) {
  const ctx = new Map();
  for (const m of xml.matchAll(/<(?:\w+:)?context id="([^"]+)">([\s\S]*?)<\/(?:\w+:)?context>/g)) {
    const instante = /<(?:\w+:)?instant>([^<]+)</.exec(m[2])?.[1];
    if (instante !== fin) continue;
    const dims = [...m[2].matchAll(/<(?:\w+:)?explicitMember dimension="([^"]+)">([^<]+)</g)].map((d) => `${d[1]}=${d[2].trim()}`);
    const tipadas = /<(?:\w+:)?typedMember\b/.test(m[2]);
    ctx.set(m[1], { dims, tipadas });
  }
  const out = [];
  for (const tag of TAGS_TEMPORAL) {
    const re = new RegExp(`<(?:[\\w-]+:)?${tag}\\b([^>]*)>([^<]*)<`, 'g');
    for (const m of xml.matchAll(re)) {
      const cr = /contextRef="([^"]+)"/.exec(m[1])?.[1];
      const c = ctx.get(cr);
      if (!c || c.tipadas || c.dims.length !== 1) continue; // solo hechos con UNA dimensión (partición del total); los demás pueden solaparse
      const v = Number(m[2].trim());
      if (!Number.isFinite(v) || /xsi:nil/.test(m[1])) continue;
      out.push({ tag, dim: c.dims[0], v });
    }
  }
  // un mismo hecho puede repetirse (dos contextos idénticos): se deduplica por etiqueta+dimensión+valor
  return out.filter((x, i, a) => a.findIndex((y) => y.tag === x.tag && y.dim === x.dim && y.v === x.v) === i);
}

// Pura: con los componentes hallados, construye el dato (suma de hechos publicados) o devuelve null si no hay un único conjunto coherente.
export function construirPatrimonioTemporal(componentes, meta) {
  if (!componentes.length) return null;
  const tags = [...new Set(componentes.map((c) => c.tag))];
  if (tags.length !== 1) return null; // mezclar etiquetas distintas podría duplicar partidas
  const total = componentes.reduce((a, c) => a + c.v, 0);
  if (!(total > 0)) return null;
  return {
    v: total, estado: ESTADOS.CALCULADO, confianza: 'alta', fuente: 'sec', tag: tags[0], formula: FORMULA_SUMA_DIMENSIONAL,
    componentes: componentes.map((c) => ({ dimension: c.dim, v: c.v })), accn: meta.accn, archivo: meta.archivo, presentado: meta.presentado, form: meta.form, obtenido: meta.obtenido,
  };
}

async function instanciaDe(cik, accn, fetchFn) {
  const dir = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replace(/-/g, '')}`;
  const cab = { 'User-Agent': SEC_UA };
  const idx = await pedir(`${dir}/index.json`, { fetchFn, headers: cab });
  const nombres = (idx.directory?.item ?? []).map((x) => x.name);
  const nombre = nombres.find((n) => /_htm\.xml$/.test(n)) ?? nombres.find((n) => /\.xml$/.test(n) && !/(_cal|_def|_lab|_pre|FilingSummary|MetaLinks)/.test(n));
  if (!nombre) return null;
  return { nombre, xml: await pedir(`${dir}/${nombre}`, { fetchFn, headers: cab, tipo: 'texto', timeout: 120000 }) };
}

// Recorre los periodos de un resultado SEC normalizado: si la identidad de una sola fuente NO cuadra y falta el patrimonio temporal, lo busca en el filing.
// Modifica `sec` en su sitio. Devuelve las incidencias para informar (nunca lanza por un fallo de red de un periodo).
export async function enriquecerPatrimonioTemporal(sec, cik, { fetchFn = fetch, maxFilings = 4, log = () => {} } = {}) {
  const notas = [];
  let usados = 0;
  const periodos = [...Object.keys(sec.anual ?? {}).sort().reverse().slice(0, 3).map((f) => ['anual', f]), ...Object.keys(sec.trimestral ?? {}).sort().reverse().slice(0, 2).map((f) => ['trimestral', f])];
  for (const [tipo, fin] of periodos) {
    const it = sec[tipo][fin];
    if (!it?.activos?.accn || it.patrimonioTemporal) continue;
    const sinTemporal = verificarBalance(it);
    if (sinTemporal.estado !== 'no_cuadra') continue;
    if (usados >= maxFilings) { notas.push(`balance ${fin} sin cuadrar: no se consultó el filing (límite de ${maxFilings} consultas)`); continue; }
    usados++;
    try {
      const inst = await instanciaDe(cik, it.activos.accn, fetchFn);
      if (!inst) { notas.push(`balance ${fin}: el filing ${it.activos.accn} no trae instancia XBRL`); continue; }
      const dato = construirPatrimonioTemporal(extraerTemporalDimensional(inst.xml, fin), { accn: it.activos.accn, archivo: inst.nombre, presentado: it.activos.presentado, form: it.activos.form, obtenido: it.activos.obtenido });
      if (!dato) { notas.push(`balance ${fin}: sin patrimonio temporal dimensional en ${inst.nombre}`); continue; }
      const prueba = verificarBalance({ ...it, patrimonioTemporal: dato });
      if (prueba.estado !== 'cuadra') { notas.push(`balance ${fin}: el patrimonio temporal hallado (${dato.v}) no cierra la identidad (${(prueba.difPct * 100).toFixed(2)} %); no se usa`); continue; }
      it.patrimonioTemporal = dato;
      notas.push(`balance ${fin}: patrimonio temporal ${dato.v} (${dato.componentes.length} hechos dimensionales de ${inst.nombre}) cierra la identidad`);
      log(notas.at(-1));
    } catch (e) { notas.push(`balance ${fin}: no se pudo leer el filing (${e.message})`); }
  }
  return notas;
}
