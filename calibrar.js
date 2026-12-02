// Calibración histórica: estudia ~10 años de precios diarios (Yahoo, gratis) y decide, con criterios estrictos, qué ajustes respalda la evidencia.
//
//   node calibrar.js [--years 10] [--markets "S&P 500,IBEX 35"] [--max-symbols N] [--out-data calibracion.json] [--out-site calibracion.json]
//
// Qué se estudia (por mercado, con datos hasta el día anterior a cada decisión y rentabilidades FUTURAS a 20 sesiones respecto al índice):
//   1. Momentum: ¿rinden más los valores de mayor momentum 12-1 (quintiles)?                       → peso del momentum en la puntuación
//   2. Extensión: ¿rinden peor los valores muy alejados de su media de 50 sesiones (en ATR)?        → filtro «no comprar si está muy extendido»
//   3. Stop-loss: ¿qué múltiplo del ATR da mejor relación rentabilidad/riesgo, en AMBAS mitades?    → múltiplo del stop
//   4. Ruido: caída máxima típica de cada valor a 20 sesiones; si los stops saltan a menudo antes de un rebote, se usa como suelo del stop.
// Reglas anti-sobreajuste: un ajuste solo se propone si (a) la evidencia es significativa (t ≥ 2 con una observación por fecha, no por valor, para
// no contar dos veces lo mismo), (b) el signo coincide en las dos mitades del periodo, (c) el efecto es material, y (d) el parámetro cambia poco (valores
// acotados en evidencia.js). Si no se cumple, no hay ajuste y el gestor usa los valores del mandato.
import { freezeCalibration } from './experimento.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadDataset, indicators, regimeSeries, strategy, simulate, variantList } from './backtest.js';
import { UNIVERSE } from './market.js';
import { downloadSnapshots, factorsAt, FACTORS } from './fundamentos-hist.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HORIZON = 20, STEP = 5, T0 = 253;
const COST_BPS = { 'S&P 500': 10, 'IBEX 35': 25 };
const r1 = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1)); };
// Las rentabilidades a 20 sesiones medidas cada 5 se solapan: las observaciones no son independientes, así que el t se divide por √(20/5)
const OVERLAP = Math.sqrt(HORIZON / STEP);
const tstat = (a, ov = OVERLAP) => (a.length >= 12 && sd(a) > 1e-12 ? mean(a) / (sd(a) / Math.sqrt(a.length)) / ov : 0);
const quantile = (arr, q) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : null; };

// ------------------------------------------------------------------ panel ----
// Una observación por valor y fecha (cada STEP sesiones): características en la sesión s y resultado entre s+1 y s+1+HORIZON.
export function buildPanel(ds) {
  const n = ds.days.length, syms = Object.keys(ds.symbols);
  const obs = []; // { date, sym, mom, pct, ext, off, above, exc, mae }
  const dates = [];
  for (let s = T0; s + 1 + HORIZON < n; s += STEP) {
    const e = s + 1, x = e + HORIZON; // entrada al cierre siguiente
    const bFwd = ds.bench[x] / ds.bench[e] - 1;
    const rows = [];
    for (const sym of syms) {
      const S = ds.symbols[sym], I = ds.ind[sym];
      const c = S.c[s], mom = I.mom[s], atr = I.atr[s], s50 = I.sma50[s], s200 = I.sma200[s];
      if (!(c > 0) || !Number.isFinite(mom) || !Number.isFinite(atr) || !Number.isFinite(s50) || !S.has[e] || !S.has[x] || !(S.c[e] > 0)) continue;
      let hi = 0; for (let j = Math.max(0, s - 251); j <= s; j++) if (S.c[j] > hi) hi = S.c[j];
      let low = S.c[e]; for (let j = e + 1; j <= x; j++) if (S.l[j] < low) low = S.l[j];
      rows.push({ sym, mom, atr, ext: ((c / s50 - 1) * 100) / atr, off: (c / hi - 1) * 100, above: Number.isFinite(s200) ? c > s200 : null, fwd: S.c[x] / S.c[e] - 1, mae: (1 - low / S.c[e]) * 100 });
    }
    if (rows.length < 20) continue;
    const order = [...rows].sort((a, b) => a.mom - b.mom);
    order.forEach((r, i) => { r.pct = (i + 0.5) / order.length; });
    const mfwd = mean(rows.map((r) => r.fwd));
    for (const r of rows) { r.exc = (r.fwd - bFwd) * 100; r.exc0 = (r.fwd - mfwd) * 100; } // frente al índice y frente al universo ese día
    dates.push({ t: s, rows });
  }
  return dates;
}

