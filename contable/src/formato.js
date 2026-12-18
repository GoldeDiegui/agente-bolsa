// Formato de cifras para textos (siempre lo genera el código; la IA solo recibe marcadores {{id}}).
const nf = (d) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
const ok = (v) => typeof v === 'number' && Number.isFinite(v);

export const pct = (v, d = 1) => (ok(v) ? `${nf(d).format(v * 100)} %` : 'n/d');
export const pp = (v, d = 1) => (ok(v) ? `${v > 0 ? '+' : ''}${nf(d).format(v * 100)} pp` : 'n/d');
export const veces = (v, d = 1) => (ok(v) ? `${nf(d).format(v)}x` : 'n/d');
export const dias = (v) => (ok(v) ? `${nf(0).format(v)} días` : 'n/d');
export const numero = (v, d = 2) => (ok(v) ? nf(d).format(v) : 'n/d');
export function importe(v, moneda = 'USD') {
  if (!ok(v)) return 'n/d';
  try { return new Intl.NumberFormat('es-ES', { style: 'currency', currency: moneda || 'USD', notation: 'compact', maximumFractionDigits: 2 }).format(v); }
  catch { return `${nf(0).format(v)} ${moneda ?? ''}`.trim(); }
}
export const fechaCorta = (f) => (f ? new Date(f + 'T12:00:00Z').toLocaleDateString('es-ES', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'n/d');
