import test from 'node:test';
import assert from 'node:assert/strict';
import { companyFactsSintetico, metaIndustrial, AHORA } from './fixtures.mjs';
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { construirInforme } from '../src/informe.js';
import { narrar } from '../src/narrador/index.js';
import { extraerHechos, aniosPermitidos } from '../src/narrador/hechos.js';
import { validarTexto, renderizar, parsearRespuesta } from '../src/narrador/guardia.js';
import { crearClaude, crearCompatibleOpenAI, elegirProveedor } from '../src/narrador/proveedores.js';

const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };
const informe = () => construirInforme({ sec: normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-09' }) }, metaIndustrial, { ahora: AHORA });
const bueno = { resumen: 'El margen operativo es {{margenOperativo}} y los ingresos suman {{ingresos}} en {{ejercicio}}.', fortalezas: ['ROE de {{roe}}'], debilidades: [], vigilar: ['Revisar la cobertura de datos ({{cobertura}})'] };
const proveedorFalso = (texto, extra = {}) => ({ id: 'falso', modelo: 'm', disponible: () => true, generar: async () => ({ texto, modelo: 'm', uso: { entrada: 1, salida: 1 } }), ...extra });

test('sin proveedor: narrador por reglas, sin IA', async () => {
  const r = await narrar(informe(), { proveedor: null });
  assert.equal(r.origen, 'reglas'); assert.ok(r.texto.resumen);
});
test('IA válida: los marcadores se sustituyen por las cifras reales del informe', async () => {
  const inf = informe();
  const r = await narrar(inf, { proveedor: proveedorFalso(JSON.stringify(bueno)) });
  assert.equal(r.origen, 'ia'); assert.match(r.texto.resumen, /20,0 %/); assert.doesNotMatch(JSON.stringify(r.texto), /\{\{/);
});
test('IA con cifra inventada: rechazada y se usa reglas', async () => {
  const r = await narrar(informe(), { proveedor: proveedorFalso(JSON.stringify({ ...bueno, resumen: 'El margen es del 35 % y crece mucho.' })) });
  assert.equal(r.origen, 'reglas'); assert.equal(r.validacion.ok, false); assert.match(r.validacion.motivos.join(' '), /35/);
});
test('IA con marcador inexistente, JSON roto o recomendación: rechazada', async () => {
  for (const t of [JSON.stringify({ ...bueno, resumen: 'Beneficio {{inventado}}' }), 'esto no es json', JSON.stringify({ ...bueno, resumen: 'Conviene comprar la acción.' }), JSON.stringify({ resumen: 'x' })]) {
    const r = await narrar(informe(), { proveedor: proveedorFalso(t) });
    assert.equal(r.origen, 'reglas', t);
  }
});
test('error del proveedor: fallback a reglas con el motivo', async () => {
  const r = await narrar(informe(), { proveedor: proveedorFalso('', { generar: async () => { throw new Error('HTTP 500'); } }) });
  assert.equal(r.origen, 'reglas'); assert.match(r.aviso, /HTTP 500/);
});
test('el narrador nunca modifica el informe (congelado en profundidad)', async () => {
  const inf = deepFreeze(informe());
  await narrar(inf, { proveedor: proveedorFalso(JSON.stringify(bueno)) });
  await narrar(inf, { proveedor: null });
});
test('años de los periodos se permiten; otros números no', () => {
  const inf = informe(), h = extraerHechos(inf), anios = aniosPermitidos(inf);
  assert.ok(validarTexto({ ...bueno, resumen: 'Ejercicio cerrado en 2023.' }, h, anios).ok);
  assert.equal(validarTexto({ ...bueno, resumen: 'Ejercicio 2031.' }, h, anios).ok, false);
});
test('parsearRespuesta acepta vallas de código', () => assert.deepEqual(parsearRespuesta('```json\n{"a":1}\n```'), { a: 1 }));
test('Claude: petición construida correctamente con fetch inyectado y sin filtrar la clave al informe', async () => {
  let visto;
  const fetchFn = async (url, init) => { visto = { url, init }; return { ok: true, status: 200, json: async () => ({ model: 'claude-haiku-5-5', content: [{ type: 'text', text: JSON.stringify(bueno) }], usage: { input_tokens: 10, output_tokens: 5 } }) }; };
  const p = crearClaude({ apiKey: 'sk-secreta', fetchFn });
  const r = await narrar(informe(), { proveedor: p });
  assert.match(visto.url, /api\.anthropic\.com\/v1\/messages/); assert.equal(visto.init.method, 'POST');
  assert.equal(visto.init.headers['x-api-key'], 'sk-secreta');
  assert.equal(r.origen, 'ia'); assert.equal(r.proveedor, 'claude'); assert.deepEqual(r.uso, { entrada: 10, salida: 5 });
  assert.ok(!JSON.stringify(r).includes('sk-secreta'));
});
test('OpenAI-compatible intercambiable (misma interfaz)', async () => {
  const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ model: 'local', choices: [{ message: { content: JSON.stringify(bueno) } }] }) });
  const p = crearCompatibleOpenAI({ base: 'http://localhost:11434/v1', modelo: 'llama', fetchFn });
  assert.equal((await narrar(informe(), { proveedor: p })).proveedor, 'openai');
});
test('selección: sin clave ni configuración → reglas', () => {
  const k = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  const o = process.env.CONTABLE_OPENAI_MODELO; delete process.env.CONTABLE_OPENAI_MODELO;
  assert.equal(elegirProveedor('auto'), null); assert.equal(elegirProveedor('reglas'), null);
  if (k) process.env.ANTHROPIC_API_KEY = k; if (o) process.env.CONTABLE_OPENAI_MODELO = o;
});
