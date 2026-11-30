// Tesis de inversión del agente: cada posición abierta nace con una tesis escrita (qué espera, qué indicadores la sostienen, si compra caro o barato,
// qué riesgos ve) y se evalúa de forma continua: rentabilidad a 1, 3, 6 y 12 meses frente al mercado, máxima caída, motivo de venta y, sobre todo,
// si el resultado fue habilidad o suerte. Se guarda dentro de la entrada del diario (journal.js), así que viaja con el estado, las copias y las carteras.
//
// Cómo se separa suerte de habilidad:
//   · Resultado: alfa = rentabilidad − beta × rentabilidad del índice de su mercado (lo que habría dado «estar en el mercado»). Se compara con el ruido propio
//     del valor (volatilidad residual × √tiempo): z = alfa / ruido. |z| < 1 → el resultado cabe en el azar.
//   · Proceso: lista de comprobaciones sobre cómo se decidió (tesis atractiva, valoración no cara, mercado favorable, sin resultados inminentes, stop definido,
//     salida por regla). Un buen resultado con mal proceso es «posible suerte»; un mal resultado con buen proceso, «mala suerte o riesgo asumido».
//   · Aprendizaje: por criterio (qué componente sostenía la compra, régimen, valoración…) se mide el alfa medio y su significación, y solo se llama
//     «funciona» o «no funciona» con muestra suficiente (≥ 8 operaciones y |t| ≥ 1,5).
import { getQuote } from './market.js';
import { analyze } from './analysis.js';
import { getFundamentals } from './fundamentals.js';
import { getSeries, getIndexSeries, getTech } from './technicals.js';
import { stopFor, takeProfitFor, regimeFor } from './volatility.js';
import { stressInfo } from './macro.js';
import { M, weights } from './mandato.js';

const DAY = 86400e3;
export const HORIZONS = [['1m', 30], ['3m', 91], ['6m', 182], ['12m', 365]];
const NAMES = { valuation: 'Valoración', growth: 'Crecimiento', quality: 'Calidad', analysts: 'Analistas', earnings: 'Resultados', revisions: 'Revisiones', sentiment: 'Noticias', momentum: 'Momentum', insiders: 'Directivos', shorts: 'Posición corta' };
const r = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const sd = (a) => { const m = avg(a); return a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) : null; };
const pct = (v) => `${v > 0 ? '+' : ''}${String(r(v)).replace('.', ',')} %`;
const refIndex = (market) => (market === 'IBEX 35' ? 'IBEX 35' : 'S&P 500');

// ---- series ----
function priceAt(series, day) {
  if (!series?.d?.length || series.d[0] > day) return null;
  let i = -1; for (let k = 0; k < series.d.length; k++) { if (series.d[k] <= day) i = k; else break; }
  return i < 0 ? null : { i, px: series.c[i], day: series.d[i] };
}
const lastDay = (series) => (series?.d?.length ? series.d[series.d.length - 1] : null);
const lastClose = (series) => (series?.c?.length ? series.c[series.c.length - 1] : null);

// Beta frente al índice de su mercado y ruido propio (desviación típica diaria del residuo, en %), con el último año de cierres
export function betaOf(symbol, market) {
  const s = getSeries(symbol), ix = getIndexSeries(refIndex(market));
  if (!s || !ix) return null;
  const im = new Map(ix.d.map((d, i) => [d, ix.c[i]]));
  const xs = [], ys = [];
  for (let k = 1; k < s.d.length; k++) {
    const a = im.get(s.d[k]), b = im.get(s.d[k - 1]);
    if (a > 0 && b > 0 && s.c[k - 1] > 0) { xs.push(a / b - 1); ys.push(s.c[k] / s.c[k - 1] - 1); }
  }
  if (xs.length < 120) return null;
  const mx = avg(xs), my = avg(ys);
  let cov = 0, vr = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vr += (xs[k] - mx) ** 2; }
  if (!(vr > 0)) return null;
  const beta = cov / vr, alpha = my - beta * mx;
  const res = ys.map((y, k) => y - alpha - beta * xs[k]);
  return { beta: r(Math.max(-1, Math.min(3, beta)), 2), idioVol: r(sd(res) * 100, 3), n: xs.length };
}

