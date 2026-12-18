#!/usr/bin/env node
// Diagnóstico de qué tipos devuelve realmente Yahoo para unos valores (para corregir nombres de concepto). Solo lectura; resumen como anotación.
// Uso: node contable/herramientas/diagnostico-yahoo.mjs SIM [SIM...]
import { pedir } from '../src/fuentes/red.js';
import { urlTimeseries, YAHOO } from '../src/fuentes/yahoo.js';
const UA = 'Mozilla/5.0';
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
let headers = { 'User-Agent': UA }, crumb = '';
try {
  const r = await pedir('https://fc.yahoo.com', { tipo: 'crudo', headers, timeout: 10000, reintentos: 0 });
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  crumb = (await pedir('https://query1.finance.yahoo.com/v1/test/getcrumb', { tipo: 'texto', headers: { ...headers, Cookie: cookie }, timeout: 10000 })).trim();
  headers = { ...headers, Cookie: cookie };
} catch (e) { console.log(`::warning::sin crumb: ${e.message}`); }
const EXTRA = ['TotalRevenue', 'OperatingRevenue', 'Revenue', 'DilutedEPS', 'BasicEPS', 'DilutedAverageShares', 'BasicAverageShares', 'GrossProfit', 'EBITDA', 'PretaxIncome', 'TotalEquityGrossMinorityInterest', 'MinorityInterest', 'CommercialPaper', 'LeaseLiabilities', 'CapitalLeaseObligations'];
const L = [];
for (const s of process.argv.slice(2)) {
  for (const [modo, tipos] of [['peticion-grande', null], ['solo-ingresos-eps', EXTRA]]) {
    let url;
    if (tipos) {
      const p1 = Math.floor(Date.now() / 1000 - 7 * 365 * 86400), p2 = Math.floor(Date.now() / 1000 + 86400);
      url = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(s)}?type=${tipos.flatMap((n) => [`annual${n}`, `quarterly${n}`]).join(',')}&merge=false&padTimeSeries=false&period1=${p1}&period2=${p2}${crumb ? `&crumb=${encodeURIComponent(crumb)}` : ''}`;
    } else url = urlTimeseries(s, Object.keys(YAHOO), { crumb });
    try {
      const j = await pedir(url, { headers, timeout: 25000 });
      const res = j?.timeseries?.result ?? [];
      const filas = res.map((r) => { const t = r?.meta?.type?.[0]; const a = Array.isArray(r[t]) ? r[t] : []; return a.length ? `${t}:${a.length}[${a[0]?.asOfDate}=${a[0]?.reportedValue?.raw}]` : `${t}:vacio`; });
      const pedidos = decodeURIComponent((url.match(/type=([^&]+)/) ?? [])[1] ?? '').split(',');
      const sin = pedidos.filter((t) => !res.some((r) => r?.meta?.type?.[0] === t && Array.isArray(r[t]) && r[t].length));
      L.push(`#### ${s} ${modo}: url=${url.length} car; tipos pedidos=${pedidos.length}; con datos=${pedidos.length - sin.length}`, 'CON DATOS: ' + filas.filter((f) => !f.endsWith('vacio')).filter((f) => /Revenue|EPS|AverageShares|GrossProfit|EBITDA|Pretax|Minority|Commercial|Lease/.test(f) || tipos).join(' '), 'SIN DATOS (anuales): ' + sin.filter((t) => t.startsWith('annual')).join(','));
    } catch (e) { L.push(`#### ${s} ${modo}: ERROR ${e.message}`); }
  }
}
console.log(`::notice title=diagnostico yahoo::${esc(L.join('\n'))}`);
