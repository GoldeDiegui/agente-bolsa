#!/usr/bin/env node
// Diagnóstico de balance (solo lectura): por qué activos − pasivos − patrimonio no cuadra.
// Para un símbolo: CIK y registrantes (submissions), todos los hechos instantáneos (cualquier taxonomía, incluidas etiquetas propias de la empresa)
// en las últimas fechas de balance, candidatos que expliquen la diferencia (valores o sumas cercanas) y el balance tal como lo presentó la empresa (R2..R5.htm del filing).
// Uso: node contable/herramientas/diagnostico-balance.mjs SIMBOLO
import { mapaTickerCik, descargarCompanyFacts, SEC_UA, normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { pedir } from '../src/fuentes/red.js';

const cab = { 'User-Agent': SEC_UA };
const M = (v) => (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 3 });
const [simbolo] = process.argv.slice(2);
const mapa = await mapaTickerCik();
const cik = mapa.get(simbolo.toUpperCase());
console.log(`== ${simbolo} cik=${cik}`);

// registrantes
try {
  const s = await pedir(`https://data.sec.gov/submissions/CIK${cik}.json`, { headers: cab });
  console.log(`submissions: name=${s.name} cik=${s.cik} formerNames=${JSON.stringify(s.formerNames)} tickers=${JSON.stringify(s.tickers)} fiscalYearEnd=${s.fiscalYearEnd}`);
  const rec = s.filings?.recent ?? {};
  const filas = (rec.form ?? []).map((f, i) => ({ f, d: rec.filingDate[i], r: rec.reportDate[i], a: rec.accessionNumber[i], p: rec.primaryDocument[i] })).filter((x) => /^10-[KQ]/.test(x.f)).slice(0, 8);
  for (const x of filas) console.log(`  filing ${x.f} presentado=${x.d} periodo=${x.r} accn=${x.a}`);
  globalThis.__filings = filas;
} catch (e) { console.log('submissions ERROR', e.message); }

const j = await descargarCompanyFacts(cik);
console.log(`companyfacts: entityName=${j.entityName} taxonomias=${Object.entries(j.facts).map(([k, v]) => `${k}(${Object.keys(v).length})`).join(' ')}`);

// periodo que usa el agente
const n = normalizarCompanyFacts(j);
for (const [tipo, dic] of [['anual', n.anual], ['trimestral', n.trimestral]]) {
  const fin = Object.keys(dic).sort().reverse()[0];
  const it = dic[fin] ?? {};
  const t = (k) => (it[k] ? `${k}=${M(it[k].v)} [${it[k].tag} filed=${it[k].presentado} ${it[k].form}]` : `${k}=∅`);
  console.log(`agente ${tipo} fin=${fin}: ${['activos', 'pasivos', 'patrimonio', 'patrimonioTotal', 'minoritarios', 'patrimonioTemporal'].map(t).join(' | ')}`);
}

// todos los hechos instantáneos de las últimas fechas
const inst = [];
for (const [tax, tags] of Object.entries(j.facts)) {
  for (const [tag, t] of Object.entries(tags)) {
    for (const [u, arr] of Object.entries(t.units ?? {})) {
      for (const x of arr) if (!x.start && u === 'USD') inst.push({ tax, tag, end: x.end, val: x.val, form: x.form, filed: x.filed, accn: x.accn, fp: x.fp, fy: x.fy });
    }
  }
}
const activos = inst.filter((x) => x.tag === 'Assets');
const fechas = [...new Set(activos.map((x) => x.end))].sort().reverse().slice(0, 4);
console.log(`fechas con Assets: ${fechas.map((f) => `${f}=${M(Math.max(...activos.filter((x) => x.end === f).map((x) => x.val)))}`).join('  ')}`);
for (const f of fechas.slice(0, 2)) {
  const A = activos.filter((x) => x.end === f).sort((a, b) => (a.filed < b.filed ? 1 : -1));
  console.log(`-- Assets en ${f}: ${A.map((x) => `${M(x.val)} (${x.form} filed ${x.filed} accn ${x.accn})`).join('; ')}`);
  const L = inst.filter((x) => x.end === f && /^(Liabilities|LiabilitiesAndStockholdersEquity|StockholdersEquity|StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest|MinorityInterest|TemporaryEquity.*|RedeemableNoncontrolling.*)$/.test(x.tag));
  for (const x of L.sort((a, b) => a.tag.localeCompare(b.tag) || (a.filed < b.filed ? 1 : -1))) console.log(`   ${x.tax}:${x.tag} = ${M(x.val)} (${x.form} filed ${x.filed} accn ${x.accn})`);
}
// todos los hechos de la última fecha del balance usado en la última presentación
const fin = fechas[0];
const accnUlt = activos.filter((x) => x.end === fin).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0]?.accn;
const todos = inst.filter((x) => x.end === fin && x.accn === accnUlt && x.tag !== 'Assets');
console.log(`-- ${todos.length} hechos instantáneos USD en ${fin} (accn ${accnUlt}); taxonomías propias: ${[...new Set(todos.map((x) => x.tax))].join(',')}`);
const vistos = new Set();
for (const x of todos.sort((a, b) => Math.abs(b.val) - Math.abs(a.val))) { const k = x.tax + x.tag; if (vistos.has(k)) continue; vistos.add(k); console.log(`   ${x.tax}:${x.tag} = ${M(x.val)}`); }