// ---- tesis de entrada ----
const RISK_CATS = [[/PER|PEG|EV\/EBITDA|Precio\/ventas|mediana|PER no aplicable|sobrevalor/i, 'valoración'], [/deuda|solvencia|liquidez|apalanc/i, 'balance'], [/crecimiento|Ingresos|beneficio no crece|beneficio por acci/i, 'crecimiento'], [/posici[oó]n corta/i, 'posición corta'], [/RSI|sobrecomprada|media de 200|bajista/i, 'técnico'], [/analistas|objetivo de analistas/i, 'analistas'], [/titular|noticia/i, 'noticias'], [/Resultados trimestrales/i, 'resultados']];
const riskCat = (text) => RISK_CATS.find(([re]) => re.test(text))?.[1] ?? 'otros';
const valAssess = (v) => (v == null ? 'sin dato' : v >= 60 ? 'barata' : v >= 45 ? 'razonable' : 'exigente');

export function buildEntryThesis(order, q, { approx = false } = {}) {
  const market = q?.market ?? null;
  let a = null; try { a = analyze(order.symbol); } catch { /* sin análisis */ }
  const f = (() => { try { return getFundamentals(order.symbol)?.m ?? null; } catch { return null; } })();
  const reg = regimeFor(market), st = stressInfo();
  const stop = stopFor(order.symbol), tp = takeProfitFor(order.symbol);
  const scores = a?.scores ? Object.fromEntries(Object.entries(a.scores).filter(([, v]) => v != null)) : null;
  const w = weights();
  // indicadores que sostienen la compra: los componentes con más puntos por encima de 50 (ponderados)
  const drivers = scores ? Object.entries(scores).map(([k, s]) => ({ key: k, name: NAMES[k] ?? k, score: s, edge: (s - 50) * (w[k] ?? 0) })).filter((d) => d.score >= 60).sort((x, y) => y.edge - x.edge).slice(0, 3).map(({ key, name, score }) => ({ key, name, score })) : [];
  const signals = (a?.reasons ?? []).filter((x) => x.type === 'pos').map((x) => x.short ?? x.text).slice(0, 4);
  const negs = (a?.reasons ?? []).filter((x) => x.type === 'neg');
  const risks = [];
  const add = (cat, text) => { if (!risks.some((x) => x.cat === cat)) risks.push({ cat, text }); };
  for (const x of negs.slice(0, 4)) add(riskCat(x.text), x.short ?? x.text);
  if (a?.eventRisk || (a?.nextEarnings && (a.nextEarnings - Date.now()) / DAY <= 14 && (a.nextEarnings - Date.now()) / DAY >= -0.5)) add('resultados', 'Presenta resultados en menos de 14 días');
  if ((a?.redFlags ?? 0) > 0) add('noticias', `${a.redFlags} titular(es) con posible riesgo grave`);
  if (reg && reg.state !== 'alcista') add('mercado', `Mercado en régimen «${reg.state}»`);
  if (st && st.level !== 'normal') add('mercado', `Tensión ${st.level} en el mercado (VIX ${st.vix ?? '–'})`);
  if (scores?.shorts != null && scores.shorts <= 40) add('posición corta', 'Posición corta elevada');
  if (scores?.valuation != null && scores.valuation < 45) add('valoración', `Valoración exigente (${scores.valuation}/100)`);
  const vol = stop.atrPct;
  if (vol != null && vol >= 3.5) add('volatilidad', `Volatilidad diaria alta (ATR ${String(vol).replace('.', ',')} %)`);
  const bt = betaOf(order.symbol, market);
  const tech = (() => { try { return getTech(order.symbol); } catch { return null; } })();
  const names = drivers.map((d) => d.name.toLowerCase());
  const th = {
    v: 1, partial: approx || !scores, created: Date.now(),
    claim: approx || !scores
      ? `Compra reconstruida a partir del motivo de la orden (${String(order.reason ?? '').slice(0, 140)}); no se guardó la tesis completa.`
      : `Espero que ${q?.name ?? order.symbol} supere al ${refIndex(market)} en unos 6 meses${names.length ? `, sostenido por ${names.join(', ')}` : ''}; la entrada es ${valAssess(scores.valuation)} en valoración y asumo un riesgo máximo del ${Math.abs(stop.stopPct)} % con objetivo de +${tp} %.`,
    expect: { horizonDays: 182, targetPct: tp, stopPct: stop.stopPct, beatIndex: true },
    drivers, signals, indicators: scores,
    valuation: { score: scores?.valuation ?? null, verdict: a?.verdict ?? null, assess: valAssess(scores?.valuation ?? null), pe: r(f?.pe, 1), peg: r(f?.peg, 2), evEbitda: r(f?.evEbitda, 1), ps: r(f?.ps, 1) },
    risks, catalysts: (a?.catalysts ?? []).slice(0, 3).map((c) => c.text),
    context: { regime: reg?.state ?? null, stress: st?.level ?? null, vix: st?.vix ?? null, sector: q?.sector ?? null, score: a?.score ?? null, confidence: a?.confidence ?? null, eventRisk: Boolean(a?.eventRisk), momentumPct: tech?.pctMom ?? null, offHigh: tech?.offHigh ?? null, atrPct: vol },
    beta: bt?.beta ?? null, idioVol: bt?.idioVol ?? null,
    idx0: { sp: lastClose(getIndexSeries('S&P 500')), ibex: lastClose(getIndexSeries('IBEX 35')) },
    checkpoints: {}, health: null, evalu: null, exit: null,
  };
  return th;
}

