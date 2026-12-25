// Interfaz: la sección «Análisis contable complementario» (public/index.html) se carga de forma diferida, escapa el contenido, no muestra nada si no hay datos
// y no introduce claves ni secretos. Se ejecuta la función real extraída de la página con un DOM mínimo simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { construirShadow } from '../shadow/shadow.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(RAIZ, 'public', 'index.html'), 'utf8');
const m = html.match(/async function loadShadow\(sym, seq, actual\) \{[\s\S]*?\n\}\n/);

function ejecutar({ respuesta, estatico = true, detailSeq = 1 }) {
  const box = { innerHTML: '' };
  const ctx = { box, esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), STATIC: estatico, detailSeq, Date, QS: new URLSearchParams(),
    location: { hostname: 'usuario.github.io', pathname: '/repo/' }, urls: [], fetch: async (u) => { ctx.urls.push(u); return respuesta; } };
  ctx.$ = (id) => (id === 'ctbShadow' ? ctx.box : null);
  vm.createContext(ctx); vm.runInContext(m[0] + '\nthis.loadShadow = loadShadow;', ctx);
  return ctx;
}
const doc = (extra = {}) => { const d = JSON.parse(JSON.stringify(construirShadow({ simbolo: 'X', original: { symbol: 'X', name: 'X', verdict: 'Neutral', score: 50, confidence: 0.8, reasons: [], scores: {} }, informe: null, ahora: Date.now() }))); return Object.assign(d, extra); };

test('la función existe y la web solo añade líneas (no elimina funcionalidad)', () => {
  assert.ok(m, 'loadShadow presente');
  assert.match(html, /<div id="ctbShadow"><\/div>/);
  assert.match(html, /loadFin\(symbol\); loadPrice\(symbol\); loadShadow\(symbol, seq, a\);/);
});
test('sin documento (404) o fuera del modo estático: no muestra nada', async () => {
  const c = ejecutar({ respuesta: { ok: false } }); await c.loadShadow('X', 1); assert.equal(c.box.innerHTML, '');
  const c2 = ejecutar({ respuesta: { ok: true, json: async () => doc() }, estatico: false }); await c2.loadShadow('X', 1); assert.equal(c2.box.innerHTML, ''); assert.equal(c2.urls.length, 0);
});
test('con documento: muestra la sección experimental, lee solo la rama contable-datos y escapa el contenido', async () => {
  const d = doc(); d.simbolo = 'A/B'; d.aviso = 'MODO EXPERIMENTAL … NO interviene en las decisiones reales <img src=x onerror=alert(1)>';
  d.comparacion.incertidumbres = ['<script>alert(1)</script>'];
  const c = ejecutar({ respuesta: { ok: true, json: async () => d } }); await c.loadShadow('A/B', 1);
  assert.match(c.box.innerHTML, /Comparación contable detallada/); assert.match(c.box.innerHTML, /referencia/);
  assert.doesNotMatch(c.box.innerHTML, /<img|<script/); assert.match(c.box.innerHTML, /&lt;script&gt;/);
  assert.match(c.urls[0], /^https:\/\/raw\.githubusercontent\.com\/usuario\/repo\/contable-datos\/shadow\/A%2FB\.json/);
});
test('documento de otro esquema o JSON roto: se ignora', async () => {
  const c = ejecutar({ respuesta: { ok: true, json: async () => ({ esquema: 'otro' }) } }); await c.loadShadow('X', 1); assert.equal(c.box.innerHTML, '');
  const c2 = ejecutar({ respuesta: { ok: true, json: async () => { throw new Error('json'); } } }); await c2.loadShadow('X', 1); assert.equal(c2.box.innerHTML, '');
});
test('sin secretos en el frontend: ninguna clave ni token en public/', () => {
  for (const f of fs.readdirSync(path.join(RAIZ, 'public'))) {
    const s = fs.readFileSync(path.join(RAIZ, 'public', f), 'utf8');
    assert.doesNotMatch(s, /sk-ant-|ANTHROPIC_API_KEY\s*[:=]\s*['"]\w|ghp_[A-Za-z0-9]{20}|github_pat_|SEC_USER_AGENT\s*[:=]\s*['"]|FINNHUB_API_KEY\s*[:=]\s*['"]\w/i, `${f}`);
  }
});

test('documentos obsoletos, de otro valor o de una ficha que ya no está abierta no se muestran (carrera entre fichas)', async () => {
  const viejo = doc(); viejo.generadoEn = new Date(Date.now() - 30 * 86400e3).toISOString();
  const c1 = ejecutar({ respuesta: { ok: true, json: async () => viejo } }); await c1.loadShadow('X', 1); assert.equal(c1.box.innerHTML, '', 'comparación obsoleta');
  const otro = doc(); otro.simbolo = 'OTRO';
  const c2 = ejecutar({ respuesta: { ok: true, json: async () => otro } }); await c2.loadShadow('X', 1); assert.equal(c2.box.innerHTML, '', 'documento de otro valor');
  const c3 = ejecutar({ respuesta: { ok: true, json: async () => doc() }, detailSeq: 2 }); await c3.loadShadow('X', 1); assert.equal(c3.box.innerHTML, '', 'la ficha cambió mientras se descargaba');
});

