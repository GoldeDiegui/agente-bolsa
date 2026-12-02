// Experimento de un año con el código congelado: criterios de éxito fijados de antemano (experimento.json), registro de cualquier cambio del código,
// de los parámetros o de la calibración, y una evaluación honesta que distingue «no concluyente» de «ha funcionado».
// Los ficheros que cuentan como «código» son los .js de la raíz, mandato.json, carteras.json, universe.json, experimento.json y la calibración vigente.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CFG_FILE = process.env.EXPERIMENT_FILE || path.join(__dirname, 'experimento.json');
const STATE_DIR = path.dirname(process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json'));
const LOG_FILE = path.join(STATE_DIR, 'experimento-log.json');
const CALIB_FILE = process.env.CALIB_FILE || path.join(STATE_DIR, 'calibracion.json');
const DAY = 86400e3;
const r = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));

export function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { return null; }
}
const dayMs = (s) => { const t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) ? t : null; };

// ¿Está congelado el experimento (a partir del final del día de congelación)?
export function isFrozen(now = Date.now()) {
  const c = loadConfig(), f = c && dayMs(c.congelacion);
  return Boolean(f != null && now >= f + DAY);
}
export const freezeCalibration = (now = Date.now()) => isFrozen(now) && loadConfig()?.congelarCalibracion === true;

const sha = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10);
export function fileHashes() {
  const out = {};
  const list = fs.readdirSync(__dirname).filter((f) => /\.js$/.test(f) || ['mandato.json', 'carteras.json', 'universe.json', 'experimento.json'].includes(f)).sort();
  for (const f of list) { try { out[f] = sha(fs.readFileSync(path.join(__dirname, f))); } catch { /* fichero no legible */ } }
  try { out['calibracion.json'] = sha(fs.readFileSync(CALIB_FILE)); } catch { out['calibracion.json'] = 'ninguna'; }
  return out;
}
export const overallHash = (h) => sha(JSON.stringify(h));

// Registra en el estado cualquier cambio respecto al ciclo anterior (qué ficheros y cuándo)
export function trackChanges(now = Date.now()) {
  const hashes = fileHashes(), total = overallHash(hashes);
  let log = { entries: [] };
  try { log = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8')); } catch { /* primera vez */ }
  const last = log.entries[log.entries.length - 1];
  if (!last || last.hash !== total) {
    const changed = last ? Object.keys({ ...last.files, ...hashes }).filter((k) => last.files[k] !== hashes[k]) : Object.keys(hashes);
    log.entries.push({ t: now, hash: total, files: hashes, changed: last ? changed : ['(primer registro)'] });
    if (log.entries.length > 400) log.entries = log.entries.slice(-400);
    try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(LOG_FILE, JSON.stringify(log)); } catch { /* sin disco: el informe sigue funcionando */ }
  }
  return { hash: total, entries: log.entries };
}

// Alfa diaria frente al S&P 500 con su estadístico t (regresión simple sobre rentabilidades diarias)
export function alphaT(daily) {
  const R = [], S = [];
  for (let i = 1; i < daily.length; i++) { R.push(daily[i].equity / daily[i - 1].equity - 1); S.push(daily[i].spy / daily[i - 1].spy - 1); }
  const n = R.length;
  if (n < 20) return { n, alphaAnnPct: null, t: null, beta: null };
  const m = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const mR = m(R), mS = m(S);
  const sxx = S.reduce((s, x) => s + (x - mS) ** 2, 0), sxy = S.reduce((s, x, i) => s + (x - mS) * (R[i] - mR), 0);
  if (!(sxx > 0)) return { n, alphaAnnPct: null, t: null, beta: null };
  const beta = sxy / sxx, a = mR - beta * mS;
  const res = R.map((x, i) => x - a - beta * S[i]);
  const s2 = res.reduce((s, e) => s + e * e, 0) / (n - 2);
  const se = Math.sqrt(s2 / n);
  return { n, alphaAnnPct: r(a * 252 * 100), t: se > 0 ? r(a / se) : null, beta: r(beta) };
}