// Las entradas anteriores a este módulo (o reconstruidas) reciben una tesis parcial a partir de lo que guardó el diario
export function ensureThesis(t) {
  if (t.thesis) return t.thesis;
  const e = t.entry ?? {};
  const w = weights();
  const scores = e.scores ?? null;
  const drivers = scores ? Object.entries(scores).map(([k, s]) => ({ key: k, name: NAMES[k] ?? k, score: s, edge: (s - 50) * (w[k] ?? 0) })).filter((d) => d.score >= 60).sort((x, y) => y.edge - x.edge).slice(0, 3).map(({ key, name, score }) => ({ key, name, score })) : [];
  const risks = [];
  if (e.regime && e.regime !== 'alcista') risks.push({ cat: 'mercado', text: `Mercado en régimen «${e.regime}»` });
  if (e.stress && e.stress !== 'normal') risks.push({ cat: 'mercado', text: `Tensión ${e.stress} en el mercado` });
  if (scores?.valuation != null && scores.valuation < 45) risks.push({ cat: 'valoración', text: `Valoración exigente (${scores.valuation}/100)` });
  const bt = betaOf(t.symbol, t.market);
  const openDay = Math.floor(t.openT / DAY);
  const ix = (m) => { const s = getIndexSeries(m), p = priceAt(s, openDay); return p ? p.px : null; };
  t.thesis = {
    v: 1, partial: true, created: Date.now(), backfilled: true,
    claim: `Tesis reconstruida: compra con ${e.score ?? '–'}/100${drivers.length ? `, apoyada en ${drivers.map((d) => d.name.toLowerCase()).join(', ')}` : ''} (${String(e.reason ?? '').slice(0, 120)}).`,
    expect: { horizonDays: 182, targetPct: e.targetPct ?? null, stopPct: e.stopPct ?? null, beatIndex: true },
    drivers, signals: [], indicators: scores,
    valuation: { score: scores?.valuation ?? null, verdict: e.verdict ?? null, assess: valAssess(scores?.valuation ?? null), pe: null, peg: null, evEbitda: null, ps: null },
    risks, catalysts: [],
    context: { regime: e.regime ?? null, stress: e.stress ?? null, vix: e.vix ?? null, sector: t.sector ?? null, score: e.score ?? null, confidence: e.confidence ?? null, eventRisk: false, momentumPct: null, offHigh: null, atrPct: null },
    beta: bt?.beta ?? null, idioVol: bt?.idioVol ?? null, idx0: { sp: ix('S&P 500'), ibex: ix('IBEX 35') },
    checkpoints: {}, health: null, evalu: null, exit: null,
  };
  return t.thesis;
}

