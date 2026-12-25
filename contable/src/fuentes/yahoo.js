// Fuente de proveedor (no oficial) para S&P 500 e IBEX 35: Yahoo Finance «fundamentals-timeseries».
// Todo lo que viene de aquí es «proveedor» (sin contrastar con fuente oficial). Tiene dos entradas:
//   1) la caché de cuentas que ya descarga el repositorio (data/fundamentals.json de la rama «estado»): NO se vuelve a pedir lo que ya existe;
//   2) una petición complementaria SOLO con los conceptos que esa caché no incluye (capex, corrientes, inventarios, clientes, acciones…).
// Los parsers son puros (reciben el JSON, devuelven periodos) y se prueban sin red.
import { ESTADOS } from '../modelo.js';
import { pedir, limitador } from './red.js';

const UA = 'Mozilla/5.0';
// Nombres de Yahoo por concepto (en orden de preferencia; se piden todos y vale el primero que traiga datos)
export const YAHOO = Object.freeze({
  ingresos: ['TotalRevenue', 'OperatingRevenue'], costeVentas: ['CostOfRevenue'], beneficioBruto: ['GrossProfit'], resultadoOperativo: ['OperatingIncome'],
  amortizaciones: ['ReconciledDepreciation', 'DepreciationAndAmortization', 'DepreciationAmortizationDepletion'], ebitda: ['EBITDA'],
  antesImpuestos: ['PretaxIncome'], impuestos: ['TaxProvision'], gastosFinancieros: ['InterestExpense'], beneficioNeto: ['NetIncome'],
  flujoOperativo: ['OperatingCashFlow'], flujoLibre: ['FreeCashFlow'],
  // `CapitalExpenditure` de Yahoo = inmovilizado material + intangibles (caso JNJ: 4.832 + 385). Se guarda tal cual y el agente le resta los intangibles
  // (misma fuente) para obtener un CAPEX comparable con el de la SEC. `PurchaseOfPPE` NO sirve de base: en algunas empresas (NEE) es solo una parte del CAPEX.
  capex: ['CapitalExpenditure'], capexIntangibles: ['PurchaseOfIntangibles', 'NetIntangiblesPurchaseAndSale'],
  deterioros: ['ImpairmentOfCapitalAssets', 'AssetImpairmentCharge'], partidasExtraordinarias: ['TotalUnusualItems'],
  bpa: ['DilutedEPS'], accionesMedias: ['DilutedAverageShares'], accionesCirculacion: ['OrdinarySharesNumber', 'ShareIssued'],
  activos: ['TotalAssets'], activosCorrientes: ['CurrentAssets'], pasivos: ['TotalLiabilitiesNetMinorityInterest'], pasivosCorrientes: ['CurrentLiabilities'],
  patrimonio: ['StockholdersEquity'], patrimonioTotal: ['TotalEquityGrossMinorityInterest'], minoritarios: ['MinorityInterest'], efectivo: ['CashAndCashEquivalents'], efectivoEInversiones: ['CashCashEquivalentsAndShortTermInvestments'],
  deudaTotal: ['TotalDebt'], arrendamientos: ['CapitalLeaseObligations'], deudaCorriente: ['CurrentDebt'], deudaLargoPlazo: ['LongTermDebt'], inventarios: ['Inventory'], clientes: ['AccountsReceivable'], fondoComercio: ['Goodwill'],
  valorContableTangible: ['TangibleBookValue'],
});
// Claves cortas de la caché del repositorio (fundamentals.js → STMT_FIELDS) → concepto canónico
export const CLAVES_CACHE_REPO = Object.freeze({
  rev: 'ingresos', cogs: 'costeVentas', gp: 'beneficioBruto', opinc: 'resultadoOperativo', ebitda: 'ebitda', ni: 'beneficioNeto', eps: 'bpa',
  ocf: 'flujoOperativo', fcf: 'flujoLibre', assets: 'activos', liab: 'pasivos', eq: 'patrimonio', cash: 'efectivo', debt: 'deudaTotal',
});
export const conceptosEnCacheRepo = () => new Set(Object.values(CLAVES_CACHE_REPO));

const dato = (v, tag, obtenido) => ({ v, estado: ESTADOS.PROVEEDOR, fuente: 'yahoo', tag, obtenido });
const vacio = (obtenido) => ({ fuente: 'yahoo', obtenido, moneda: null, anual: {}, trimestral: {} });

