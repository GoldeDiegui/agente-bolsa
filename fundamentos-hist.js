// Fundamentales históricos "punto a punto" de la SEC (gratis, sin clave): para cada fecha, solo lo que la empresa YA había publicado ese día.
//   https://www.sec.gov/files/company_tickers.json                      → símbolo → CIK
//   https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json       → todas las cifras XBRL con su fecha de presentación («filed»)
// Cada cifra lleva la fecha en que se presentó el informe (10-K / 10-Q), así que se puede reconstruir qué sabía el mercado en cualquier día
// del pasado sin mirar al futuro (si una cifra se corrigió más tarde, antes de esa fecha vale la versión antigua).
// Solo empresas de EE. UU. que presentan a la SEC (el IBEX no tiene equivalente gratuito).
//
// De cada empresa se obtienen «instantáneas» (una por cada informe): suma de los últimos 4 trimestres (TTM) de ingresos, beneficio neto,
// resultado operativo, beneficio bruto, flujo de caja operativo, inversiones en inmovilizado y BPA; el TTM de un año antes (para el crecimiento);
// y el balance (patrimonio, activos, pasivos, deuda). Las cifras por acción se ajustan a la base actual de acciones con los splits.
// La SEC exige identificarse con nombre y correo de contacto («Nombre correo»); sin eso responde 403. Se puede sustituir con la variable SEC_USER_AGENT.
export const SEC_UA = process.env.SEC_USER_AGENT || 'AgenteBolsa-Proyecto-Educativo goldediegui@users.noreply.github.com';
const UA = SEC_UA;
const DAY = 86400e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ descarga ----
async function secJson(url, { retries = 4 } = {}) {
  for (let a = 0; a <= retries; a++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) throw new Error('HTTP ' + res.status);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) { if (a === retries) throw e; await sleep(1500 * (a + 1) ** 2); }
  }
}
export async function tickerToCik() {
  let j;
  try { j = await secJson('https://www.sec.gov/files/company_tickers.json'); }
  catch (e) { throw new Error('SEC ticker→CIK: ' + e.message + ' (¿identificación SEC_USER_AGENT rechazada?)'); }
  const map = new Map();
  for (const v of Object.values(j ?? {})) { const t = String(v.ticker).toUpperCase(); map.set(t, String(v.cik_str).padStart(10, '0')); map.set(t.replace(/-/g, '.'), String(v.cik_str).padStart(10, '0')); map.set(t.replace(/\./g, '-'), String(v.cik_str).padStart(10, '0')); }
  return map;
}

// Etiquetas XBRL por métrica, de más a menos preferida (las empresas cambiaron de etiqueta en 2018 con la norma de ingresos)
export const TAGS = {
  rev: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax'],
  ni: ['NetIncomeLoss', 'ProfitLoss'], op: ['OperatingIncomeLoss'], gp: ['GrossProfit'],
  ocf: ['NetCashProvidedByUsedInOperatingActivities'], capex: ['PaymentsToAcquirePropertyPlantAndEquipment'],
  eps: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted', 'EarningsPerShareBasic'],
  shares: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfSharesOutstandingBasic'],
  equity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  assets: ['Assets'], liab: ['Liabilities'], debt: ['LongTermDebtNoncurrent', 'LongTermDebt'],
};
const INSTANT = new Set(['equity', 'assets', 'liab', 'debt']);
const PER_SHARE = { eps: -1, shares: +1 }; // eps se divide por los splits posteriores; las acciones se multiplican
const dayOf = (s) => Math.floor(Date.parse(s + 'T12:00:00Z') / DAY);

// Reduce el JSON enorme de companyfacts a lo necesario: { metric: [{ s, e, v, f, p }] } (días enteros; p = prioridad de la etiqueta)
export function extractFacts(json) {
  const g = json?.facts?.['us-gaap'];
  if (!g) return null;
  const out = {};
  for (const [metric, tags] of Object.entries(TAGS)) {
    const list = [];
    tags.forEach((tag, p) => {
      const units = g[tag]?.units; if (!units) return;
      const arr = units[metric === 'eps' ? 'USD/shares' : metric === 'shares' ? 'shares' : 'USD']; if (!arr) return;
      for (const x of arr) {
        if (!/^10-[KQ]/.test(x.form ?? '') || typeof x.val !== 'number' || !x.end || !x.filed) continue;
        const e = dayOf(x.end), f = dayOf(x.filed);
        if (INSTANT.has(metric)) list.push({ e, v: x.val, f, p });
        else if (x.start) list.push({ s: dayOf(x.start), e, v: x.val, f, p });
      }
    });
    if (list.length) out[metric] = list;
  }
  return out.ni || out.rev ? out : null;
}