// ---- seguimiento: 1, 3, 6 y 12 meses ----
const idxRet = (th, market, day, closeNow = false) => {
  const key = refIndex(market) === 'IBEX 35' ? 'ibex' : 'sp';
  const s = getIndexSeries(refIndex(market)), base = th.idx0?.[key];
  const end = closeNow ? lastClose(s) : priceAt(s, day)?.px;
  return base > 0 && end > 0 ? (end / base - 1) * 100 : null;
};
const spRet = (th, day, closeNow = false) => {
  const s = getIndexSeries('S&P 500'), base = th.idx0?.sp;
  const end = closeNow ? lastClose(s) : priceAt(s, day)?.px;
  return base > 0 && end > 0 ? (end / base - 1) * 100 : null;
};
// caída máxima (de pico a valle) y peor momento frente a la entrada, entre dos días
function pathStats(series, entryPx, fromDay, toDay) {
  if (!series?.d?.length || series.d[0] > fromDay) return { mdd: null, mae: null };
  let peak = entryPx, mdd = 0, mae = 0;
  for (let k = 0; k < series.d.length; k++) {
    if (series.d[k] < fromDay || series.d[k] > toDay) continue;
    const c = series.c[k];
    peak = Math.max(peak, c); mdd = Math.min(mdd, (c / peak - 1) * 100); mae = Math.min(mae, (c / entryPx - 1) * 100);
  }
  return { mdd: r(mdd, 1), mae: r(mae, 1) };
}

export function updateCheckpoints(t, now = Date.now()) {
  const th = ensureThesis(t);
  const s = getSeries(t.symbol);
  if (!s || !(t.entry?.price > 0)) return 0;
  const openDay = Math.floor(t.openT / DAY), sLast = lastDay(s);
  let n = 0;
  for (const [h, days] of HORIZONS) {
    if (th.checkpoints[h] || now < t.openT + days * DAY) continue;
    const endDay = openDay + days;
    if (sLast == null || sLast < endDay - 4) continue; // aún no hay datos hasta esa fecha
    const p = priceAt(s, endDay);
    if (!p) continue;
    const ret = (p.px / t.entry.price - 1) * 100;
    const ref = idxRet(th, t.market, endDay), sp = spRet(th, endDay);
    const beta = th.beta ?? 1;
    const alphaBeta = ref != null ? ret - beta * ref : null;
    const z = alphaBeta != null && th.idioVol > 0 ? alphaBeta / (th.idioVol * Math.sqrt(days * 252 / 365)) : null;
    const ps = pathStats(s, t.entry.price, openDay, endDay);
    th.checkpoints[h] = { day: endDay, retPct: r(ret, 1), spPct: r(sp, 1), refPct: r(ref, 1), alphaPct: ref != null ? r(ret - ref, 1) : null, alphaBetaPct: r(alphaBeta, 1), z: r(z, 1), mddPct: ps.mdd, maePct: ps.mae, afterExit: Boolean(t.closeT && t.closeT < t.openT + days * DAY), rec: now };
    n++;
  }
  return n;
}