// Estadística de un grupo: media de exceso POR FECHA y luego t entre fechas. `pick(r)` decide si la fila pertenece al grupo.
export function groupStats(dates, pick, key = 'exc0', ov = OVERLAP) {
  const series = [], ns = [];
  for (const d of dates) {
    const g = d.rows.filter(pick);
    if (g.length >= 3) { series.push(mean(g.map((r) => r[key]))); ns.push(g.length); } else { series.push(null); ns.push(0); }
  }
  const ok = series.filter((v) => v != null);
  const half = Math.floor(series.length / 2);
  const h = (a) => { const v = a.filter((x) => x != null); return v.length >= 6 ? mean(v) : null; };
  return { n: ns.reduce((a, b) => a + b, 0), dates: ok.length, excess: ok.length ? mean(ok) : null, t: ok.length ? tstat(ok, ov) : 0, hit: ok.length ? ok.filter((v) => v > 0).length / ok.length : null, h1: h(series.slice(0, half)), h2: h(series.slice(half)), series };
}
// Diferencia entre dos grupos por fecha (p. ej. quintil alto − quintil bajo)
function spreadStats(dates, pickA, pickB, key = 'exc0', ov = OVERLAP) {
  const series = [];
  for (const d of dates) {
    const a = d.rows.filter(pickA), b = d.rows.filter(pickB);
    series.push(a.length >= 3 && b.length >= 3 ? mean(a.map((r) => r[key])) - mean(b.map((r) => r[key])) : null);
  }
  const ok = series.filter((v) => v != null), half = Math.floor(series.length / 2);
  const h = (a) => { const v = a.filter((x) => x != null); return v.length >= 6 ? mean(v) : null; };
  return { excess: ok.length ? mean(ok) : null, t: ok.length ? tstat(ok, ov) : 0, h1: h(series.slice(0, half)), h2: h(series.slice(half)), dates: ok.length };
}
const bucketRow = (label, st) => ({ label, n: st.n, excess: r1(st.excess, 2), t: r1(st.t, 1), hit: st.hit == null ? null : Math.round(st.hit * 100), h1: r1(st.h1, 2), h2: r1(st.h2, 2) });

// -------------------------------------------------------------- hallazgos ----
export function studyFeatures(dates) {
  const evidence = {};
  const q = (lo, hi) => (r) => r.pct >= lo && r.pct < hi;
  evidence.mom = [[0, .2, 'Q1 (momentum más bajo)'], [.2, .4, 'Q2'], [.4, .6, 'Q3'], [.6, .8, 'Q4'], [.8, 1.01, 'Q5 (momentum más alto)']].map(([a, b, l]) => bucketRow(l, groupStats(dates, q(a, b))));
  const eb = [[-99, 0, 'bajo su media de 50'], [0, 1, '0–1 ATR'], [1, 2, '1–2 ATR'], [2, 3, '2–3 ATR'], [3, 4, '3–4 ATR'], [4, 6, '4–6 ATR'], [6, 999, 'más de 6 ATR']];
  evidence.ext = eb.map(([a, b, l]) => bucketRow(l, groupStats(dates, (r) => r.ext >= a && r.ext < b)));
  const ob = [[-3, 1, 'a menos del 3 % de su máximo'], [-10, -3, '3–10 % bajo máximo'], [-20, -10, '10–20 % bajo máximo'], [-999, -20, 'más del 20 % bajo máximo']];
  evidence.high = ob.map(([a, b, l]) => bucketRow(l, groupStats(dates, (r) => r.off >= a && r.off < b)));
  evidence.trend = [['Sobre su media de 200', (r) => r.above === true], ['Bajo su media de 200', (r) => r.above === false]].map(([l, f]) => bucketRow(l, groupStats(dates, f)));
  return evidence;
}

