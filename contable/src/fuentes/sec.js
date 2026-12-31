// Fuente oficial para EE. UU.: SEC EDGAR «companyfacts» (XBRL, gratis, sin clave).
//   https://www.sec.gov/files/company_tickers.json                 ticker → CIK
//   https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json  todas las cifras XBRL de una empresa con su fecha de presentación
// Aquí se usan los datos «vigentes» (la versión más reciente presentada de cada cifra), no «punto a punto» como en fundamentos-hist.js,
// y se detectan las cifras que la empresa reexpresó después. El parser es PURO (recibe el JSON, devuelve periodos) y se prueba sin red.
// La SEC exige identificarse (nombre y correo): variable SEC_USER_AGENT (en GitHub, el secreto del mismo nombre).
import { ESTADOS, diasEntre, sumarDias } from '../modelo.js';
import { pedir, limitador } from './red.js';

export const SEC_UA = process.env.SEC_USER_AGENT || 'AgenteBolsa-Contable-Educativo goldediegui@users.noreply.github.com';
const FORMULARIOS = /^(10-[KQ]|20-F|40-F)(\/A)?$/;

// tipo: flujo (con periodo inicio-fin) o saldo (a fecha). derivable: si el trimestre puede obtenerse por diferencia de acumulados (no vale para cifras por acción).
export const TAGS = Object.freeze({
  ingresos: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax'], mayorEntre: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues'] },
  costeVentas: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'] },
  beneficioBruto: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['GrossProfit'] },
  resultadoOperativo: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['OperatingIncomeLoss'] },
  amortizaciones: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['DepreciationDepletionAndAmortization', 'DepreciationAndAmortization', 'DepreciationAmortizationAndAccretionNet'] },
  antesImpuestos: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'] },
  impuestos: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['IncomeTaxExpenseBenefit'] },
  gastosFinancieros: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['InterestExpense', 'InterestExpenseDebt'] },
  beneficioNeto: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['NetIncomeLoss', 'ProfitLoss'] },
  flujoOperativo: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['NetCashProvidedByUsedInOperatingActivities'] },
  capex: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'] },
  deterioros: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['AssetImpairmentCharges', 'GoodwillImpairmentLoss', 'ImpairmentOfLongLivedAssetsHeldForUse'] },
  bpa: { tipo: 'flujo', unidad: 'USD/shares', derivable: false, tags: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted', 'EarningsPerShareBasic'] },
  accionesMedias: { tipo: 'flujo', unidad: 'shares', derivable: false, tags: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfSharesOutstandingBasic'] },
  activos: { tipo: 'saldo', unidad: 'USD', tags: ['Assets'] },
  activosCorrientes: { tipo: 'saldo', unidad: 'USD', tags: ['AssetsCurrent'] },
  pasivos: { tipo: 'saldo', unidad: 'USD', tags: ['Liabilities'] },
  pasivosCorrientes: { tipo: 'saldo', unidad: 'USD', tags: ['LiabilitiesCurrent'] },
  // patrimonio atribuible a la matriz; solo si la empresa no informa esa etiqueta se usa la del total (queda anotada en `tag`). El total y los minoritarios van aparte.
  patrimonio: { tipo: 'saldo', unidad: 'USD', tags: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'] },
  patrimonioTotal: { tipo: 'saldo', unidad: 'USD', tags: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'] },
  minoritarios: { tipo: 'saldo', unidad: 'USD', tags: ['MinorityInterest'] },
  // «mezzanine»: participaciones rescatables que no son pasivo ni patrimonio; forman parte de la identidad activos = pasivos + patrimonio total + patrimonio temporal (SPG: 233 M$)
  patrimonioTemporal: { tipo: 'saldo', unidad: 'USD', tags: ['TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests', 'TemporaryEquityCarryingAmountAttributableToParent', 'RedeemableNoncontrollingInterestEquityCarryingAmount', 'RedeemableNoncontrollingInterestEquityCommonCarryingAmount', 'RedeemableNoncontrollingInterestEquityFairValue'] },
  efectivo: { tipo: 'saldo', unidad: 'USD', tags: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'] },
  efectivoEInversiones: { tipo: 'saldo', unidad: 'USD', tags: ['CashCashEquivalentsAndShortTermInvestments'] },
  // DebtCurrent (us-gaap) YA incluye las deudas a corto plazo y los vencimientos corrientes de la deuda a largo plazo; por eso va primero.
  // Las etiquetas «...AndCapitalLeaseObligations» (p. ej. Coca-Cola) incluyen arrendamientos financieros; solo se usan si no existe la etiqueta de deuda pura.
  inversionesCortoPlazo: { tipo: 'saldo', unidad: 'USD', tags: ['MarketableSecuritiesCurrent', 'ShortTermInvestments', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'] },
  deudaCorriente: { tipo: 'saldo', unidad: 'USD', tags: ['DebtCurrent', 'LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'] },
  deudaLargoPlazo: { tipo: 'saldo', unidad: 'USD', tags: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations'] },
  deudaCortoPlazoOtra: { tipo: 'saldo', unidad: 'USD', tags: ['ShortTermBorrowings', 'CommercialPaper'] },
  gastosNoFinancieros: { tipo: 'flujo', unidad: 'USD', derivable: true, tags: ['NoninterestExpense'] },
  inventarios: { tipo: 'saldo', unidad: 'USD', tags: ['InventoryNet'] },
  clientes: { tipo: 'saldo', unidad: 'USD', tags: ['AccountsReceivableNetCurrent'] },
  fondoComercio: { tipo: 'saldo', unidad: 'USD', tags: ['Goodwill'] },
  accionesCirculacion: { tipo: 'saldo', unidad: 'shares', tags: ['CommonStockSharesOutstanding'] },
});
// Conceptos en los que se vigila la reexpresión (las cifras por acción se excluyen: los splits las cambian sin que haya reexpresión)
const VIGILAR_REEXPRESION = new Set(['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'activos', 'patrimonio', 'pasivos', 'efectivo']);
const UMBRAL_REEXPRESION = 0.01;

const dur = (clave) => { const [s, e] = clave.split('|'); return diasEntre(s, e); };
const vigente = (vs) => vs.reduce((a, b) => (b.filed >= a.filed ? b : a));
const original = (vs) => vs.reduce((a, b) => (b.filed < a.filed ? b : a));

function recopilar(json) {
  const g = json?.facts?.['us-gaap'];
  if (!g) return null;
  const out = {};
  for (const [concepto, def] of Object.entries(TAGS)) {
    const mapa = new Map();
    def.tags.forEach((tag, p) => {
      const arr = g[tag]?.units?.[def.unidad];
      if (!Array.isArray(arr)) return;
      for (const x of arr) {
        if (!FORMULARIOS.test(x.form ?? '') || typeof x.val !== 'number' || !x.end || !x.filed) continue;
        if (def.tipo === 'flujo' && !x.start) continue;
        const clave = def.tipo === 'saldo' ? x.end : `${x.start}|${x.end}`;
        let e = mapa.get(clave);
        if (!e || p < e.p) { e = { p, tag, versiones: [] }; mapa.set(clave, e); }
        if (p === e.p) e.versiones.push({ val: x.val, filed: x.filed, form: x.form, accn: x.accn });
        // Etiquetas de ingresos que pueden ser una PARTE del total (MET: «ingresos de contratos con clientes» 2.436 M$ frente a «Revenues» 77.084 M$): gana la mayor
        else if (def.mayorEntre?.includes(tag) && def.mayorEntre.includes(e.tag)) {
          const nuevo = x.val;
          const actual = e.versiones.length ? vigente(e.versiones).val : -Infinity;
          if (nuevo > actual) { e = { p, tag, versiones: [{ val: x.val, filed: x.filed, form: x.form, accn: x.accn }] }; mapa.set(clave, e); }
        }
      }
    });
    if (mapa.size) out[concepto] = { def, mapa };
  }
  return out;
}

// JSON de companyfacts → { fuente, obtenido, moneda, anual: {fin: {concepto: dato}}, trimestral: {...}, reexpresiones: [...] } (o null si no hay us-gaap)
export function normalizarCompanyFacts(json, { obtenido } = {}) {
  const h = recopilar(json);
  if (!h) return null;
  const anual = {}, trimestral = {}, reexpresiones = [];
  const hoy = (obtenido ?? new Date().toISOString()).slice(0, 10);
  const orig = (e, v) => ({ v: v.val, estado: ESTADOS.VERIFICADO, fuente: 'sec', tag: e.tag, presentado: v.filed, form: v.form, ...(v.accn ? { accn: v.accn } : {}), obtenido: hoy });
  const poner = (dest, fin, concepto, d) => { ((dest[fin] ??= {})[concepto] = d); };
  let ultimoFin = '0000-00-00';

  for (const [concepto, { def, mapa }] of Object.entries(h)) {
    if (def.tipo === 'saldo') continue;
    const acum = new Map(); // inicio → { c1, c2, c3, c4 } acumulados del ejercicio
    for (const [clave, e] of mapa) {
      const [inicio, fin] = clave.split('|');
      const d = dur(clave), v = vigente(e.versiones);
      const reg = { fin, e, v };
      let cat = null;
      if (d >= 350 && d <= 380) { cat = 'c4'; poner(anual, fin, concepto, orig(e, v)); }
      else if (d >= 80 && d <= 100) { cat = 'c1'; poner(trimestral, fin, concepto, orig(e, v)); }
      else if (d >= 170 && d <= 195) cat = 'c2';
      else if (d >= 260 && d <= 285) cat = 'c3';
      if (fin > ultimoFin) ultimoFin = fin;
      if (cat && def.derivable) { const a = acum.get(inicio) ?? {}; a[cat] = reg; acum.set(inicio, a); }
      if (VIGILAR_REEXPRESION.has(concepto) && e.versiones.length > 1) {
        const o = original(e.versiones);
        if (o.filed !== v.filed && Math.abs(v.val - o.val) / Math.max(Math.abs(o.val), 1) > UMBRAL_REEXPRESION) {
          reexpresiones.push({ concepto, fin, original: { v: o.val, presentado: o.filed }, vigente: { v: v.val, presentado: v.filed }, difPct: +(((v.val - o.val) / Math.max(Math.abs(o.val), 1)) * 100).toFixed(1), tag: e.tag });
        }
      }
    }
    // trimestres que no se publican por separado (Q2, Q3 de flujos de caja; Q4 siempre) → por diferencia de acumulados
    for (const [, a] of acum) {
      const pares = [['c2', 'c1'], ['c3', 'c2'], ['c4', 'c3']];
      for (const [hoyC, antC] of pares) {
        const A = a[hoyC], B = a[antC];
        if (!A || !B) continue;
        if (Object.keys(trimestral).some((f) => trimestral[f][concepto] && Math.abs(diasEntre(f, A.fin)) <= 3)) continue;
        poner(trimestral, A.fin, concepto, {
          v: A.v.val - B.v.val, estado: ESTADOS.CALCULADO, confianza: 'alta', fuente: 'sec', tag: A.e.tag, formula: 'trimestre-por-diferencia',
          presentado: A.v.filed > B.v.filed ? A.v.filed : B.v.filed, obtenido: hoy,
        });
      }
    }
  }
  // saldos: se asignan a los periodos que ya existen (fecha de cierre exacta o a ±3 días)
  const asignar = (dest) => {
    for (const fin of Object.keys(dest)) {
      for (const [concepto, { def, mapa }] of Object.entries(h)) {
        if (def.tipo !== 'saldo') continue;
        let mejor = null;
        for (const [end, e] of mapa) { const dd = Math.abs(diasEntre(end, fin)); if (dd <= 3 && (!mejor || dd < mejor.dd)) mejor = { end, e, dd }; }
        if (!mejor) continue;
        const v = vigente(mejor.e.versiones);
        dest[fin][concepto] = orig(mejor.e, v);
        if (VIGILAR_REEXPRESION.has(concepto) && mejor.e.versiones.length > 1) {
          const o = original(mejor.e.versiones);
          if (o.filed !== v.filed && Math.abs(v.val - o.val) / Math.max(Math.abs(o.val), 1) > UMBRAL_REEXPRESION && !reexpresiones.some((r) => r.concepto === concepto && r.fin === mejor.end)) {
            reexpresiones.push({ concepto, fin: mejor.end, original: { v: o.val, presentado: o.filed }, vigente: { v: v.val, presentado: v.filed }, difPct: +(((v.val - o.val) / Math.max(Math.abs(o.val), 1)) * 100).toFixed(1), tag: mejor.e.tag });
          }
        }
      }
    }
  };
  asignar(anual); asignar(trimestral);
  const tieneFlujo = (items) => items.ingresos || items.beneficioNeto;
  const recortar = (dest, n) => Object.fromEntries(Object.keys(dest).filter((f) => tieneFlujo(dest[f])).sort().reverse().slice(0, n).map((f) => [f, dest[f]]));
  const corte = sumarDias(ultimoFin, -7 * 365);
  return {
    fuente: 'sec', obtenido: hoy, moneda: 'USD', entidad: json.entityName ?? null, cik: json.cik ?? null,
    anual: recortar(anual, 7), trimestral: recortar(trimestral, 14),
    reexpresiones: reexpresiones.filter((r) => r.fin >= corte).sort((a, b) => (a.fin < b.fin ? 1 : -1)).slice(0, 30),
  };
}

// ---------- red ----------
const limite = limitador(Number(process.env.SEC_PER_MIN || 300)); // la SEC permite 10 peticiones/s
const cab = { 'User-Agent': SEC_UA, Accept: 'application/json' };

export async function mapaTickerCik({ fetchFn = fetch } = {}) {
  await limite();
  const j = await pedir('https://www.sec.gov/files/company_tickers.json', { fetchFn, headers: cab });
  const mapa = new Map();
  for (const v of Object.values(j ?? {})) {
    const t = String(v.ticker).toUpperCase(), cik = String(v.cik_str).padStart(10, '0');
    mapa.set(t, cik); mapa.set(t.replace(/-/g, '.'), cik); mapa.set(t.replace(/\./g, '-'), cik);
  }
  // respaldo: el fichero «exchange» de la SEC incluye valores que company_tickers.json a veces omite (solo se AÑADEN tickers que faltan; si falla, no se pierde nada)
  try {
    await limite();
    const x = await pedir('https://www.sec.gov/files/company_tickers_exchange.json', { fetchFn, headers: cab });
    const campos = x?.fields ?? [], iT = campos.indexOf('ticker'), iC = campos.indexOf('cik');
    if (iT >= 0 && iC >= 0) for (const f of x.data ?? []) {
      const t = String(f[iT] ?? '').toUpperCase(), cik = String(f[iC]).padStart(10, '0');
      if (!t) continue;
      for (const k of [t, t.replace(/-/g, '.'), t.replace(/\./g, '-')]) if (!mapa.has(k)) mapa.set(k, cik);
    }
  } catch { /* el respaldo es opcional */ }
  return mapa;
}
export async function descargarCompanyFacts(cik, { fetchFn = fetch } = {}) {
  await limite();
  try { return await pedir(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, { fetchFn, headers: cab, timeout: 90000 }); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
