// Salud del sistema: comprobaciones de solo lectura que se calculan en cada exportación para la web.
// Dos familias: (1) FUENTES Y DATOS (¿llegan los datos? ¿están frescos? ¿la calibración incluye todo lo que debería?)
//              (2) AUDITORÍA DE LA CARTERA (límites del mandato y patrones de operación raros).
// No toca ninguna decisión: si algo aquí falla, simplemente desaparece del panel (cycle.js lo envuelve en try/catch).
const H = 3600e3, DAY = 24 * H;
const chk = (id, label, status, detail) => ({ id, label, status, detail });
const age = (ms) => (ms < H ? `${Math.max(1, Math.round(ms / 60e3))} min` : ms < DAY ? `${(ms / H).toFixed(1)} h` : `${(ms / DAY).toFixed(1)} días`);

// --- 1) fuentes y datos ---
export function dataChecks({ now = Date.now(), quotes = [], held = [], market = {}, analysis = {}, data = {}, calib = {} } = {}) {
  const out = [];
  const withTs = quotes.filter((q) => q.price != null && q.ts);
  const newest = withTs.reduce((m, q) => Math.max(m, q.ts), 0);
  if (!newest) out.push(chk('precios-frescura', 'Frescura de los precios', 'error', 'No hay ningún precio cargado'));
  else {
    const a = now - newest;
    out.push(chk('precios-frescura', 'Último refresco de precios', a < 4 * H ? 'ok' : a < 12 * H ? 'aviso' : 'error', `hace ${age(a)} (el ciclo de datos corre cada 3 h)`));
  }
  const heldQ = held.map((p) => quotes.find((q) => q.symbol === p.symbol)).filter(Boolean);
  if (heldQ.length) {
    const oldest = heldQ.reduce((m, q) => Math.min(m, q.ts ?? 0), Infinity);
    const a = now - oldest;
    const who = heldQ.find((q) => (q.ts ?? 0) === oldest)?.symbol;
    out.push(chk('precios-cartera', 'Precios de lo que tienes en cartera', a < 4 * H ? 'ok' : a < 12 * H ? 'aviso' : 'error', `el más antiguo es ${who}, de hace ${age(a)}`));
  }
  if (market.total) {
    const cov = (market.loaded / market.total) * 100;
    out.push(chk('precios-cobertura', 'Cobertura de precios del universo', cov >= 95 ? 'ok' : cov >= 80 ? 'aviso' : 'error', `${market.loaded} de ${market.total} valores con precio (${cov.toFixed(0)} %)`));
  }
  if (analysis.total) {
    const cov = (analysis.analyzed / analysis.total) * 100;
    out.push(chk('analisis-cobertura', 'Valores analizados con fundamentales', cov >= 90 ? 'ok' : cov >= 70 ? 'aviso' : 'error', `${analysis.analyzed} de ${analysis.total} (${cov.toFixed(0)} %)`));
  }
  const recent = Object.entries(data.errors ?? {}).filter(([, e]) => e?.t && now - e.t < DAY);
  const labelOf = ([k, e]) => `${k}: ${String(e.last ?? '').slice(0, 70)} (último hace ${age(now - e.t)}, ${e.count} en total)`;
  const serious = recent.filter(([k]) => /fundamentales|cuentas|SEC/i.test(k));
  out.push(chk('fuentes-errores', 'Errores de fuentes en las últimas 24 h', serious.length ? 'aviso' : recent.length ? 'aviso' : 'ok',
    recent.length ? recent.map(labelOf).join(' · ') : 'ninguno'));
  // calibración
  if (calib.available === false || calib.usable === false) {
    out.push(chk('calibracion', 'Calibración histórica', 'aviso', calib.why ?? 'no disponible'));
  } else if (calib.generatedAt) {
    const a = now - calib.generatedAt;
    out.push(chk('calibracion', 'Antigüedad de la calibración', calib.frozen ? 'ok' : a < 45 * DAY ? 'ok' : a < 75 * DAY ? 'aviso' : 'error', `${age(a)}${calib.frozen ? ' (congelada para el experimento)' : ''}`));
    const sp = calib.markets?.['S&P 500'];
    const f = sp?.fundamentals;
    if (sp && !sp.error) out.push(chk('calibracion-sec', 'Fundamentales de la SEC en la calibración', f?.factors ? 'ok' : 'aviso', f?.factors ? `${f.covered ?? '?'} empresas, ${f.dates ?? '?'} fechas` : (f?.error ?? 'no se calcularon: la calibración solo usa precios')));
    for (const [m, v] of Object.entries(calib.markets ?? {})) if (v.error) out.push(chk('calibracion-' + m, `Calibración ${m}`, 'error', v.error));
  }
  return out;
}