// Criterio común: significativo, mismo signo en las dos mitades y efecto material
const sameSign = (a, b) => a != null && b != null && a * b > 0;
export function decideMomentum(dates) {
  const sp = spreadStats(dates, (r) => r.pct >= 0.8, (r) => r.pct < 0.2);
  const note = `Q5 − Q1: ${r1(sp.excess, 2)} pp a 20 sesiones (t = ${r1(sp.t, 1)}; mitades ${r1(sp.h1, 2)} / ${r1(sp.h2, 2)}).`;
  if (sp.dates < 30) return { value: 1, why: 'Pocos datos para valorar el momentum. ' + note };
  if (sp.t >= 2 && sameSign(sp.h1, sp.h2) && sp.h1 > 0) return { value: 1.3, why: 'El momentum predice de forma significativa y estable: se refuerza su peso. ' + note };
  if (sp.t <= -2 && sameSign(sp.h1, sp.h2) && sp.h1 < 0) return { value: 0.5, why: 'El momentum ha rendido al revés de forma significativa y estable: se reduce su peso. ' + note };
  if (sp.t < 1 && sp.h1 != null && sp.h2 != null && (sp.h1 < 0 || sp.h2 < 0)) return { value: 0.75, why: 'El momentum no demuestra aportar y falla en alguna mitad: se reduce algo su peso. ' + note };
  return { value: 1, why: 'Evidencia insuficiente para cambiar el peso del momentum. ' + note };
}
export function decideExtension(dates) {
  let best = null;
  for (const th of [3, 4, 5, 6]) {
    const st = groupStats(dates, (r) => r.ext > th);
    if (st.n >= 300 && st.t <= -2 && st.excess <= -0.5 && sameSign(st.h1, st.h2) && st.h1 < 0) if (!best || st.t < best.t) best = { th, ...st };
  }
  if (!best) return { value: null, why: 'Los valores muy extendidos sobre su media de 50 sesiones no rinden peor de forma significativa y estable: no se filtra.' };
  return { value: best.th, why: `Los valores a más de ${best.th} ATR sobre su media de 50 rinden ${r1(best.excess, 2)} pp menos a 20 sesiones que el resto (t = ${r1(best.t, 1)}; mitades ${r1(best.h1, 2)} / ${r1(best.h2, 2)}; ${best.n} observaciones): no se compran.` };
}

// --------------------------------------------------- stop-loss (simulación) ----
function sharpeOf(eq, a, b) {
  const r = [];
  for (let t = a + 1; t < b; t++) if (Number.isFinite(eq[t]) && Number.isFinite(eq[t - 1]) && eq[t - 1] > 0) r.push(eq[t] / eq[t - 1] - 1);
  return r.length > 30 && sd(r) > 1e-9 ? (mean(r) / sd(r)) * Math.sqrt(252) : null;
}
const cagrOf = (eq, a, b) => (eq[a] > 0 && eq[b] > 0 && b > a ? (Math.pow(eq[b] / eq[a], 252 / (b - a)) - 1) * 100 : null);
export function decideStop(ds, market, defMult) {
  const n = ds.days.length, mid = Math.floor((T0 + n) / 2);
  const gestor = variantList(Object.keys(ds.symbols).length).find((v) => v.id === 'gestor');
  const rows = [];
  for (const mult of [...new Set([2.5, defMult, 4.5, 6])].sort((a, b) => a - b)) {
    const sim = simulate(ds, strategy({ ...gestor.over, costBps: COST_BPS[market] ?? 10, stop: { type: 'atr', atrMult: mult } }), { t0: T0 });
    const w = sim.closed.length && sim.stopExits.length ? sim.stopExits : [];
    rows.push({ mult, s1: sharpeOf(sim.equity, T0, mid), s2: sharpeOf(sim.equity, mid, n - 1), cagr: cagrOf(sim.equity, T0, n - 1), stops: w.length, closed: sim.closed.length });
  }
  const def = rows.find((r) => r.mult === defMult);
  let best = null;
  for (const r of rows) {
    if (r === def || r.s1 == null || r.s2 == null || def.s1 == null || def.s2 == null || r.cagr == null || def.cagr == null) continue;
    const gain = Math.min(r.s1 - def.s1, r.s2 - def.s2); // mejora en la PEOR de las dos mitades
    if (gain >= 0.25 && r.cagr >= def.cagr && (!best || gain > best.gain)) best = { ...r, gain };
  }
  const tab = rows.map((r) => ({ mult: r.mult, sharpe1: r1(r.s1, 2), sharpe2: r1(r.s2, 2), cagr: r1(r.cagr, 1), stops: r.stops }));
  if (!best) return { value: null, table: tab, why: `Ningún múltiplo del ATR mejora al actual (${defMult}) en las dos mitades del periodo: se mantiene.` };
  return { value: best.mult, table: tab, why: `El múltiplo ${best.mult} del ATR mejora el Sharpe respecto a ${defMult} en las dos mitades (al menos +${r1(best.gain, 2)}): se adopta.` };
}

