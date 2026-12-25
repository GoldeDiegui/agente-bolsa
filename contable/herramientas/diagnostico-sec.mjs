#!/usr/bin/env node
// Diagnóstico SEC (solo lectura): para cada valor lista las cifras del último ejercicio anual (10-K) de las etiquetas que casan con un patrón.
// Sirve para aclarar discrepancias (CAPEX/FCF, minoritarios, deuda, caja, ratios bancarios) antes de tocar el código. Resumen como anotación (≤4 KB).
// Uso: node contable/herramientas/diagnostico-sec.mjs "<regex de etiquetas>" SIM [SIM...]
import { mapaTickerCik, descargarCompanyFacts } from '../src/fuentes/sec.js';
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const [patron, ...simbolos] = process.argv.slice(2);
const re = new RegExp(patron, 'i');
const mapa = await mapaTickerCik();
for (const s of simbolos) {
  const L = [];
  try {
    const cik = mapa.get(s.toUpperCase());
    const j = await descargarCompanyFacts(cik);
    const g = j?.facts?.['us-gaap'] ?? {};
    // fin del último ejercicio anual
    let fin = '0000';
    for (const t of Object.values(g)) for (const arr of Object.values(t.units ?? {})) for (const x of arr) if (x.form === '10-K' && x.fp === 'FY' && x.end > fin) fin = x.end;
    L.push(`${s} cik=${cik} ultimo10K=${fin}`);
    for (const [tag, t] of Object.entries(g)) {
      if (!re.test(tag)) continue;
      for (const [u, arr] of Object.entries(t.units ?? {})) {
        const xs = arr.filter((x) => x.end === fin && /^10-K/.test(x.form ?? '') && (!x.start || (Date.parse(x.end) - Date.parse(x.start)) / 864e5 > 350));
        if (!xs.length) continue;
        const v = xs.reduce((a, b) => (b.filed >= a.filed ? b : a));
        L.push(`${tag}[${u}]=${v.val}`);
      }
    }
  } catch (e) { L.push(`${s}: ERROR ${e.message}`); }
  console.log(`::notice title=sec ${s}::${esc(L.join('\n').slice(0, 3800))}`);
}