function fromTo(daily, startMs) {
  const d0 = Math.floor(startMs / DAY);
  const rows = daily.filter((p) => p.d >= d0);
  return rows;
}

// Informe del experimento. perf = performanceReport(); journal = diario crudo; lanes = resultado de runLanes; refReturnPct = rentabilidad de la referencia pasiva
export function experimentReport({ perf, journal = [], lanes = null, indexReturns = {}, daily = [], now = Date.now() } = {}) {
  const cfg = loadConfig();
  if (!cfg) return { enabled: false };
  const start = dayMs(cfg.inicio), freeze = dayMs(cfg.congelacion);
  const tr = trackChanges(now);
  const afterFreeze = tr.entries.filter((e) => freeze != null && e.t >= freeze + DAY && e !== tr.entries[0]);
  const frozen = isFrozen(now);
  // el código «de referencia» es el último registrado antes o en la congelación; después, todo cambio cuenta como contaminación
  const base = [...tr.entries].reverse().find((e) => freeze != null && e.t < freeze + DAY) ?? tr.entries[0];
  const contaminated = frozen && afterFreeze.some((e) => e.hash !== base?.hash);
  const changes = frozen ? afterFreeze.filter((e) => e.hash !== base?.hash).map((e) => ({ t: e.t, changed: e.changed })) : [];

  const phase = now < freeze + DAY ? 'preparación' : now < start ? 'congelado, a la espera del inicio' : 'en curso';
  const out = {
    enabled: true, name: cfg.nombre, start: cfg.inicio, freeze: cfg.congelacion, phase, frozen,
    code: { hash: tr.hash, baseHash: base?.hash ?? null, contaminated, changes: changes.slice(-20), calibrationFrozen: freezeCalibration(now), files: Object.keys(fileHashes()).length },
    criteria: cfg.criterios, reference: cfg.referencia,
  };
  if (!(now >= start) || !perf) return { ...out, evaluation: null };

  // --- evaluación sobre el periodo del experimento ---
  const rows = fromTo(daily, start);
  const nSes = Math.max(0, rows.length - 1);
  const c = cfg.criterios, ref = cfg.referencia ?? {};
  const retPct = rows.length > 1 ? (rows[rows.length - 1].equity / rows[0].equity - 1) * 100 : null;
  let refPct = null;
  if (Object.keys(ref).length && Object.keys(ref).every((k) => indexReturns[k] != null)) refPct = Object.entries(ref).reduce((s, [k, w]) => s + w * indexReturns[k], 0);
  const spyPct = rows.length > 1 ? (rows[rows.length - 1].spy / rows[0].spy - 1) * 100 : null;
  let peak = -Infinity, dd = 0; for (const p of rows) { peak = Math.max(peak, p.equity); dd = Math.min(dd, p.equity / peak - 1); }
  let sp = -Infinity, sdd = 0; for (const p of rows) { sp = Math.max(sp, p.spy); sdd = Math.min(sdd, p.spy / sp - 1); }
  const al = alphaT(rows);
  const mine = journal.filter((t) => t.openT >= start);
  const withThesis = mine.filter((t) => t.thesis?.claim && !t.thesis?.partial).length;
  const thesisPct = mine.length ? (withThesis / mine.length) * 100 : null;
  const yrs = Math.max(nSes / 252, 1e-9);
  const turnover = perf.trades?.turnoverAnnualPct ?? null, costs = perf.trades?.costsPctOfCapital ?? null;
  const enough = nSes >= (cfg.minSesionesParaEvaluar ?? 120);

  const crit = (id, label, value, ok, detail) => ({ id, label, value, status: value == null || !enough ? 'pendiente' : ok ? 'cumple' : 'no cumple', detail });
  const excess = retPct != null && refPct != null ? retPct - refPct : null;
  const criteria = [
    crit('exceso', 'Rentabilidad neta frente a la referencia pasiva', r(excess), excess != null && excess >= c.excesoMinPct, `${r(retPct)} % del agente frente a ${r(refPct)} % de la referencia (${Object.entries(ref).map(([k, w]) => `${w * 100} % ${k}`).join(' + ')}); mínimo exigido ${c.excesoMinPct} pp`),
    crit('caida', 'Caída máxima no peor que la de la referencia', r(dd * 100), sdd === 0 ? dd === 0 : dd >= sdd * c.caidaMaxVsReferencia, `caída máxima del agente ${r(dd * 100)} % frente a ${r(sdd * 100)} % del S&P 500 (tolerancia ×${c.caidaMaxVsReferencia})`),
    crit('alfa', 'Alfa significativo frente al S&P 500 (t)', al.t, al.t != null && al.t >= c.alfaTMin, `alfa anual ${al.alphaAnnPct ?? '–'} %, beta ${al.beta ?? '–'}, t = ${al.t ?? '–'} (exigido t ≥ ${c.alfaTMin})`),
    crit('tesis', 'Compras con tesis completa', r(thesisPct, 0), thesisPct != null && thesisPct >= c.tesisCompletaMinPct, `${withThesis} de ${mine.length} posiciones abiertas en el experimento (mínimo ${c.tesisCompletaMinPct} %)`),
    crit('rotacion', 'Rotación anual no excesiva', turnover, turnover != null && turnover <= c.rotacionAnualMaxPct, `rotación anualizada ${turnover ?? '–'} % (máximo ${c.rotacionAnualMaxPct} %)`),
    crit('costes', 'Costes sobre el capital', costs, costs != null && costs <= c.costesMaxPctCapital, `costes acumulados ${costs ?? '–'} % del capital (máximo ${c.costesMaxPctCapital} %)`),
  ];
  const pend = criteria.filter((x) => x.status === 'pendiente').length;
  const fails = criteria.filter((x) => x.status === 'no cumple').length;
  const core = ['exceso', 'caida', 'alfa'].map((id) => criteria.find((x) => x.id === id).status);
  let verdict, why;
  if (contaminated) { verdict = 'Experimento contaminado'; why = 'Se cambió código, parámetros o calibración después de la congelación: los resultados ya no prueban el sistema tal como se congeló.'; }
  else if (!enough) { verdict = 'En curso'; why = `Hay ${nSes} sesiones; hacen falta ${cfg.minSesionesParaEvaluar ?? 120} para evaluar. Hasta entonces, ningún resultado dice nada fiable.`; }
  else if (core.every((s) => s === 'cumple') && fails === 0) { verdict = 'Superado'; why = 'Cumple todos los criterios, incluida una ventaja estadísticamente distinta de cero.'; }
  else if (core[0] === 'cumple' && core[1] === 'cumple') { verdict = 'Prometedor, no concluyente'; why = 'Rinde más que la referencia con menos caída, pero la ventaja aún no se distingue del azar. Un año rara vez basta para demostrarla.'; }
  else if (core[0] === 'no cumple') { verdict = 'Sin ventaja sobre la referencia'; why = 'Rindió menos que una cartera pasiva equivalente; mantener el sistema exigiría una razón distinta de la rentabilidad.'; }
  else { verdict = 'Mixto'; why = 'Cumple parte de los criterios; lee cada uno por separado.'; }

  const laneList = (lanes?.lanes ?? []).map((l) => ({ id: l.id, name: l.name, totalReturnPct: l.totalReturnPct ?? null }));
  out.evaluation = {
    sessions: nSes, enough, returnPct: r(retPct), referencePct: r(refPct), spyPct: r(spyPct), maxDrawdownPct: r(dd * 100), spyMaxDrawdownPct: r(sdd * 100),
    alpha: al, criteria, pending: pend, fails, verdict, why, lanes: laneList,
    caveats: [
      'Un año son pocos datos: con una volatilidad típica, una ventaja anual de 3-5 puntos casi nunca es distinguible del azar. «No concluyente» es el resultado más probable y no es un fracaso.',
      'La referencia pasiva y las carteras en paralelo usan los mismos datos y costes simulados; no hay dinero real ni impacto de mercado propio.',
      'Se evalúa también el proceso (tesis completa, rotación, costes), no solo el resultado, para no confundir suerte con habilidad.',
    ],
  };
  return out;
}