// ------------------------------------------------------ ruido y rebotes ----
// Caída máxima típica (percentil 80) a 20 sesiones de cada valor, y % de stops que luego se recuperan.
export function noiseProfiles(dates, market) {
  const by = new Map();
  for (const d of dates) for (const r of d.rows) { if (!by.has(r.sym)) by.set(r.sym, []); by.get(r.sym).push(r.mae); }
  const out = {};
  for (const [sym, arr] of by) if (arr.length >= 60) out[sym] = { m: market, noise: r1(quantile(arr, 0.8), 1) };
  return out;
}
export function decideNoise(ds, market, stopMult) {
  const gestor = variantList(Object.keys(ds.symbols).length).find((v) => v.id === 'gestor');
  const sim = simulate(ds, strategy({ ...gestor.over, costBps: COST_BPS[market] ?? 10, stop: { type: 'atr', atrMult: stopMult } }), { t0: T0 });
  let rec = 0;
  for (const e of sim.stopExits) { const c = ds.symbols[e.sym].c, t2 = Math.min(c.length - 1, e.t + 20); if (e.t + 20 < c.length && c[t2] / e.px - 1 >= 0.05) rec++; }
  const tot = sim.stopExits.filter((e) => e.t + 20 < ds.days.length).length;
  const pct = tot ? (rec / tot) * 100 : null;
  if (tot >= 15 && pct >= 40) return { value: true, why: `El ${Math.round(pct)} % de los ${tot} stops saltó antes de un rebote de más del 5 %: el stop no bajará del ruido normal de cada valor.`, whipsawPct: Math.round(pct), stops: tot };
  return { value: false, why: tot >= 15 ? `Solo el ${Math.round(pct)} % de los ${tot} stops saltó antes de un rebote (umbral 40 %): el stop por volatilidad basta.` : 'Pocos stops para valorarlo.', whipsawPct: pct == null ? null : Math.round(pct), stops: tot };
}


// ------------------------------------------------- fundamentales históricos ----
// Horizonte de 63 sesiones (un trimestre) y fechas mensuales: los fundamentales actúan más despacio que el precio.
const HF = 63, STEPF = 21, OVERLAP_F = Math.sqrt(HF / STEPF), MAX_STALE_DAYS = 220;
const COMP_LABEL = { valuation: 'Valoración', growth: 'Crecimiento', quality: 'Calidad' };
const pctRank = (vals) => { const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]); const out = new Array(vals.length); idx.forEach(([, i], k) => { out[i] = (k + 0.5) / vals.length; }); return out; };