// ---- salud de la tesis mientras la posición está abierta ----
export function updateHealth(t) {
  const th = ensureThesis(t);
  if (t.status !== 'open') return null;
  let a = null; try { a = analyze(t.symbol); } catch { /* */ }
  const notes = [];
  const e = t.entry ?? {};
  const dScore = a?.score != null && e.score != null ? a.score - e.score : null;
  let weak = 0;
  for (const d of th.drivers ?? []) { const now = a?.scores?.[d.key]; if (now != null && now <= d.score - 10) { weak++; notes.push(`${d.name} baja de ${d.score} a ${now}`); } }
  if (dScore != null && dScore <= -8) notes.push(`La puntuación baja de ${e.score} a ${a.score}`);
  const reg = regimeFor(t.market);
  if (reg?.state === 'bajista' && th.context?.regime !== 'bajista') notes.push('El mercado ha pasado a régimen bajista');
  if ((a?.redFlags ?? 0) > 0) notes.push(`${a.redFlags} titular(es) de riesgo grave`);
  const px = getQuote(t.symbol)?.price, pnl = px && e.price ? (px / e.price - 1) * 100 : null;
  const stop = th.expect?.stopPct;
  if (pnl != null && stop != null && pnl <= stop * 0.6) notes.push(`Pérdida de ${pct(pnl)}, cerca del stop (${stop} %)`);
  let status = 'intacta';
  if (a?.verdict === 'Evitar' || (dScore != null && dScore <= -20)) status = 'rota';
  else if ((dScore != null && dScore <= -10) || weak >= 2 || (a?.redFlags ?? 0) > 0 || (pnl != null && stop != null && pnl <= stop * 0.6)) status = 'debilitada';
  th.health = { status, notes: notes.slice(0, 4), dScore, score: a?.score ?? null, verdict: a?.verdict ?? null, t: Date.now() };
  return th.health;
}

// ---- tesis de venta ----
export function buildExitThesis(t, last, label) {
  const th = ensureThesis(t);
  let a = null; try { a = analyze(t.symbol); } catch { /* */ }
  const e = t.entry ?? {};
  const changes = [];
  if (a?.score != null && e.score != null) changes.push(`Puntuación ${e.score} → ${a.score}`);
  const worse = (th.drivers ?? []).map((d) => ({ d, now: a?.scores?.[d.key] })).filter((x) => x.now != null && x.now <= x.d.score - 8);
  for (const x of worse.slice(0, 2)) changes.push(`${x.d.name} ${x.d.score} → ${x.now}`);
  const reg = regimeFor(t.market)?.state;
  if (reg && reg !== (th.context?.regime ?? 'alcista')) changes.push(`Régimen de mercado: ${th.context?.regime ?? '–'} → ${reg}`);
  const held = (t.closeT - t.openT) / DAY;
  const exp = th.expect ?? {};
  const target = exp.targetPct != null && t.retPct != null ? (t.retPct >= exp.targetPct ? 'alcanzó el objetivo' : t.retPct <= (exp.stopPct ?? -99) ? 'tocó el límite de pérdida' : `quedó a medio camino (${pct(t.retPct)} frente a +${exp.targetPct} % previsto)`) : null;
  // ¿el problema que acabó con la tesis estaba entre los riesgos identificados?
  const refHold = idxRet(th, t.market, Math.floor(t.closeT / DAY));
  const cat = { stop: refHold != null && refHold <= -3 ? 'mercado' : null, thesis: worse[0] ? (worse[0].d.key === 'valuation' ? 'valoración' : worse[0].d.key === 'growth' ? 'crecimiento' : 'otros') : 'otros', overvalued: 'valoración', risk: 'noticias', rotation: null, target: null, rebalance: null, mandate: null, manual: null }[last.kind];
  const anticipated = cat ? (th.risks ?? []).some((x) => x.cat === cat) : null;
  return {
    t: t.closeT, kind: last.kind, label, reason: String(last.reason ?? '').slice(0, 200), heldDays: r(held, 0), changes, outcomeVsPlan: target,
    problem: cat, anticipated,
    text: `Vendo por ${label.toLowerCase()} tras ${Math.round(held)} día(s): ${changes.length ? changes.join('; ') : 'sin cambios relevantes en los indicadores'}${target ? `; la posición ${target}` : ''}${cat && anticipated != null ? `; ${anticipated ? 'el riesgo ya estaba identificado al comprar' : 'no se había identificado este riesgo al comprar'} (${cat})` : ''}.`,
  };
}
// ¿Salió bien? Se mide con lo que hizo el precio 5 y 20 sesiones después de vender
export function exitJudgement(t) {
  const d20 = t.post?.d20, k = t.exit?.kind;
  if (d20 == null || !k) return { verdict: 'Pendiente', basis: 'Aún no hay 20 sesiones posteriores a la venta.' };
  const stopLike = k === 'stop';
  const hi = stopLike ? 5 : 8, lo = stopLike ? 2 : 3;
  if (d20 >= hi) return { verdict: 'Prematura', basis: `El precio subió ${pct(d20)} en las 20 sesiones siguientes.` };
  if (d20 <= lo) return { verdict: 'Acertada', basis: `El precio ${d20 <= 0 ? 'cayó' : 'apenas subió'} (${pct(d20)}) en las 20 sesiones siguientes.` };
  return { verdict: 'Neutra', basis: `El precio se movió ${pct(d20)} tras vender.` };
}

