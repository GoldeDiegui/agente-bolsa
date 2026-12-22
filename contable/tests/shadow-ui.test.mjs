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
const m = html.match(/async function loadShadow\(sym\) \{[\s\S]*?\n\}\n/);

function ejecutar({ respuesta, estatico = true }) {
  const box = { innerHTML: '' };
  const ctx = { box, esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), STATIC: estatico, QS: new URLSearchParams(),
    location: { hostname: 'usuario.github.io', pathname: '/repo/' }, urls: [], fetch: async (u) => { ctx.urls.push(u); return respuesta; } };
  ctx.$ = (id) => (id === 'ctbShadow' ? ctx.box : null);
  vm.createContext(ctx); vm.runInContext(m[0] + '\nthis.loadShadow = loadShadow;', ctx);
  return ctx;
}
const doc = (extra = {}) => { const d = JSON.parse(JSON.stringify(construirShadow({ simbolo: 'X', original: { symbol: 'X', name: 'X', verdict: 'Neutral', score: 50, confidence: 0.8, reasons: [], scores: {} }, informe: null, ahora: Date.now() }))); return Object.assign(d, extra); };

test('la función existe y la web solo añade líneas (no elimina funcionalidad)', () => {
  assert.ok(m, 'loadShadow presente');
  assert.match(html, /<div id="ctbShadow"><\/div>/);
  assert.match(html, /loadFin\(symbol\); loadPrice\(symbol\); loadShadow\(symbol\);/);
});
test('sin documento (404) o fuera del modo estático: no muestra nada', async () => {
  const c = ejecutar({ respuesta: { ok: false } }); await c.loadShadow('X'); assert.equal(c.box.innerHTML, '');
  const c2 = ejecutar({ respuesta: { ok: true, json: async () => doc() }, estatico: false }); await c2.loadShadow('X'); assert.equal(c2.box.innerHTML, ''); assert.equal(c2.urls.length, 0);
});
test('con documento: muestra la sección experimental, lee solo la rama contable-datos y escapa el contenido', async () => {
  const d = doc(); d.aviso = 'MODO EXPERIMENTAL … NO interviene en las decisiones reales <img src=x onerror=alert(1)>';
  d.comparacion.incertidumbres = ['<script>alert(1)</script>'];
  const c = ejecutar({ respuesta: { ok: true, json: async () => d } }); await c.loadShadow('A/B');
  assert.match(c.box.innerHTML, /Análisis contable complementario/); assert.match(c.box.innerHTML, /experimental/);
  assert.doesNotMatch(c.box.innerHTML, /<img|<script/); assert.match(c.box.innerHTML, /&lt;script&gt;/);
  assert.match(c.urls[0], /^https:\/\/raw\.githubusercontent\.com\/usuario\/repo\/contable-datos\/shadow\/A%2FB\.json/);
});
test('documento de otro esquema o JSON roto: se ignora', async () => {
  const c = ejecutar({ respuesta: { ok: true, json: async () => ({ esquema: 'otro' }) } }); await c.loadShadow('X'); assert.equal(c.box.innerHTML, '');
  const c2 = ejecutar({ respuesta: { ok: true, json: async () => { throw new Error('json'); } } }); await c2.loadShadow('X'); assert.equal(c2.box.innerHTML, '');
});
test('sin secretos en el frontend: ninguna clave ni token en public/', () => {
  for (const f of fs.readdirSync(path.join(RAIZ, 'public'))) {
    const s = fs.readFileSync(path.join(RAIZ, 'public', f), 'utf8');
    assert.doesNotMatch(s, /sk-ant-|ANTHROPIC_API_KEY\s*[:=]\s*['"]\w|ghp_[A-Za-z0-9]{20}|github_pat_|SEC_USER_AGENT\s*[:=]\s*['"]|FINNHUB_API_KEY\s*[:=]\s*['"]\w/i, `${f}`);
  }
});