// Panel mensual: para cada fecha y valor, los factores con lo publicado hasta esa fecha y la rentabilidad futura a 63 sesiones.
export function buildFundPanel(ds, snapshots, sectorOf = {}) {
  const n = ds.days.length, syms = Object.keys(snapshots).filter((x) => ds.symbols[x]);
  const dates = [];
  for (let s = T0; s + 1 + HF < n; s += STEPF) {
    const e = s + 1, x = e + HF, today = ds.days[s];
    const rows = [];
    for (const sym of syms) {
      const S = ds.symbols[sym], c = S.c[s];
      if (!(c > 0) || !S.has[e] || !S.has[x] || !(S.c[e] > 0)) continue;
      const arr = snapshots[sym]; let snap = null;
      for (let k = arr.length - 1; k >= 0; k--) if (arr[k].day < today) { snap = arr[k]; break; } // solo lo ya presentado
      if (!snap || today - snap.day > MAX_STALE_DAYS) continue;
      const f = factorsAt(snap, c);
      if (!Object.keys(f).length) continue;
      rows.push({ sym, sector: sectorOf[sym] ?? '?', f, fwd: S.c[x] / S.c[e] - 1, p: {}, cp: {} });
    }
    if (rows.length < 40) continue;
    const mf = mean(rows.map((r) => r.fwd));
    for (const r of rows) r.exc0 = (r.fwd - mf) * 100;
    // percentil de cada factor: dentro de su sector si hay al menos 6 valores con dato, y si no frente a todo el mercado
    for (const F of FACTORS) {
      const have = rows.filter((r) => Number.isFinite(r.f[F.key]));
      if (have.length < 20) continue;
      const all = pctRank(have.map((r) => r.f[F.key])); have.forEach((r, i) => { r.p[F.key] = all[i]; });
      const bySec = new Map(); have.forEach((r) => { if (!bySec.has(r.sector)) bySec.set(r.sector, []); bySec.get(r.sector).push(r); });
      for (const grp of bySec.values()) if (grp.length >= 6) { const pr = pctRank(grp.map((r) => r.f[F.key])); grp.forEach((r, i) => { r.p[F.key] = pr[i]; }); }
    }
    // composición de cada bloque (valoración, crecimiento, calidad) = media de los percentiles de sus factores, vuelta a ordenar
    for (const comp of Object.keys(COMP_LABEL)) {
      const keys = FACTORS.filter((F) => F.comp === comp).map((F) => F.key);
      const have = rows.filter((r) => keys.some((k) => r.p[k] != null));
      if (have.length < 20) continue;
      const raw = have.map((r) => mean(keys.filter((k) => r.p[k] != null).map((k) => r.p[k])));
      const pr = pctRank(raw); have.forEach((r, i) => { r.cp[comp] = pr[i]; });
    }
    dates.push({ t: s, rows });
  }
  return dates;
}

// Peso de un bloque: solo se cambia si la evidencia es significativa y estable (más prudente que con el momentum: horizonte corto frente a la lentitud de los fundamentales)
export function decideComponent(dates, comp) {
  const sp = spreadStats(dates, (r) => r.cp[comp] >= 0.8, (r) => r.cp[comp] < 0.2, 'exc0', OVERLAP_F);
  const txt = `Mejor quintil − peor quintil: ${r1(sp.excess, 2)} pp a 63 sesiones (t = ${r1(sp.t, 1)}; mitades ${r1(sp.h1, 2)} / ${r1(sp.h2, 2)}; ${sp.dates} fechas).`;
  const base = { excess: r1(sp.excess, 2), t: r1(sp.t, 1), h1: r1(sp.h1, 2), h2: r1(sp.h2, 2), dates: sp.dates };
  if (sp.dates < 24) return { ...base, value: 1, why: 'Pocas fechas para valorar este bloque. ' + txt };
  if (sp.t >= 2.5 && sp.excess >= 0.5 && sameSign(sp.h1, sp.h2) && sp.h1 > 0) return { ...base, value: 1.25, why: `${COMP_LABEL[comp]} predice rentabilidad futura de forma significativa y estable: se refuerza su peso. ` + txt };
  if (sp.t <= -2.5 && sp.excess <= -0.5 && sameSign(sp.h1, sp.h2) && sp.h1 < 0) return { ...base, value: 0.6, why: `${COMP_LABEL[comp]} ha rendido al revés de forma significativa y estable: se reduce su peso. ` + txt };
  return { ...base, value: 1, why: `Evidencia insuficiente para cambiar el peso de ${COMP_LABEL[comp].toLowerCase()}. ` + txt };
}