// ---- evaluación: proceso y resultado ----
export function processChecks(t) {
  const th = t.thesis, e = t.entry ?? {}, c = th?.context ?? {};
  if (!th || th.partial && !e.scores) return null;
  const hasScores = e.score != null;
  const L = [];
  const chk = (id, text, ok) => { if (ok != null) L.push({ id, text, ok }); };
  chk('tesis', `Entró con una tesis atractiva (≥ ${M.compras.convictionFloorScore}/100)`, hasScores ? e.score >= M.compras.convictionFloorScore : null);
  chk('valoracion', 'No compró cara (valoración ≥ 45/100)', th.valuation?.score != null ? th.valuation.score >= 45 : null);
  chk('mercado', 'Mercado favorable al entrar (tendencia alcista y sin tensión)', c.regime != null ? c.regime === 'alcista' && (c.stress == null || c.stress === 'normal') : null);
  chk('resultados', 'Sin resultados trimestrales inminentes', c.score != null ? !c.eventRisk : null);
  chk('riesgo', 'Entró con stop y objetivo definidos', th.expect?.stopPct != null ? true : false);
  if (t.status === 'closed' && t.exit) {
    const stopHit = t.exit.kind === 'stop';
    const worst = th.expect?.stopPct != null && t.retPct != null ? t.retPct >= th.expect.stopPct * 1.6 : null;
    chk('salida', 'Salió por una regla (no manual) y sin pérdida mayor de la prevista', t.exit.kind !== 'manual' && (!stopHit || worst !== false));
  }
  return L;
}
export function evaluate(t, now = Date.now()) {
  const th = ensureThesis(t);
  const end = t.status === 'closed' ? t.closeT : now;
  const days = (end - t.openT) / DAY;
  if (days < 5 || !(t.entry?.price > 0)) return { state: 'pendiente', days: r(days, 1) };
  const s = getSeries(t.symbol);
  let ret = t.status === 'closed' ? t.retPct : (() => { const px = getQuote(t.symbol)?.price; return px ? (px / t.entry.price - 1) * 100 : null; })();
  if (ret == null) return { state: 'pendiente', days: r(days, 1) };
  const endDay = Math.floor(end / DAY);
  const ref = idxRet(th, t.market, endDay, t.status === 'open'), sp = spRet(th, endDay, t.status === 'open');
  const beta = th.beta ?? 1;
  const alphaBeta = ref != null ? ret - beta * ref : null;
  const z = alphaBeta != null && th.idioVol > 0 ? alphaBeta / (th.idioVol * Math.sqrt(Math.max(days, 1) * 252 / 365)) : null;
  const ps = pathStats(s, t.entry.price, Math.floor(t.openT / DAY), endDay);
  const stop = th.expect?.stopPct;
  const mae = ps.mae ?? t.mae ?? null;
  const risk = mae == null || stop == null ? null : mae <= stop * 1.25 ? 'excesivo' : mae <= stop * 0.6 ? 'alto' : 'dentro de lo previsto';
  const checks = processChecks(t);
  const proc = checks && checks.length >= 3 ? Math.round((checks.filter((x) => x.ok).length / checks.length) * 100) : null;
  const good = alphaBeta != null ? alphaBeta > 0 : null;
  let category = null;
  if (proc != null && good != null) category = proc >= 75 ? (good ? 'Acierto con buen proceso' : 'Mala suerte o riesgo asumido') : (good ? 'Posible suerte' : 'Error de proceso');
  const noise = z != null ? Math.abs(z) < 1 : null;
  return {
    state: t.status === 'closed' ? 'cerrada' : 'abierta', days: r(days, 1), retPct: r(ret, 1), spPct: r(sp, 1), refPct: r(ref, 1), alphaPct: ref != null ? r(ret - ref, 1) : null,
    alphaBetaPct: r(alphaBeta, 1), z: r(z, 1), noise, mddPct: ps.mdd, maePct: mae, risk, processPct: proc, checks, category,
    exitJudgement: t.status === 'closed' ? exitJudgement(t) : null,
  };
}