// ---------------------------------------------------------- cálculo TTM ----
const dur = (f) => f.e - f.s;
// Suma de los últimos 4 trimestres con las cifras (ya sin duplicados) disponibles: si el último periodo es anual, ese valor; si no,
// último anual + acumulado del año en curso − acumulado del mismo periodo del año anterior. Devuelve { v, e } o null.
export function ttm(facts, maxEnd = Infinity) {
  const fs = facts.filter((f) => f.e <= maxEnd);
  if (!fs.length) return null;
  let E = -Infinity; for (const f of fs) if (f.e > E) E = f.e;
  const last = fs.filter((f) => f.e >= E - 3);
  const ann = last.find((f) => dur(f) >= 340 && dur(f) <= 390);
  if (ann) return { v: ann.v, e: ann.e };
  const cur = last.filter((f) => dur(f) >= 60 && dur(f) <= 290).sort((a, b) => dur(b) - dur(a))[0];
  if (!cur) return null;
  const A = fs.find((f) => dur(f) >= 340 && dur(f) <= 390 && Math.abs(f.e - (cur.s - 1)) <= 10);
  const P = fs.find((f) => Math.abs(dur(f) - dur(cur)) <= 12 && Math.abs(f.e - (cur.e - 365)) <= 14);
  if (!A || !P) return null;
  return { v: A.v + cur.v - P.v, e: cur.e };
}
const latestInstant = (facts) => { let b = null; for (const f of facts) if (!b || f.e > b.e) b = f; return b; };

// Instantáneas de una empresa: una por cada día en que presentó un informe. splits = [{ day, ratio }] (ratio 2 = 2 por 1)
export function buildSnapshots(facts, splits = []) {
  const splitAfter = (day) => splits.filter((x) => x.day > day).reduce((a, x) => a * x.ratio, 1);
  const metrics = Object.keys(facts);
  const sorted = Object.fromEntries(metrics.map((m) => [m, [...facts[m]].sort((a, b) => a.f - b.f || b.p - a.p)]));
  const ptr = Object.fromEntries(metrics.map((m) => [m, 0]));
  const maps = Object.fromEntries(metrics.map((m) => [m, new Map()]));
  const days = [...new Set(metrics.flatMap((m) => facts[m].map((x) => x.f)))].sort((a, b) => a - b);
  const snaps = [];
  for (const day of days) {
    for (const m of metrics) {
      const arr = sorted[m], mp = maps[m];
      while (ptr[m] < arr.length && arr[ptr[m]].f <= day) {
        const x = arr[ptr[m]++], key = INSTANT.has(m) ? x.e : x.s + '|' + x.e;
        const old = mp.get(key);
        if (old && old.f === x.f && old.p < x.p) continue; // misma presentación: manda la etiqueta preferida
        const adj = PER_SHARE[m] ? (PER_SHARE[m] < 0 ? 1 / splitAfter(x.f) : splitAfter(x.f)) : 1;
        mp.set(key, { ...x, v: x.v * adj });
      }
    }
    const L = (m) => (maps[m] ? [...maps[m].values()] : []);
    const T = (m, maxEnd) => (maps[m] ? ttm(L(m), maxEnd) : null);
    const rev = T('rev'), ni = T('ni');
    const ref = rev ?? ni;
    if (!ref) continue;
    const prevEnd = ref.e - 340;
    const revP = T('rev', prevEnd), niP = T('ni', prevEnd), epsP = T('eps', prevEnd);
    const op = T('op'), gp = T('gp'), ocf = T('ocf'), capex = T('capex'), eps = T('eps');
    const sh = maps.shares ? latestInstant([...maps.shares.values()].map((x) => ({ ...x, e: x.e }))) : null;
    const inst = (m) => (maps[m] ? latestInstant(L(m)) : null);
    const eq = inst('equity'), as = inst('assets'), li = inst('liab'), de = inst('debt');
    snaps.push({
      day, end: ref.e,
      revTtm: rev?.v ?? null, revPrev: revP?.v ?? null, niTtm: ni?.v ?? null, niPrev: niP?.v ?? null,
      opTtm: op?.v ?? null, gpTtm: gp?.v ?? null, ocfTtm: ocf?.v ?? null, capexTtm: capex?.v ?? null,
      epsTtm: eps?.v ?? null, epsPrev: epsP?.v ?? null, sharesAdj: sh?.v ?? null,
      equity: eq?.v ?? null, assets: as?.v ?? null, liab: li?.v ?? (as && eq ? as.v - eq.v : null), debt: de?.v ?? null,
    });
  }
  return snaps;
}