export function calibrateFundamentals(ds, snapshots, meta = {}) {
  const sectorOf = Object.fromEntries(UNIVERSE.map((u) => [u.symbol, u.sector]));
  const covered = Object.keys(snapshots).filter((x) => ds.symbols[x]).length;
  if (covered < 100) return { error: `cobertura insuficiente (${covered} empresas con cifras históricas; se necesitan 100)`, covered };
  const dates = buildFundPanel(ds, snapshots, sectorOf);
  if (dates.length < 24) return { error: 'muy pocas fechas para un estudio fiable', covered };
  const components = {}, compMult = {};
  for (const comp of Object.keys(COMP_LABEL)) { const d = decideComponent(dates, comp); components[comp] = { label: COMP_LABEL[comp], ...d }; compMult[comp] = d.value; }
  const factors = FACTORS.map((F) => {
    const sp = spreadStats(dates, (r) => r.p[F.key] >= 0.8, (r) => r.p[F.key] < 0.2, 'exc0', OVERLAP_F);
    return { key: F.key, label: F.label, comp: F.comp, excess: r1(sp.excess, 2), t: r1(sp.t, 1), h1: r1(sp.h1, 2), h2: r1(sp.h2, 2), dates: sp.dates };
  });
  const dayStr = (d) => new Date(d * 86400e3).toISOString().slice(0, 10);
  return { covered, observations: dates.reduce((a, d) => a + d.rows.length, 0), dates: dates.length, horizon: HF, from: dayStr(ds.days[dates[0].t]), to: dayStr(ds.days[dates[dates.length - 1].t]), components, factors, compMult, sec: { none: meta.none ?? null, fail: meta.fail ?? null } };
}

// -------------------------------------------------------------- mercado ----
export function calibrateMarket(ds, { defMult, log = () => {}, fundSnaps = null, fundMeta = {}, fundError = null } = {}) {
  const market = ds.market, n = ds.days.length, nSym = Object.keys(ds.symbols).length;
  ds.ind = Object.fromEntries(Object.entries(ds.symbols).map(([s, v]) => [s, indicators(v)]));
  ds.regime = regimeSeries(ds.bench);
  if (n < T0 + 250 || nSym < 15) return { market, error: `datos insuficientes (${nSym} valores, ${n} sesiones)` };
  const dates = buildPanel(ds);
  if (dates.length < 40) return { market, error: 'muy pocas fechas para un estudio fiable' };
  const evidence = studyFeatures(dates);
  const mom = decideMomentum(dates), ext = decideExtension(dates), stop = decideStop(ds, market, defMult), noise = decideNoise(ds, market, stop.value ?? defMult);
  log(`${market}: momentum ×${mom.value}, extensión ${ext.value ?? '–'}, stop ${stop.value ?? 'sin cambio'}, ruido ${noise.value}`);
  const dayStr = (d) => new Date(d * 86400e3).toISOString().slice(0, 10);
  let fundamentals = { error: 'sin fundamentales históricos gratuitos para este mercado (no presenta a la SEC): el peso de valoración, crecimiento y calidad no se calibra' };
  if (fundError) fundamentals = { error: fundError };
  const adjust = { momMult: mom.value, extMaxAtr: ext.value, stopAtrMult: stop.value, noiseFloor: noise.value };
  if (fundSnaps) {
    try { fundamentals = calibrateFundamentals(ds, fundSnaps, fundMeta); } catch (e) { fundamentals = { error: 'fallo en el estudio de fundamentales: ' + e.message }; }
    if (fundamentals.compMult) { adjust.compMult = fundamentals.compMult; log(`${market}: fundamentales ${JSON.stringify(fundamentals.compMult)} (${fundamentals.covered} empresas)`); } else log(`${market}: fundamentales sin calibrar (${fundamentals.error})`);
  }
  return {
    market, symbols: nSym, from: dayStr(ds.days[T0]), to: dayStr(ds.days[n - 1]), observations: dates.reduce((a, d) => a + d.rows.length, 0), dates: dates.length,
    adjust, fundamentals,
    notes: { momentum: mom.why, extension: ext.why, stop: stop.why, noise: noise.why },
    walkForward: { stopTable: stop.table, noise: { whipsawPct: noise.whipsawPct, stops: noise.stops } },
    evidence, profiles: noiseProfiles(dates, market),
  };
}