// ---- aprendizaje por criterio y habilidad global ----
const MIN_N = 8;
function criteriaOf(t) {
  const th = t.thesis, c = th?.context ?? {}, sc = th?.indicators ?? null, tags = [];
  if (!sc) return tags;
  for (const d of (th.drivers ?? []).slice(0, 2)) tags.push(['Se apoyó en ' + d.name.toLowerCase(), 'driver']);
  if (c.score != null) tags.push([c.score >= 75 ? 'Puntuación ≥ 75' : c.score >= M.compras.convictionFloorScore ? `Puntuación ${M.compras.convictionFloorScore}–74` : `Puntuación < ${M.compras.convictionFloorScore}`, 'score']);
  if (c.regime) tags.push([c.regime === 'alcista' ? 'Mercado alcista al comprar' : 'Mercado no alcista al comprar', 'mercado']);
  if (sc.valuation != null) tags.push([sc.valuation >= 60 ? 'Valoración barata (≥ 60)' : sc.valuation >= 45 ? 'Valoración razonable' : 'Valoración exigente (< 45)', 'valoracion']);
  if (sc.momentum != null) tags.push([sc.momentum >= 70 ? 'Momentum alto (≥ 70)' : sc.momentum <= 45 ? 'Momentum bajo (≤ 45)' : 'Momentum medio', 'momentum']);
  if (sc.insiders != null && sc.insiders >= 65) tags.push(['Compras de directivos', 'insiders']);
  if (sc.shorts != null && sc.shorts <= 40) tags.push(['Posición corta alta', 'shorts']);
  if ((th.risks ?? []).some((x) => x.cat === 'resultados')) tags.push(['Resultados cerca de la compra', 'resultados']);
  return tags;
}
function stat(vals) {
  const n = vals.length, m = avg(vals), s = sd(vals);
  const t = n >= 3 && s > 1e-9 ? m / (s / Math.sqrt(n)) : null;
  return { n, meanAlpha: r(m, 2), hitPct: n ? Math.round((vals.filter((v) => v > 0).length / n) * 100) : null, t: r(t, 1) };
}
export function learn(trades) {
  const ev = trades.map((t) => ({ t, e: t.thesis?.evalu })).filter((x) => x.e && x.e.alphaBetaPct != null);
  const all = stat(ev.map((x) => x.e.alphaBetaPct));
  const skill = { ...all, minN: MIN_N, verdict: all.n < MIN_N ? 'Muestra insuficiente' : all.t >= 2 ? 'Habilidad probable' : all.t <= -2 ? 'Por debajo del azar' : 'Indistinguible del azar' };
  skill.text = all.n < MIN_N
    ? `Con ${all.n} operación(es) evaluable(s) todavía no se puede distinguir habilidad de suerte (hacen falta ${MIN_N}).`
    : `Alfa medio ${pct(all.meanAlpha)} sobre ${all.n} operaciones (acierta el ${all.hitPct} %, t = ${String(all.t).replace('.', ',')}): ${skill.verdict.toLowerCase()}.`;
  const by = new Map();
  for (const { t, e } of ev) for (const [tag, group] of criteriaOf(t)) { const k = tag; (by.get(k) ?? by.set(k, { tag: k, group, v: [] }).get(k)).v.push(e.alphaBetaPct); }
  const criteria = [...by.values()].map((g) => { const st = stat(g.v); return { tag: g.tag, group: g.group, ...st, verdict: st.n < MIN_N ? 'pocos datos' : st.t >= 1.5 && st.meanAlpha > 0 ? 'funciona' : st.t <= -1.5 && st.meanAlpha < 0 ? 'no funciona' : 'neutral' }; }).sort((a, b) => b.n - a.n || (b.meanAlpha ?? 0) - (a.meanAlpha ?? 0));
  const matrix = {};
  for (const { e } of ev) if (e.category) matrix[e.category] = (matrix[e.category] ?? 0) + 1;
  const exits = trades.filter((t) => t.status === 'closed' && t.thesis?.evalu?.exitJudgement && t.thesis.evalu.exitJudgement.verdict !== 'Pendiente');
  const exitStats = { n: exits.length, acertadas: exits.filter((t) => t.thesis.evalu.exitJudgement.verdict === 'Acertada').length, prematuras: exits.filter((t) => t.thesis.evalu.exitJudgement.verdict === 'Prematura').length };
  const risked = trades.filter((t) => t.status === 'closed' && t.thesis?.exit?.anticipated != null);
  const antic = { n: risked.length, anticipados: risked.filter((t) => t.thesis.exit.anticipated).length };
  const attention = {
    works: criteria.filter((c) => c.verdict === 'funciona').slice(0, 3).map((c) => `${c.tag}: alfa medio ${pct(c.meanAlpha)} (n = ${c.n})`),
    fails: criteria.filter((c) => c.verdict === 'no funciona').slice(0, 3).map((c) => `${c.tag}: alfa medio ${pct(c.meanAlpha)} (n = ${c.n})`),
  };
  return { skill, criteria, matrix, exitStats, antic, attention, evaluated: ev.length, minN: MIN_N };
}

