// Órdenes iniciales de un reinicio de cartera. El flujo «Reiniciar cartera» deja en estado/data/ordenes-iniciales.json la lista que pidió el usuario
// (por ejemplo «AAPL 10; SAN.MC 5 %»). Cada cartera (la principal y, si se pidió, las paralelas) las ejecuta UNA vez, en el primer ciclo con el
// mercado abierto de ese valor, antes de que el gestor decida nada. Si un valor no se puede operar todavía (mercado cerrado, sin precio), se reintenta
// en los ciclos siguientes hasta 7 días; después se da por no ejecutado y queda anotado.
import fs from 'node:fs';
import path from 'node:path';
import { MAIN_STATE_FILE, activeBookId, getFlags, saveFlags, getInitialCash, placeOrder, addAgentLog } from './portfolio.js';
import { getQuote } from './market.js';
import { tradeStatus } from './hours.js';

export const INITIAL_ORDERS_FILE = path.join(path.dirname(MAIN_STATE_FILE), 'ordenes-iniciales.json');
const EXPIRE_MS = 7 * 86400e3;
export const PERMANENCIA_MS = 30 * 86400e3; // permanencia mínima de cada orden inicial: días naturales desde su compra

// «AAPL 10; SAN.MC 5%; MSFT 2,5 %» → [{symbol, shares} | {symbol, pct}]. Lanza un error con la línea defectuosa.
export function parseOrders(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/[;\n]/).map((x) => x.trim()).filter(Boolean)) {
    const m = raw.match(/^([A-Za-z0-9.\-^]+)\s+(\d+(?:[.,]\d+)?)\s*(%?)$/);
    if (!m) throw new Error(`No entiendo «${raw}». Formato: SIMBOLO CANTIDAD (acciones) o SIMBOLO 5% (porcentaje del capital inicial)`);
    const n = Number(m[2].replace(',', '.'));
    const symbol = m[1].toUpperCase();
    if (m[3]) { if (!(n > 0 && n <= 100)) throw new Error(`Porcentaje fuera de rango en «${raw}»`); out.push({ symbol, pct: n }); }
    else { if (!(Number.isInteger(n) && n > 0)) throw new Error(`Las acciones deben ser un entero positivo en «${raw}»`); out.push({ symbol, shares: n }); }
  }
  const total = out.reduce((s, o) => s + (o.pct ?? 0), 0);
  if (total > 100) throw new Error(`Los porcentajes suman ${total} % del capital`);
  return out;
}

// Valores de las órdenes iniciales aún sin ejecutar: el ciclo debe refrescar su precio aunque no estén en cartera ni sean candidatos
export function pendingInitialSymbols(now = Date.now()) {
  try {
    const cfg = JSON.parse(fs.readFileSync(INITIAL_ORDERS_FILE, 'utf8'));
    if (!cfg?.orders || now > cfg.t + EXPIRE_MS) return [];
    return [...new Set(cfg.orders.map((o) => o.symbol))];
  } catch { return []; }
}

export function applyInitialOrders(now = Date.now()) {
  let cfg; try { cfg = JSON.parse(fs.readFileSync(INITIAL_ORDERS_FILE, 'utf8')); } catch { return null; }
  if (!cfg?.id || !Array.isArray(cfg.orders)) return null;
  const f = getFlags();
  if (f.initialId !== cfg.id) { f.initialId = cfg.id; f.initialDone = false; f.initialExec = []; saveFlags(); }
  if (f.initialDone) return null;
  const main = activeBookId() === 'principal';
  if (!main && cfg.lanes === false) { f.initialDone = true; saveFlags(); return null; }
  const done = new Set(f.initialExec);
  const msgs = [];
  const expired = now > cfg.t + EXPIRE_MS;
  cfg.orders.forEach((o, i) => {
    if (done.has(i)) return;
    const q = getQuote(o.symbol);
    const ts = q?.price != null ? tradeStatus(q) : { ok: false, reason: 'sin precio' };
    if (!ts.ok && !expired) return; // se reintenta en el próximo ciclo
    if (!ts.ok) { msgs.push(`${o.symbol}: no ejecutada (${ts.reason}) en 7 días`); done.add(i); return; }
    const shares = o.shares ?? Math.floor(((o.pct / 100) * getInitialCash()) / q.price);
    if (!(shares >= 1)) { msgs.push(`${o.symbol}: ${o.pct} % del capital no alcanza para una acción`); done.add(i); return; }
    const r = placeOrder({ symbol: o.symbol, side: 'buy', shares, reason: `Manual: orden inicial del reinicio (${o.pct != null ? o.pct + ' % del capital' : shares + ' acciones'})`, by: 'usuario' });
    if (r.ok) (f.locks ??= {})[o.symbol] = now + PERMANENCIA_MS;
    done.add(i); // un error de la orden (efectivo, liquidez…) es definitivo; los transitorios ya se filtraron arriba
    msgs.push(r.ok ? `${o.symbol}: comprada (${shares})` : `${o.symbol}: rechazada (${r.error})`);
  });
  f.initialExec = [...done];
  if (done.size >= cfg.orders.length) f.initialDone = true;
  saveFlags();
  if (msgs.length) addAgentLog({ t: now, kind: 'inicio', summary: `Órdenes iniciales del reinicio: ${msgs.join('; ')}${f.initialDone ? '' : ' · quedan pendientes otras'}` });
  return { msgs, done: f.initialDone };
}