const bloque = html.match(/const CTB_ESTADOS[\s\S]*?\n\}\nfunction renderContable[\s\S]*?\n\}\n/)[0];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ctx = { esc }; vm.createContext(ctx); vm.runInContext(bloque + '\nthis.renderContable = renderContable; this.ctbOriginalNote = ctbOriginalNote;', ctx);
const integ = (extra = {}) => ({ estado: 'aplicado', ejercicio: 'FY2025', calidad: 'alto', original: { verdict: 'Atractiva', score: 71, confidence: 0.8 }, integrado: { verdict: 'Neutral', score: 68, confidence: 0.75 }, ajuste: { puntos: -3, riesgo: -3, fortaleza: 0, confianza: -0.05 },
  usadas: [{ id: 'r', tipo: 'riesgo', texto: 'Deuda alta <b>x</b>', confianza: 'alta', puntos: -1.25, evidencia: [{ metrica: 'ndEbitda', valor: 3.4, unidad: 'veces', periodo: '2025-12-31', fuente: 'sec', estado: 'calculado' }] }], revisiones: [{ id: 'i', texto: 'Inventarios', motivo: 'anomalía contable', dimension: 'calidad_beneficios' }], contrastes: [], cambios: ['Veredicto: Atractiva → Neutral'], limitaciones: [], ...extra });
test('interfaz integrada: muestra original frente a integrado, riesgos con evidencia y revisiones, y escapa el contenido', () => {
  const h = ctx.renderContable({ integracion: integ() });
  assert.match(h, /Atractiva 71\/100/); assert.match(h, /Neutral 68\/100/); assert.match(h, /Riesgos detectados/); assert.match(h, /A revisar/); assert.match(h, /sec/);
  assert.doesNotMatch(h, /<b>x<\/b>/); assert.match(h, /&lt;b&gt;x/);
  assert.match(ctx.ctbOriginalNote({ integracion: integ() }), /antes de la contabilidad: Atractiva 71/);
  assert.equal(ctx.ctbOriginalNote({ integracion: integ({ integrado: { verdict: 'Atractiva', score: 71, confidence: 0.8 } }) }), '');
});
test('interfaz integrada: sin informe apto se dice que no hay influencia, sin tratarlo como señal negativa; sin integración no se muestra nada', () => {
  const h = ctx.renderContable({ integracion: { estado: 'no_apto', motivo: 'sin fuente oficial' } });
  assert.match(h, /sin influencia/); assert.match(h, /ni se interpreta como una señal negativa/);
  assert.equal(ctx.renderContable({}), ''); assert.equal(ctx.renderContable(null), '');
});

test('carrera: una ficha lenta no pisa a la que se abrió después', async () => {
  const fn = html.match(/let detailSeq = 0;[\s\S]*?\n\}\n/)[0];
  const sheet = { innerHTML: '' }, ids = { sheet, modal: { classList: { add() {}, remove() {} } }, xbtn: {} };
  let liberar; const lenta = new Promise((r) => { liberar = r; });
  const an = (s) => ({ symbol: s, name: 'N' + s, market: 'm', sector: 's', verdict: 'Neutral', score: 50, scores: {}, reasons: [], confidence: 0.7 });
  const c = { $: (id) => ids[id] ?? { innerHTML: '', onclick: null }, STATIC: true, STATE: { analyses: { B: an('B') } }, stateUrl: () => 'x/state.json', fetch: () => lenta, NAMES: {}, esc, vdBadge: () => '', chRange: 63, renderContable: () => '', ctbOriginalNote: () => '', loadFin() {}, loadPrice() {}, loadShadow() {}, closeDetail() {}, document: { querySelectorAll: () => [] }, ALL_AN: null, Promise };
  vm.createContext(c); vm.runInContext(fn + '\nthis.openDetail = openDetail;', c);
  const a = c.openDetail('A');            // A no está en el estado: espera la descarga
  await c.openDetail('B');                // B se pinta enseguida
  assert.match(sheet.innerHTML, /NB/);
  liberar({ ok: true, json: async () => ({ analyses: { A: an('A') } }) }); await a;
  assert.match(sheet.innerHTML, /NB/, 'la respuesta tardía de A no debe sustituir a B'); assert.doesNotMatch(sheet.innerHTML, /NA/);
});

test('sincronización: si el original de la comparación no coincide con el vigente se avisa, y si coincide no', async () => {
  const d = doc(); d.simbolo = 'X';
  const run = async (actual) => { const c = ejecutar({ respuesta: { ok: true, json: async () => d } }); await c.loadShadow('X', 1, actual); return c.box.innerHTML; };
  assert.match(await run({ integracion: { original: { verdict: 'Atractiva', score: 80 } } }), /se calculó con un análisis anterior/);
  assert.doesNotMatch(await run({ integracion: { original: { verdict: d.original.verdict, score: d.original.score } } }), /análisis anterior/);
  assert.doesNotMatch(await run(undefined), /análisis anterior/);
});
