// Fixtures sintéticas con la forma de las APIs reales (SEC companyfacts, Yahoo timeseries, caché del repositorio). No son datos reales.
const dias = (n, d0) => new Date(Date.parse(d0) + n * 86400e3).toISOString().slice(0, 10);

// Empresa SEC con 5 ejercicios (cierre 31-dic) y trimestres Q1-Q3 sueltos; Q4 sale por diferencia.
export function companyFactsSintetico({ ingresos0 = 1000, crecimiento = 0.1, margenOp = 0.2, restate = false } = {}) {
  const usd = {}, add = (tag, unidad, x) => { ((usd[tag] ??= { units: {} }).units[unidad] ??= []).push(x); };
  const anios = [2019, 2020, 2021, 2022, 2023];
  anios.forEach((a, i) => {
    const ing = ingresos0 * (1 + crecimiento) ** i, op = ing * margenOp, ni = op * 0.75;
    const f = `${a + 1}-02-15`, ini = `${a}-01-01`, fin = `${a}-12-31`;
    const flujo = (tag, v, form = '10-K', filed = f) => add(tag, 'USD', { start: ini, end: fin, val: v, form, filed, fp: 'FY' });
    const saldo = (tag, v) => add(tag, 'USD', { end: fin, val: v, form: '10-K', filed: f });
    flujo('Revenues', ing); flujo('OperatingIncomeLoss', op); flujo('NetIncomeLoss', ni); flujo('NetCashProvidedByUsedInOperatingActivities', ni * 1.2);
    flujo('PaymentsToAcquirePropertyPlantAndEquipment', ing * 0.05); flujo('DepreciationDepletionAndAmortization', ing * 0.04); flujo('InterestExpense', ing * 0.01);
    flujo('IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', op * 0.95); flujo('IncomeTaxExpenseBenefit', op * 0.95 * 0.2);
    add('EarningsPerShareDiluted', 'USD/shares', { start: ini, end: fin, val: ni / 100, form: '10-K', filed: f });
    add('WeightedAverageNumberOfDilutedSharesOutstanding', 'shares', { start: ini, end: fin, val: 100, form: '10-K', filed: f });
    saldo('Assets', ing * 1.5); saldo('Liabilities', ing * 0.8); saldo('StockholdersEquity', ing * 0.7); saldo('AssetsCurrent', ing * 0.5); saldo('LiabilitiesCurrent', ing * 0.3);
    saldo('CashAndCashEquivalentsAtCarryingValue', ing * 0.2); saldo('LongTermDebtNoncurrent', ing * 0.3); saldo('LongTermDebtCurrent', ing * 0.05);
    saldo('InventoryNet', ing * 0.1); saldo('AccountsReceivableNetCurrent', ing * 0.12);
    if (restate && a === 2023) flujo('Revenues', ing * 1.05, '10-K/A', '2024-09-01');
    // trimestres Q1..Q3 del último año y del anterior: ingresos y beneficio
    if (a >= 2022) {
      let acum = 0;
      for (let q = 1; q <= 3; q++) {
        const qIni = `${a}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`, qFin = dias(-1, `${a}-${String(q * 3 + 1).padStart(2, '0')}-01`);
        const v = ing / 4; acum += v;
        add('Revenues', 'USD', { start: qIni, end: qFin, val: v, form: '10-Q', filed: dias(35, qFin), fp: `Q${q}` });
        add('NetIncomeLoss', 'USD', { start: qIni, end: qFin, val: ni / 4, form: '10-Q', filed: dias(35, qFin), fp: `Q${q}` });
        add('OperatingIncomeLoss', 'USD', { start: qIni, end: qFin, val: op / 4, form: '10-Q', filed: dias(35, qFin), fp: `Q${q}` });
        if (q === 3) add('Revenues', 'USD', { start: ini, end: qFin, val: acum, form: '10-Q', filed: dias(35, qFin), fp: 'Q3' }); // acumulado 9 meses, como en un 10-Q real
        add('Assets', 'USD', { end: qFin, val: ing * 1.5, form: '10-Q', filed: dias(35, qFin) });
      }
    }
  });
  return { cik: 1, entityName: 'Sintetica Inc', facts: { 'us-gaap': usd } };
}

// Respuesta de Yahoo timeseries con ingresos y beneficio neto anuales
export function yahooSintetico(simbolo = 'SYN.MC', { moneda = 'EUR' } = {}) {
  const serie = (type, vals) => ({ meta: { symbol: [simbolo], type: [type] }, timestamp: [], [type]: vals.map(([d, v]) => ({ asOfDate: d, currencyCode: moneda, reportedValue: { raw: v } })) });
  const f = [['2020-12-31', 800], ['2021-12-31', 900], ['2022-12-31', 1000], ['2023-12-31', 1100]];
  return [
    serie('annualTotalRevenue', f), serie('annualNetIncome', f.map(([d, v]) => [d, v * 0.1])), serie('annualOperatingIncome', f.map(([d, v]) => [d, v * 0.15])),
    serie('annualTotalAssets', f.map(([d, v]) => [d, v * 2])), serie('annualStockholdersEquity', f.map(([d, v]) => [d, v * 0.8])), serie('annualOperatingCashFlow', f.map(([d, v]) => [d, v * 0.14])),
  ];
}

// Entrada de la caché de cuentas del repositorio
export const cacheRepoSintetica = () => ({ fetchedAt: Date.parse('2024-03-01T00:00:00Z'), currency: 'EUR', a: { '2023-12-31': { rev: 1100, ni: 110, ocf: 150 }, '2022-12-31': { rev: 1000, ni: 100 } }, q: {} });

export const metaIndustrial = { simbolo: 'SYN', nombre: 'Sintetica Inc', mercado: 'S&P 500', sector: 'Tecnología', perfil: 'industrial', tasaLegal: 0.21, moneda: 'USD' };
export const metaIbex = { simbolo: 'SYN.MC', nombre: 'Sintetica SA', mercado: 'IBEX 35', sector: 'Industria', perfil: 'industrial', tasaLegal: 0.25, moneda: 'EUR' };
export const AHORA = Date.parse('2024-03-10T00:00:00Z');