export const CAVEATS = [
  'Fundamentales: solo empresas del S&P 500 que presentan a la SEC (cifras XBRL con su fecha de presentación, sin mirar al futuro). Para el IBEX no hay equivalente gratuito: su peso de valoración, crecimiento y calidad no se calibra.',
  'Los fundamentales históricos son una aproximación a la puntuación del gestor (rentabilidad por beneficio, ingresos y flujo de caja por acción frente al precio, crecimiento, márgenes, ROE/ROA y endeudamiento, ordenados dentro de cada sector); no incluyen estimaciones de analistas, revisiones ni noticias.',
  'Universo = valores actuales de cada índice (sesgo de supervivencia). Afecta por igual a todos los grupos comparados, pero conviene no fiarse de los niveles absolutos.',
  'Las rentabilidades se miden a 20 sesiones frente al universo ese mismo día, con una observación por fecha para no contar varias veces el mismo movimiento de mercado.',
  'Un ajuste solo se aplica si es significativo, estable en las dos mitades del periodo y material. Con evidencia débil no se cambia nada.',
];

export async function runCalibration({ markets = ['S&P 500', 'IBEX 35'], years = 10, maxSymbols = Infinity, noFundamentals = false, log = () => {} } = {}) {
  const { defaults } = await import('./mandato.js');
  const defMult = defaults().riesgo.stopAtrMult;
  const out = { generatedAt: Date.now(), years, markets: {}, profiles: {}, caveats: CAVEATS };
  for (const m of markets) {
    try {
      const ds = await downloadDataset(m, { years, maxSymbols, log });
      let fund = null, fundError = null;
      if (m === 'S&P 500' && !noFundamentals) { try { fund = await downloadSnapshots(Object.keys(ds.symbols), ds.splits, { log }); } catch (e) { fundError = 'no se pudo descargar de la SEC: ' + e.message; log(`SEC: error (${e.message})`); } }
      const r = calibrateMarket(ds, { defMult, log, fundSnaps: fund?.snapshots ?? null, fundMeta: fund ?? {}, fundError });
      if (r.profiles) { Object.assign(out.profiles, r.profiles); delete r.profiles; }
      out.markets[m] = r;
    } catch (e) { out.markets[m] = { market: m, error: e.message }; log(`${m}: error (${e.message})`); }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
  const markets = arg('markets', 'S&P 500,IBEX 35').split(',').map((s) => s.trim());
  const res = await runCalibration({ markets, years: Number(arg('years', 10)), maxSymbols: Number(arg('max-symbols', Infinity)), noFundamentals: process.argv.includes('--no-fundamentals'), log: (m) => console.log(m) });
  if (Object.values(res.markets).every((m) => m.error)) { console.error('::error::ningún mercado se pudo calibrar'); process.exit(1); }
  // Durante el experimento la calibración vigente no se toca: la nueva se guarda como «candidata» solo para consultarla (--force la aplica)
  const frozen = freezeCalibration() && !process.argv.includes('--force');
  const dataFile = arg('out-data', path.join(path.dirname(process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json')), frozen ? 'calibracion-candidata.json' : 'calibracion.json'));
  const siteFile = arg('out-site', path.join(process.env.SITE_DIR || path.join(__dirname, 'site'), frozen ? 'calibracion-candidata.json' : 'calibracion.json'));
  if (frozen) console.log('Experimento en curso: la calibración vigente queda congelada; la nueva se guarda como candidata y NO se aplica.');
  // el fichero de datos incluye los perfiles por valor (los lee el gestor); el de la web no (pesa mucho)
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, JSON.stringify(res));
  fs.mkdirSync(path.dirname(siteFile), { recursive: true });
  fs.writeFileSync(siteFile, JSON.stringify({ ...res, profiles: undefined }));
  console.log(`Calibración guardada: ${dataFile} (${(fs.statSync(dataFile).size / 1024).toFixed(0)} KB)`);
  for (const [m, r] of Object.entries(res.markets)) console.log(r.error ? `${m}: ${r.error}` : `${m}: ${JSON.stringify(r.adjust)}`);
}
