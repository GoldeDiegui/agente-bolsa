#!/usr/bin/env node
// Instantánea para la prueba de no regresión de la futura integración.
//   node contable/herramientas/instantanea-regresion.mjs volcar salida.json     → guarda analyze() de todo el universo (score, veredicto, componentes)
//   node contable/herramientas/instantanea-regresion.mjs comparar a.json b.json → lista cualquier diferencia (código de salida 1 si la hay)
// Usar con los datos reales: FUNDAMENTALS_FILE=<estado>/data/fundamentals.json DATA_FILE=<estado>/data/state.json. Se vuelca ANTES y DESPUÉS de integrar y no debe haber diferencias.
import fs from 'node:fs';
const [, , cmd, a, b] = process.argv;
if (cmd === 'volcar') {
  const { UNIVERSE } = await import('../../universe.js').catch(() => ({}));
  const { analyze } = await import('../../analysis.js');
  const lista = UNIVERSE ?? JSON.parse(fs.readFileSync(new URL('../../universe.json', import.meta.url), 'utf8')).map((u) => ({ symbol: u.symbol }));
  const out = {};
  for (const u of lista) { const r = analyze(u.symbol); if (r) out[u.symbol] = { verdict: r.verdict, score: r.score, confidence: r.confidence, scores: r.scores, redFlags: r.redFlags }; }
  fs.writeFileSync(a, JSON.stringify(out, null, 1));
  console.log(`${Object.keys(out).length} análisis volcados en ${a}`);
} else if (cmd === 'comparar') {
  const x = JSON.parse(fs.readFileSync(a, 'utf8')), y = JSON.parse(fs.readFileSync(b, 'utf8'));
  const dif = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
  console.log(dif.length ? `DIFERENCIAS en ${dif.length} valores: ${dif.slice(0, 20).join(', ')}` : 'Sin diferencias: el comportamiento del análisis es idéntico.');
  process.exitCode = dif.length ? 1 : 0;
} else console.log('Uso: volcar <salida.json> | comparar <a.json> <b.json>');
