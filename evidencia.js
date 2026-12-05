// Evidencia histórica para decidir: lee calibracion.json (lo genera calibrar.js cada mes a partir de ~10 años de precios) y ofrece al gestor
// ajustes ACOTADOS y justificados. Si no hay fichero, está caducado, no hay evidencia suficiente o el mandato lo desactiva (calibracion.usar), todo vale
// exactamente lo mismo que antes: este módulo solo puede mover un parámetro cuando el estudio histórico lo respalda en las dos mitades del periodo.
//
// Ajustes posibles (cada uno por mercado):
//   momMult      multiplicador del peso del momentum en la puntuación (0,5–1,3)
//   compMult     multiplicador del peso de valoración, crecimiento y calidad (0,5–1,3), según fundamentales históricos de la SEC (solo S&P 500)
//   extMaxAtr    no compra valores demasiado extendidos sobre su media de 50 sesiones (medido en ATR) si el histórico dice que luego rinden peor
//   stopAtrMult  múltiplo del ATR del stop-loss (solo si el mandato no lo ha personalizado)
//   noiseFloor   el stop de cada valor no baja de su «ruido normal» (percentil 80 de la caída máxima a 20 sesiones) si los stops saltan a menudo antes de un rebote
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { M, defaults } from './mandato.js';
import { freezeCalibration } from './experimento.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CALIB_FILE = process.env.CALIB_FILE || path.join(path.dirname(process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json')), 'calibracion.json');
const DAY = 86400e3;
const DEF = defaults();

const caches = new Map(); // fichero → { mtime, data, hash }
function loadFile(file) {
  let c = caches.get(file);
  try {
    const st = fs.statSync(file);
    if (c && st.mtimeMs === c.mtime) return c;
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    c = { mtime: st.mtimeMs, data: data && typeof data === 'object' ? data : null, hash: crypto.createHash('sha1').update(raw).digest('hex').slice(0, 8) };
  } catch { c = { mtime: 0, data: null, hash: 'none' }; }
  caches.set(file, c);
  return c;
}
const CAND_FILE = path.join(path.dirname(CALIB_FILE), 'calibracion-candidata.json');
// Calibración vigente: la del fichero principal; una cartera con calibracion.continua usa la más reciente de las dos (principal o candidata)
let cache = { data: null, hash: 'none' };
function load() {
  const main = loadFile(CALIB_FILE);
  cache = main;
  if (M.calibracion?.continua) {
    const cand = loadFile(CAND_FILE);
    if (cand.data?.markets && (!main.data?.markets || (cand.data.generatedAt ?? 0) > (main.data.generatedAt ?? 0))) cache = cand;
  }
  return cache.data;
}

const clampN = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

// Estado actual: ¿se usa la calibración? ¿cuántos días tiene?
export function calibStatus() {
  const d = load();
  if (!d?.markets) return { available: false, usable: false, why: 'sin calibración (se genera el día 1 de cada mes con el flujo Backtest)' };
  const ageDays = d.generatedAt ? (Date.now() - d.generatedAt) / DAY : Infinity;
  const maxAge = M.calibracion?.maxAntiguedadDias ?? 75;
  if (M.calibracion?.usar === false) return { available: true, usable: false, ageDays, why: 'desactivada en el mandato (calibracion.usar)' };
  if (freezeCalibration() && !M.calibracion?.continua) return { available: true, usable: true, ageDays, frozen: true, why: 'congelada para el experimento (no caduca ni se renueva)' };
  if (!(ageDays <= maxAge)) return { available: true, usable: false, ageDays, why: `caducada (${Math.round(ageDays)} días; máximo ${maxAge})` };
  return { available: true, usable: true, ageDays };
}
export const calibHash = () => { load(); return M.calibracion?.usar === false ? 'off' : cache.hash; };

// Ajustes vigentes de un mercado (valores acotados; null = sin ajuste)
export function calibFor(market) {
  const none = { active: false, momMult: 1, extMaxAtr: null, stopAtrMult: null, noiseFloor: false, compMult: {} };
  if (!calibStatus().usable) return none;
  const a = load().markets?.[market]?.adjust;
  if (!a) return none;
  const stopCustom = M.riesgo.stopAtrMult !== DEF.riesgo.stopAtrMult; // si el usuario fijó su propio múltiplo, manda el suyo
  const mom = clampN(a.momMult, 0.5, 1.3) ?? 1;
  const ext = clampN(a.extMaxAtr, 2.5, 8);
  const stop = stopCustom ? null : clampN(a.stopAtrMult, 2, 6);
  const noise = a.noiseFloor === true;
  const compMult = {};
  for (const k of ['valuation', 'growth', 'quality']) { const v = clampN(a.compMult?.[k], 0.5, 1.3); if (v != null && v !== 1) compMult[k] = v; }
  return { active: mom !== 1 || ext != null || stop != null || noise || Object.keys(compMult).length > 0, momMult: mom, extMaxAtr: ext, stopAtrMult: stop, noiseFloor: noise, compMult };
}

const marketOf = (symbol) => load()?.profiles?.[symbol]?.m ?? null;
// Múltiplo del ATR para el stop de un valor (el del mandato, salvo ajuste calibrado)
export function stopAtrMultFor(symbol) {
  const m = marketOf(symbol);
  return (m && calibFor(m).stopAtrMult) || M.riesgo.stopAtrMult;
}
// Suelo del stop por «ruido normal» del propio valor (% positivo) o null
export function noiseFloorFor(symbol) {
  const m = marketOf(symbol);
  if (!m || !calibFor(m).noiseFloor) return null;
  const v = load().profiles[symbol]?.noise;
  return typeof v === 'number' && v > 0 ? Math.min(v, M.riesgo.stopMaxPct) : null;
}
// ¿Está el valor demasiado extendido sobre su media de 50 sesiones? ext = (precio/SMA50 − 1) / ATR diario
export function extensionBlock({ market, price, sma50, atrPct }) {
  const c = calibFor(market);
  if (c.extMaxAtr == null || !(price > 0) || !(sma50 > 0) || !(atrPct > 0)) return { blocked: false, ext: null };
  const ext = ((price / sma50 - 1) * 100) / atrPct;
  return { blocked: ext > c.extMaxAtr, ext: +ext.toFixed(1), max: c.extMaxAtr };
}
// Multiplicador del peso de un componente de la puntuación (momentum, valuation, growth, quality); 1 = sin ajuste
export function componentWeightMult(market, key) { const c = calibFor(market); return key === 'momentum' ? c.momMult : (c.compMult?.[key] ?? 1); }
export const momentumWeightMult = (market) => calibFor(market).momMult;

// Resumen para la web y el estado exportado
export function calibSummary() {
  const st = calibStatus(), d = load();
  if (!d?.markets) return { ...st };
  const markets = {};
  for (const [m, v] of Object.entries(d.markets)) {
    if (v.error) { markets[m] = { error: v.error }; continue; }
    markets[m] = { from: v.from, to: v.to, symbols: v.symbols, adjust: v.adjust, applied: calibFor(m), notes: v.notes, evidence: v.evidence, walkForward: v.walkForward, fundamentals: v.fundamentals };
  }
  return { ...st, generatedAt: d.generatedAt, years: d.years, markets, caveats: d.caveats };
}