// Factores en una fecha: instantánea vigente + precio (ajustado por splits, como el de Yahoo). «Más es mejor» en todos.
export const FACTORS = [
  { key: 'earningsYield', label: 'Rentabilidad por beneficio (BPA / precio)', comp: 'valuation' },
  { key: 'salesYield', label: 'Ingresos por acción / precio', comp: 'valuation' },
  { key: 'fcfYield', label: 'Flujo de caja libre por acción / precio', comp: 'valuation' },
  { key: 'revGrowth', label: 'Crecimiento de ingresos (12 meses)', comp: 'growth' },
  { key: 'epsGrowth', label: 'Crecimiento del beneficio por acción', comp: 'growth' },
  { key: 'netMargin', label: 'Margen neto', comp: 'quality' },
  { key: 'opMargin', label: 'Margen operativo', comp: 'quality' },
  { key: 'grossMargin', label: 'Margen bruto', comp: 'quality' },
  { key: 'roe', label: 'Rentabilidad sobre patrimonio (ROE)', comp: 'quality' },
  { key: 'roa', label: 'Rentabilidad sobre activos (ROA)', comp: 'quality' },
  { key: 'lowLeverage', label: 'Bajo endeudamiento (pasivos / activos)', comp: 'quality' },
];
const ok = (v) => typeof v === 'number' && Number.isFinite(v);
export function factorsAt(s, price) {
  const o = {};
  if (!(price > 0)) return o;
  if (ok(s.epsTtm)) o.earningsYield = s.epsTtm / price;
  if (ok(s.revTtm) && ok(s.sharesAdj) && s.sharesAdj > 0) o.salesYield = s.revTtm / s.sharesAdj / price;
  if (ok(s.ocfTtm) && ok(s.capexTtm) && ok(s.sharesAdj) && s.sharesAdj > 0) o.fcfYield = (s.ocfTtm - Math.abs(s.capexTtm)) / s.sharesAdj / price;
  if (ok(s.revTtm) && ok(s.revPrev) && s.revPrev > 0 && s.revTtm >= 0) o.revGrowth = s.revTtm / s.revPrev - 1;
  if (ok(s.epsTtm) && ok(s.epsPrev) && s.epsPrev > 0 && s.epsTtm > 0) o.epsGrowth = s.epsTtm / s.epsPrev - 1;
  else if (ok(s.niTtm) && ok(s.niPrev) && s.niPrev > 0 && s.niTtm > 0) o.epsGrowth = s.niTtm / s.niPrev - 1;
  if (ok(s.revTtm) && s.revTtm > 0) {
    if (ok(s.niTtm)) o.netMargin = s.niTtm / s.revTtm;
    if (ok(s.opTtm)) o.opMargin = s.opTtm / s.revTtm;
    if (ok(s.gpTtm)) o.grossMargin = s.gpTtm / s.revTtm;
  }
  if (ok(s.niTtm) && ok(s.equity) && s.equity > 0) o.roe = s.niTtm / s.equity;
  if (ok(s.niTtm) && ok(s.assets) && s.assets > 0) o.roa = s.niTtm / s.assets;
  if (ok(s.liab) && ok(s.assets) && s.assets > 0) o.lowLeverage = -(s.liab / s.assets);
  return o;
}

// ---------------------------------------------------------- orquestación ----
// Descarga y reduce las cifras de una lista de símbolos. Devuelve { symbol: snapshots[] } y cuántos no se pudieron obtener.
export async function downloadSnapshots(symbols, splitsBy = {}, { concurrency = 4, log = () => {} } = {}) {
  const cik = await tickerToCik();
  const out = {}; let i = 0, ok_ = 0, none = 0, fail = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < symbols.length) {
      const sym = symbols[i++], c = cik.get(sym.toUpperCase());
      if (!c) { none++; continue; }
      try {
        await sleep(110); // la SEC permite 10 peticiones por segundo
        const facts = extractFacts(await secJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${c}.json`));
        if (!facts) { none++; continue; }
        const snaps = buildSnapshots(facts, splitsBy[sym] ?? []);
        if (snaps.length >= 6) { out[sym] = snaps; ok_++; } else none++;
      } catch { fail++; }
    }
  }));
  log(`SEC: ${ok_} empresas con fundamentales históricos, ${none} sin datos (no presentan a la SEC o sin cifras), ${fail} con error`);
  return { snapshots: out, ok: ok_, none, fail };
}