// --- 2) auditoría de la cartera ---
export function auditChecks({ now = Date.now(), summary, orders = [], M, marketOf = () => null } = {}) {
  const out = [];
  if (!summary || !M) return out;
  const pos = summary.positions ?? [];
  const bad = [];
  if (summary.cash < -0.01) bad.push(`efectivo negativo (${summary.cash})`);
  for (const p of pos) if (!(Number.isInteger(p.shares) && p.shares > 0)) bad.push(`${p.symbol}: acciones no válidas (${p.shares})`);
  out.push(chk('aud-basico', 'Cuentas básicas (efectivo y acciones)', bad.length ? 'error' : 'ok', bad.length ? bad.join('; ') : 'efectivo no negativo y posiciones con acciones enteras'));

  const over = pos.filter((p) => p.weightPct > M.riesgo.maxPositionPct);
  const warnW = pos.filter((p) => p.weightPct > M.riesgo.overweightPct && p.weightPct <= M.riesgo.maxPositionPct);
  out.push(chk('aud-peso', 'Peso máximo por valor', over.length ? 'error' : warnW.length ? 'aviso' : 'ok',
    over.length ? `por encima del límite duro (${M.riesgo.maxPositionPct} %): ${over.map((p) => `${p.symbol} ${p.weightPct} %`).join(', ')}`
      : warnW.length ? `sobreponderados (> ${M.riesgo.overweightPct} %), el gestor los recortará: ${warnW.map((p) => `${p.symbol} ${p.weightPct} %`).join(', ')}` : `ninguna posición supera el ${M.riesgo.overweightPct} %`));

  const secW = {}, mkW = {};
  for (const p of pos) { secW[p.sector] = (secW[p.sector] ?? 0) + p.weightPct; const m = p.market ?? marketOf(p.symbol); if (m) mkW[m] = (mkW[m] ?? 0) + p.weightPct; }
  const secOver = Object.entries(secW).filter(([, w]) => w > M.riesgo.sectorMaxPct + 2);
  out.push(chk('aud-sector', 'Peso máximo por sector', secOver.length ? 'aviso' : 'ok', secOver.length ? secOver.map(([s, w]) => `${s} ${w.toFixed(1)} % (máx. ${M.riesgo.sectorMaxPct} %)`).join(', ') : `ningún sector supera el ${M.riesgo.sectorMaxPct} %`));
  const mkOver = Object.entries(mkW).filter(([, w]) => w > (M.riesgo.marketMaxPct ?? 100) + 2);
  out.push(chk('aud-mercado', 'Peso máximo por mercado', mkOver.length ? 'aviso' : 'ok',
    mkOver.length ? `${mkOver.map(([m, w]) => `${m} ${w.toFixed(1)} % (máx. ${M.riesgo.marketMaxPct} %)`).join(', ')}: solo se bloquean compras nuevas, lo ya comprado se diluye con el tiempo` : `pesos: ${Object.entries(mkW).map(([m, w]) => `${m} ${w.toFixed(0)} %`).join(', ') || 'sin posiciones'} (máx. ${M.riesgo.marketMaxPct} %)`));
  if (M.riesgo.maxPositions > 0) out.push(chk('aud-posiciones', 'Número de posiciones', pos.length > M.riesgo.maxPositions ? 'error' : 'ok', `${pos.length} (máx. ${M.riesgo.maxPositions})`));

  // patrones raros en la última semana (solo órdenes del gestor, no las manuales)
  const week = orders.filter((o) => now - o.t < 7 * DAY && o.by !== 'usuario' && !/^Manual/i.test(o.reason ?? ''));
  const flips = [];
  for (const s of week.filter((o) => o.side === 'sell')) {
    const b = week.find((o) => o.side === 'buy' && o.symbol === s.symbol && Math.abs(o.t - s.t) < H);
    if (b) flips.push(`${s.symbol} (${new Date(s.t).toISOString().slice(5, 10)})`);
  }
  out.push(chk('aud-vende-recompra', 'Vender y recomprar lo mismo en menos de 1 h', flips.length ? 'aviso' : 'ok', flips.length ? flips.join(', ') : 'ninguno esta semana'));
  const byDay = {};
  for (const o of week.filter((x) => x.side === 'buy')) { const k = `${o.symbol}|${new Date(o.t).toISOString().slice(0, 10)}`; byDay[k] = (byDay[k] ?? 0) + 1; }
  const dup = Object.entries(byDay).filter(([, n]) => n > 1).map(([k, n]) => `${k.split('|')[0]} ×${n}`);
  out.push(chk('aud-compra-repetida', 'Mismo valor comprado varias veces el mismo día', dup.length ? 'aviso' : 'ok', dup.length ? dup.join(', ') : 'ninguno esta semana'));
  const tiny = week.filter((o) => o.side === 'buy' && summary.equity > 0 && o.total < summary.equity * 0.003).map((o) => `${o.symbol} (${o.total})`);
  out.push(chk('aud-minusculas', 'Compras minúsculas (< 0,3 % del patrimonio)', tiny.length ? 'aviso' : 'ok', tiny.length ? tiny.join(', ') : 'ninguna esta semana'));
  return out;
}

export function healthReport(input) {
  const checks = [...dataChecks(input), ...auditChecks(input)];
  const rank = { error: 2, aviso: 1, ok: 0 };
  const worst = checks.reduce((m, c) => Math.max(m, rank[c.status]), 0);
  return {
    t: input?.now ?? Date.now(),
    status: ['ok', 'aviso', 'error'][worst],
    counts: { ok: checks.filter((c) => c.status === 'ok').length, aviso: checks.filter((c) => c.status === 'aviso').length, error: checks.filter((c) => c.status === 'error').length },
    checks: checks.sort((a, b) => rank[b.status] - rank[a.status]),
  };
}
