#!/usr/bin/env node
// Diagnóstico Yahoo (solo lectura): valores anuales más recientes de tipos concretos (deuda, arrendamientos, patrimonio, CAPEX, bancos).
// Uso: node contable/herramientas/diagnostico-yahoo-valores.mjs [--bancos] SIM [SIM...]
import { pedir } from '../src/fuentes/red.js';
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const args = process.argv.slice(2);
const bancos = args.includes('--bancos');
const simbolos = args.filter((a) => !a.startsWith('--'));
const GENERAL = ['TotalDebt', 'CurrentDebt', 'LongTermDebt', 'CurrentDebtAndCapitalLeaseObligation', 'LongTermDebtAndCapitalLeaseObligation', 'CapitalLeaseObligations', 'CurrentCapitalLeaseObligation', 'LongTermCapitalLeaseObligation', 'OtherCurrentBorrowings', 'CommercialPaper', 'NetDebt',
  'StockholdersEquity', 'TotalEquityGrossMinorityInterest', 'MinorityInterest', 'CommonStockEquity', 'TotalLiabilitiesNetMinorityInterest', 'TotalAssets',
  'OperatingCashFlow', 'CapitalExpenditure', 'PurchaseOfPPE', 'PurchaseOfIntangibles', 'NetPPEPurchaseAndSale', 'NetIntangiblesPurchaseAndSale', 'FreeCashFlow',
  'CashAndCashEquivalents', 'CashCashEquivalentsAndShortTermInvestments', 'OtherShortTermInvestments'];
const BANCOS = ['NetInterestIncome', 'InterestIncome', 'InterestExpense', 'NetLoan', 'GrossLoan', 'Loans', 'LoansAndLeases', 'Deposits', 'TotalDepositsAndOtherBorrowings', 'TangibleBookValue', 'Goodwill', 'GoodwillAndOtherIntangibleAssets', 'ProvisionForLoanLeaseAndOtherLosses', 'ProvisionForCreditLosses', 'AllowanceForLoanAndLeaseLosses', 'NonInterestExpense', 'TotalRevenue', 'OperatingRevenue', 'NonPerformingLoans', 'ShareIssued', 'OrdinarySharesNumber', 'NetIncomeCommonStockholders', 'NetIncome'];
const tipos = bancos ? BANCOS : GENERAL;
let headers = { 'User-Agent': 'Mozilla/5.0' }, crumb = '';
try {
  const r = await pedir('https://fc.yahoo.com', { tipo: 'crudo', headers, timeout: 10000, reintentos: 0 });
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  crumb = (await pedir('https://query1.finance.yahoo.com/v1/test/getcrumb', { tipo: 'texto', headers: { ...headers, Cookie: cookie }, timeout: 10000 })).trim();
  headers = { ...headers, Cookie: cookie };
} catch (e) { console.log(`::warning::sin crumb: ${e.message}`); }
for (const s of simbolos) {
  const L = [];
  const p1 = Math.floor(Date.now() / 1000 - 3 * 365 * 86400), p2 = Math.floor(Date.now() / 1000 + 86400);
  const url = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(s)}?type=${tipos.map((n) => `annual${n}`).join(',')}&merge=false&padTimeSeries=false&period1=${p1}&period2=${p2}${crumb ? `&crumb=${encodeURIComponent(crumb)}` : ''}`;
  try {
    const j = await pedir(url, { headers, timeout: 25000 });
    const res = j?.timeseries?.result ?? [];
    const con = [], sin = new Set(tipos.map((n) => `annual${n}`));
    for (const r of res) {
      const t = r?.meta?.type?.[0]; const a = Array.isArray(r[t]) ? r[t] : [];
      if (!a.length) continue;
      sin.delete(t);
      const u = a.slice(-2).map((x) => `${x.asOfDate}=${x.reportedValue?.raw}`).join(' | ');
      con.push(`${t.replace(/^annual/, '')}: ${u}${a[0].currencyCode ? ' ' + a[0].currencyCode : ''}`);
    }
    L.push(`${s} (${bancos ? 'bancos' : 'general'})`, ...con, 'SIN DATOS: ' + [...sin].map((t) => t.replace(/^annual/, '')).join(','));
  } catch (e) { L.push(`${s}: ERROR ${e.message}`); }
  console.log(`::notice title=yahoo ${s}::${esc(L.join('\n').slice(0, 3800))}`);
}