// Respuesta de la API → periodos. `conceptos` limita lo que se interpreta (por defecto todos).
export function normalizarTimeseries(result, { obtenido, conceptos = Object.keys(YAHOO) } = {}) {
  const hoy = (obtenido ?? new Date().toISOString()).slice(0, 10);
  const porTipo = new Map();
  for (const r of Array.isArray(result) ? result : []) {
    const t = r?.meta?.type?.[0];
    if (t && Array.isArray(r[t])) porTipo.set(t, r[t]);
  }
  const out = vacio(hoy);
  for (const concepto of conceptos) {
    for (const [clave, prefijo] of [['anual', 'annual'], ['trimestral', 'quarterly']]) {
      for (const nombre of YAHOO[concepto] ?? []) {
        const arr = porTipo.get(prefijo + nombre);
        if (!arr?.length) continue;
        let alguno = false;
        for (const it of arr) {
          const v = it?.reportedValue?.raw;
          if (typeof v !== 'number' || !Number.isFinite(v) || !it.asOfDate) continue;
          (out[clave][it.asOfDate] ??= {})[concepto] = dato(v, prefijo + nombre, hoy);
          out.moneda ??= it.currencyCode ?? null;
          alguno = true;
        }
        if (alguno) break;
      }
    }
  }
  for (const clave of ['anual', 'trimestral']) out[clave] = ordenarYRecortar(out[clave], clave === 'anual' ? 7 : 14);
  return out;
}
function ordenarYRecortar(dest, n) {
  return Object.fromEntries(Object.keys(dest).sort().reverse().slice(0, n).map((f) => [f, dest[f]]));
}

// Entrada de cache.statements del repositorio ({ fetchedAt, currency, q: {fecha: {rev, ...}}, a: {...} }) → periodos
export function normalizarCacheRepo(entry) {
  if (!entry?.fetchedAt) return null;
  const hoy = new Date(entry.fetchedAt).toISOString().slice(0, 10);
  const out = vacio(hoy);
  out.moneda = entry.currency ?? null;
  for (const [clave, origen] of [['anual', entry.a], ['trimestral', entry.q]]) {
    for (const [fecha, campos] of Object.entries(origen ?? {})) {
      for (const [corta, concepto] of Object.entries(CLAVES_CACHE_REPO)) {
        const v = campos?.[corta];
        if (typeof v === 'number' && Number.isFinite(v)) (out[clave][fecha] ??= {})[concepto] = dato(v, `cache:${corta}`, hoy);
      }
    }
  }
  return Object.keys(out.anual).length || Object.keys(out.trimestral).length ? out : null;
}

// Une dos orígenes de Yahoo (misma fecha de cierre exacta): vale el primero para un concepto repetido
export function unirYahoo(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  const out = { fuente: 'yahoo', obtenido: a.obtenido < b.obtenido ? a.obtenido : b.obtenido, moneda: a.moneda ?? b.moneda, anual: {}, trimestral: {} };
  for (const clave of ['anual', 'trimestral']) {
    for (const src of [a, b]) for (const [f, items] of Object.entries(src[clave])) out[clave][f] = { ...items, ...(out[clave][f] ?? {}) };
  }
  return out;
}

// ---------- red ----------
const limite = limitador(Number(process.env.CONTABLE_YAHOO_PER_MIN || 40));
let auth = null;
async function autenticar(fetchFn) {
  if (auth && Date.now() - auth.t < 3600e3) return auth;
  const r = await pedir('https://fc.yahoo.com', { fetchFn, tipo: 'crudo', headers: { 'User-Agent': UA }, timeout: 10000, reintentos: 0 });
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Yahoo no ha entregado cookie de sesión');
  const crumb = (await pedir('https://query1.finance.yahoo.com/v1/test/getcrumb', { fetchFn, tipo: 'texto', headers: { 'User-Agent': UA, Cookie: cookie }, timeout: 10000 })).trim();
  if (!crumb || crumb.length > 40 || crumb.includes('<')) throw new Error('Yahoo no ha entregado un crumb válido');
  auth = { cookie, crumb, t: Date.now() };
  return auth;
}
export function urlTimeseries(simbolo, conceptos, { crumb = '', ahora = Date.now() } = {}) {
  const nombres = [...new Set(conceptos.flatMap((c) => YAHOO[c] ?? []))];
  const tipos = nombres.flatMap((n) => [`annual${n}`, `quarterly${n}`]).join(',');
  const p1 = Math.floor(ahora / 1000 - 7 * 365 * 86400), p2 = Math.floor(ahora / 1000 + 86400);
  return `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(simbolo)}?type=${tipos}&merge=false&padTimeSeries=false&period1=${p1}&period2=${p2}${crumb ? `&crumb=${encodeURIComponent(crumb)}` : ''}`;
}
// Descarga SOLO los conceptos indicados (los que la caché del repositorio no tiene)
export async function descargarYahoo(simbolo, { conceptos = Object.keys(YAHOO), fetchFn = fetch } = {}) {
  await limite();
  for (let intento = 0; intento < 2; intento++) {
    let crumb = '', headers = { 'User-Agent': UA };
    try { const a = await autenticar(fetchFn); crumb = a.crumb; headers = { ...headers, Cookie: a.cookie }; } catch { /* a veces funciona sin crumb */ }
    try {
      const data = await pedir(urlTimeseries(simbolo, conceptos, { crumb }), { fetchFn, headers, timeout: 20000 });
      const r = normalizarTimeseries(data?.timeseries?.result, { conceptos });
      if (!Object.keys(r.anual).length && !Object.keys(r.trimestral).length) throw new Error('Yahoo no tiene cuentas de este valor');
      return r;
    } catch (e) {
      if ((e.status === 401 || e.status === 403) && intento === 0) { auth = null; continue; }
      throw e;
    }
  }
}