// ---- actualización continua (una vez por ciclo) ----
export function refreshThesis(journal, now = Date.now()) {
  let cps = 0, healthChanges = 0;
  for (const t of journal) {
    if (t.status === 'closed' && t.thesis?.complete) continue;
    const th = ensureThesis(t);
    if (t.status === 'open') { const before = th.health?.status; updateHealth(t); if (before && before !== th.health?.status) healthChanges++; }
    cps += updateCheckpoints(t, now);
    th.evalu = evaluate(t, now);
    // una tesis cerrada con los cuatro hitos medidos y la salida juzgada ya no cambia
    if (t.status === 'closed' && HORIZONS.every(([h]) => th.checkpoints[h]) && th.evalu?.exitJudgement?.verdict !== 'Pendiente') th.complete = true;
  }
  return { checkpoints: cps, healthChanges };
}
// Valores cerrados cuyo precio hay que seguir descargando para medir los hitos pendientes (un año desde la compra)
export const thesisSymbols = (journal, now = Date.now()) => [...new Set(journal.filter((t) => t.status === 'closed' && !t.thesis?.complete && now - t.openT < 380 * DAY).map((t) => t.symbol))];

export function thesisView(t) {
  const th = t.thesis; if (!th) return null;
  return {
    claim: th.claim, partial: th.partial, backfilled: th.backfilled ?? false, expect: th.expect, drivers: th.drivers, signals: th.signals, indicators: th.indicators,
    valuation: th.valuation, risks: th.risks, catalysts: th.catalysts, context: th.context, beta: th.beta, idioVol: th.idioVol,
    checkpoints: th.checkpoints, health: th.health, exit: th.exit, evalu: th.evalu,
  };
}
export function thesisReport(journal) {
  const view = (t) => ({ id: t.id, symbol: t.symbol, name: t.name, status: t.status, openT: t.openT, closeT: t.closeT, entryPrice: r(t.entry?.price, 2), retPct: t.retPct ?? null, thesis: thesisView(t) });
  const open = journal.filter((t) => t.status === 'open').map(view).reverse();
  const closed = journal.filter((t) => t.status === 'closed').slice(-40).map(view).reverse();
  return { open, closed, learning: learn(journal), horizons: HORIZONS.map(([h, d]) => ({ h, days: d })) };
}
