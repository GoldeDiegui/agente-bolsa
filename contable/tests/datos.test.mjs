// Datos: sin credenciales en los ficheros generados, procedencia en cada dato original y ausentes que nunca se vuelven cero.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.CONTABLE_YAHOO_PER_MIN = '100000'; process.env.SEC_PER_MIN = '100000'; process.env.CONTABLE_ESPERA_MS = '1';
const { companyFactsSintetico, yahooSintetico, metaIndustrial, AHORA } = await import('./fixtures.mjs');
const { actualizar } = await import('../src/actualizar.js');
const { listarInformes } = await import('../src/almacen.js');
const { narrar } = await import('../src/narrador/index.js');
const { crearClaude } = await import('../src/narrador/proveedores.js');
const { verificarInforme, resumenValidacion, aMarkdown } = await import('../src/validacion.js');
const { ESTADOS } = await import('../src/modelo.js');

const SECRETO = 'sk-ant-SECRETO-DE-PRUEBA-123456';
const resp = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => (typeof j === 'string' ? j : JSON.stringify(j)), headers: { getSetCookie: () => ['sesion=COOKIE-SECRETA'] } });
const universo = [
  { simbolo: 'AAA', nombre: 'A Inc', mercado: 'S&P 500', sector: 'Tecnología', perfil: 'industrial', tasaLegal: 0.21, moneda: 'USD' },
  { simbolo: 'BBB.PA', nombre: 'B SA', mercado: 'Europa no IBEX', sector: 'Industria', perfil: 'industrial', tasaLegal: 0.25, moneda: 'EUR' },
];
const fetchFalso = async (url) => {
  if (url.includes('company_tickers')) return resp({ 0: { ticker: 'AAA', cik_str: 1 } });
  if (url.includes('companyfacts')) return resp(companyFactsSintetico());
  if (url.includes('fc.yahoo.com')) return { ok: true, status: 200, headers: { getSetCookie: () => ['sesion=COOKIE-SECRETA'] } };
  if (url.includes('getcrumb')) return resp('CRUMB-SECRETO');
  if (url.includes('timeseries')) return resp({ timeseries: { result: yahooSintetico('BBB.PA') } });
  if (url.includes('anthropic')) return resp({ model: 'claude-haiku-5-5', content: [{ type: 'text', text: '{"resumen":"Margen {{margenOperativo}}","fortalezas":[],"debilidades":[],"vigilar":[]}' }], usage: { input_tokens: 1, output_tokens: 1 } });
  throw new Error('URL inesperada ' + url);
};
const todosLosFicheros = (d) => fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, f)).filter((f) => fs.statSync(f).isFile());

test('ningún fichero generado contiene claves, cookies, crumb ni cabeceras de autenticación', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-'));
  process.env.ANTHROPIC_API_KEY = SECRETO; process.env.SEC_USER_AGENT = 'Prueba contacto-secreto@example.org';
  try {
    await actualizar({ dir, universo, fetchFn: fetchFalso, ahora: AHORA });
    for (const i of listarInformes(dir)) {
      const r = await narrar(i, { proveedor: crearClaude({ apiKey: SECRETO, fetchFn: fetchFalso }) });
      assert.equal(r.origen, 'ia');
      fs.writeFileSync(path.join(dir, 'informes', i.empresa.simbolo + '.json'), JSON.stringify({ ...i, interpretacion: r }));
    }
    const ficheros = todosLosFicheros(dir); assert.ok(ficheros.length >= 5);
    for (const f of ficheros) {
      const t = fs.readFileSync(f, 'utf8');
      for (const mal of [SECRETO, 'COOKIE-SECRETA', 'CRUMB-SECRETO', 'x-api-key', 'sk-ant-', /bearer\s/i, /authorization/i, 'contacto-secreto']) assert.ok(typeof mal === 'string' ? !t.includes(mal) : !mal.test(t), `${path.basename(f)} contiene ${mal}`);
    }
  } finally { delete process.env.ANTHROPIC_API_KEY; delete process.env.SEC_USER_AGENT; }
});

test('procedencia: todo dato original lleva fuente, etiqueta y fecha de obtención', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-'));
  await actualizar({ dir, universo, fetchFn: fetchFalso, ahora: AHORA });
  let n = 0;
  for (const i of listarInformes(dir)) JSON.stringify(i.datos, (k, v) => { if (v && typeof v === 'object' && 'estado' in v && 'v' in v) { n++; assert.ok(v.fuente && v.tag && v.obtenido, `${i.empresa.simbolo}: dato sin procedencia`); } return v; });
  assert.ok(n > 100);
});

test('ausentes: nunca se convierten en cero y las métricas dependientes quedan sin valor', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-'));
  await actualizar({ dir, universo, fetchFn: fetchFalso, ahora: AHORA });
  const ibex = listarInformes(dir).find((i) => i.empresa.simbolo === 'BBB.PA');
  assert.ok(ibex.calidadDatos.ausentes.length > 0);
  for (const a of ibex.calculos.anual) for (const m of Object.values(a.metricas)) if ([ESTADOS.AUSENTE, ESTADOS.NO_SIGNIFICATIVO, ESTADOS.NO_APLICA].includes(m.estado)) assert.equal(m.v, null);
  const it = ibex.datos.anual[0].items;
  for (const k of ibex.calidadDatos.ausentes) assert.ok(!it[k] || it[k].v === null, `${k} debería estar ausente`);
  assert.equal(ibex.calculos.anual[0].metricas.ndEbitda.v, null); // sin deuda ni caja en Yahoo sintético
});

test('validación manual: coincide con el informe y detecta una métrica manipulada', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-'));
  await actualizar({ dir, universo, fetchFn: fetchFalso, ahora: AHORA });
  const lista = listarInformes(dir).map((i) => verificarInforme(i));
  assert.deepEqual(resumenValidacion(lista).fallos, []);
  const sec = listarInformes(dir).find((i) => i.empresa.simbolo === 'AAA');
  const mal = structuredClone(sec); mal.calculos.anual[0].metricas.margenNeto.v += 0.01;
  assert.ok(resumenValidacion([verificarInforme(mal)]).fallos.some((f) => /margenNeto/.test(f)));
  const mal2 = structuredClone(sec); mal2.calculos.anual[0].metricas.ndEbitda = { v: 0, estado: ESTADOS.AUSENTE };
  assert.ok(resumenValidacion([verificarInforme(mal2)]).fallos.some((f) => /sin-valores-fantasma/.test(f)));
  assert.match(aMarkdown(lista), /Ausentes:/);
});

test('validación manual: comparación con cifras de referencia de la memoria anual', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-'));
  await actualizar({ dir, universo, fetchFn: fetchFalso, ahora: AHORA });
  const inf = listarInformes(dir).find((i) => i.empresa.simbolo === 'AAA');
  const bien = verificarInforme(inf, { refs: { AAA: { fin: '2023-12-31', valores: { ingresos: 1464.1, margenOperativo: 0.2, beneficioNeto: null } } } });
  assert.equal(bien.referencias.length, 2); assert.ok(bien.referencias.every((r) => r.ok));
  const mal = verificarInforme(inf, { refs: { AAA: { fin: '2023-12-31', valores: { ingresos: 1500 } } } });
  assert.equal(mal.referencias[0].ok, false);
});