// candidatos a explicar la diferencia: Assets − Liabilities − (total equity usado)
const get = (tag) => { const c = inst.filter((x) => x.end === fin && x.tag === tag).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0]; return c?.val ?? null; };
const A = get('Assets'), P = get('Liabilities'), ET = get('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'), EA = get('StockholdersEquity'), MI = get('MinorityInterest');
console.log(`identidad en ${fin}: A=${M(A)} P=${M(P)} ET=${ET == null ? '∅' : M(ET)} EA=${EA == null ? '∅' : M(EA)} MI=${MI == null ? '∅' : M(MI)} A-P-ET=${ET == null ? '∅' : M(A - P - ET)} A-P-EA=${EA == null ? '∅' : M(A - P - EA)} L&E=${get('LiabilitiesAndStockholdersEquity') == null ? '∅' : M(get('LiabilitiesAndStockholdersEquity'))}`);
const gap = A - P - (ET ?? ((EA ?? 0) + (MI ?? 0)));
const uniq = [...vistos].length ? todos.filter((x, i, a) => a.findIndex((y) => y.tax + y.tag === x.tax + x.tag) === i) : [];
console.log(`diferencia a explicar = ${M(gap)}`);
const cercanos = uniq.filter((x) => Math.abs(Math.abs(x.val) - Math.abs(gap)) <= 0.01 * Math.abs(gap));
console.log(`hechos con valor ≈ diferencia (±1 %): ${cercanos.map((x) => `${x.tax}:${x.tag}=${M(x.val)}`).join('; ') || 'ninguno'}`);
const pos = uniq.filter((x) => x.val > 0 && x.val < Math.abs(gap) * 1.05).slice(0, 400);
const sumas = [];
for (let i = 0; i < pos.length; i++) for (let k = i + 1; k < pos.length; k++) if (Math.abs(pos[i].val + pos[k].val - Math.abs(gap)) <= 0.001 * Math.abs(gap)) sumas.push(`${pos[i].tag}+${pos[k].tag}=${M(pos[i].val + pos[k].val)}`);
console.log(`pares que suman la diferencia (±0,1 %): ${sumas.slice(0, 20).join('; ') || 'ninguno'}`);

// balance tal como se presentó (R2..R6.htm del último filing con ese periodo)
const f = (globalThis.__filings ?? []).find((x) => x.a === accnUlt) ?? (globalThis.__filings ?? []).find((x) => x.r === fin);
console.log(`filing del balance: ${f ? `${f.f} ${f.a}` : accnUlt}`);
const acc = (f?.a ?? accnUlt).replace(/-/g, '');
const limpiar = (h) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<\/(tr|p|div|h\d)>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');
for (const r of ['R2', 'R3', 'R4', 'R5']) {
  try {
    const h = await pedir(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc}/${r}.htm`, { headers: cab, tipo: 'texto' });
    const txt = limpiar(h);
    if (/total assets/i.test(txt) && /total liabilities/i.test(txt)) { console.log(`-- ${r}.htm (balance presentado)\n${txt.slice(0, 6000)}`); break; }
    console.log(`(${r}: ${txt.split('\n')[0].slice(0, 80)})`);
  } catch (e) { console.log(`${r} ERROR ${e.message}`); }
}

// instancia XBRL del filing: hechos con dimensiones de patrimonio temporal / participaciones rescatables
for (const a of [accnUlt, '0001193125-26-071966']) {
  const dir = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${a.replace(/-/g, '')}`;
  try {
    const idx = await pedir(`${dir}/index.json`, { headers: cab });
    const nombres = (idx.directory?.item ?? []).map((x) => `${x.name}(${x.size})`);
    console.log(`-- índice ${a}: ${nombres.filter((x) => !/^R\d+\.htm/.test(x)).join(' ')}`);
    const inst = (idx.directory?.item ?? []).map((x) => x.name).find((n) => /_htm\.xml$/.test(n)) ?? (idx.directory?.item ?? []).map((x) => x.name).find((n) => /\.xml$/.test(n) && !/(_cal|_def|_lab|_pre|FilingSummary|MetaLinks)/.test(n));
    if (!inst) { console.log('sin instancia XBRL'); continue; }
    const xml = await pedir(`${dir}/${inst}`, { headers: cab, tipo: 'texto', timeout: 120000 });
    console.log(`instancia ${inst}: ${xml.length} bytes`);
    const ctx = new Map();
    const k0 = xml.search(/<(?:\w+:)?context\b/);
    console.log(`muestra: ${xml.slice(k0, k0 + 700).replace(/\s+/g, ' ')}`);
    for (const m of xml.matchAll(/<(?:\w+:)?context id="([^"]+)">([\s\S]*?)<\/(?:\w+:)?context>/g)) {
      const inst1 = /<(?:\w+:)?instant>([^<]+)</.exec(m[2])?.[1] ?? null;
      const dims = [...m[2].matchAll(/<(?:\w+:)?explicitMember dimension="([^"]+)">([^<]+)</g)].map((d) => `${d[1]}=${d[2]}`);
      const tipadas = [...m[2].matchAll(/<(?:\w+:)?typedMember dimension="([^"]+)"/g)].map((d) => d[1]);
      ctx.set(m[1], { inst: inst1, dims: [...dims, ...tipadas.map((t) => `${t}=<typed>`)] });
    }
    console.log(`contextos: ${ctx.size}`);
    for (const m of xml.matchAll(/<([\w-]+:[\w]*(?:Temporary|Redeemable)[\w]*)\b([^>]*)>([^<]*)</g)) {
      const cr = /contextRef="([^"]+)"/.exec(m[2])?.[1]; const c = ctx.get(cr);
      if (!c?.inst || c.inst < '2025-12-01') continue;
      console.log(`   ${m[1]} ${c.inst} dims=[${c.dims.join('; ')}] val=${m[3]} attrs=${m[2].replace(/contextRef="[^"]+"/, '').trim().slice(0, 80)}`);
    }
  } catch (e) { console.log(`instancia ${a} ERROR ${e.message}`); }
}
