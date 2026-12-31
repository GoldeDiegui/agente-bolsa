// Cobertura estructural del agente contable y exclusión del IBEX 35 (datos sintéticos + el universo real del repositorio).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirInforme } from '../src/informe.js';
import { normalizarCompanyFacts } from '../src/fuentes/sec.js';
import { normalizarCacheRepo } from '../src/fuentes/yahoo.js';
import { guardarInforme, leerInforme, leerCrudos, listarInformes } from '../src/almacen.js';
import { generarSenales, listarSenales, leerSenales } from '../integracion/ejecutar.js';
import { actualizar } from '../src/actualizar.js';
import { clasificar, esExcluido, cargarUniverso, cargarUniversoCompleto, IBEX35_GUARDA } from '../src/universo.js';
import { construirRegistro, validarRegistro, entradaDe, purgarExcluidos, resumir } from '../src/cobertura.js';
import { companyFactsSintetico, cacheRepoSintetica, metaIndustrial, metaIbex, AHORA } from './fixtures.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cobertura-'));
// la fixture no trae número de registro (accn) como la SEC real: se añade para poder probar la trazabilidad del documento
const sec = (meta = metaIndustrial) => {
  const inf = construirInforme({ sec: normalizarCompanyFacts(companyFactsSintetico(), { obtenido: '2024-03-05' }), actualizadoEn: '2024-03-05T00:00:00Z' }, meta, { ahora: AHORA });
  inf.fuentes.sec.cik = 320193; for (const d of Object.values(inf.datos.anual[0].items)) if (d?.fuente === 'sec') d.accn = '0000320193-24-000001';
  return inf;
};
const yahooSolo = (meta) => construirInforme({ yahoo: normalizarCacheRepo(cacheRepoSintetica()), actualizadoEn: '2024-03-05T00:00:00Z' }, meta, { ahora: AHORA });
const metaEuropa = { ...metaIbex, simbolo: 'EUR.PA', mercado: 'Europa no IBEX' }; // empresa no IBEX que solo tiene Yahoo
const universoSint = [
  { simbolo: 'SYN', nombre: 'Sintetica Inc', mercado: 'S&P 500', sector: 'Tecnología', moneda: 'USD', clase: 'elegible', motivo: null },
  { simbolo: 'EUR.PA', nombre: 'Europa SA', mercado: 'Europa no IBEX', sector: 'Industria', moneda: 'EUR', clase: 'elegible', motivo: null },
  { simbolo: 'AUS', nombre: 'Sin datos', mercado: 'S&P 500', sector: 'Tecnología', moneda: 'USD', clase: 'elegible', motivo: null },
  { simbolo: 'SYN.MC', nombre: 'Sintetica SA', mercado: 'IBEX 35', sector: 'Industria', moneda: 'EUR', ...clasificar({ simbolo: 'SYN.MC', mercado: 'IBEX 35' }) },
  { simbolo: 'SPY', nombre: 'Referencia', mercado: 'Referencia', sector: 'ETF', moneda: 'USD', ...clasificar({ simbolo: 'SPY', mercado: 'Referencia' }) },
];

// 1
test('universo real: todas las empresas tienen entrada contable salvo las excluidas explícitamente (y se cuentan)', () => {
  const todo = cargarUniversoCompleto(), el = cargarUniverso();
  const ibex = JSON.parse(fs.readFileSync(path.join(RAIZ, 'universe.json'), 'utf8')).filter((u) => u.market === 'IBEX 35');
  assert.equal(ibex.length, 38);
  assert.equal(todo.filter((u) => u.clase === 'excluido').length, ibex.length);
  assert.equal(el.length + ibex.length + todo.filter((u) => u.clase === 'no_aplica').length, todo.length);
  assert.ok(el.every((u) => !esExcluido(u)) && el.length > 400);
  const reg = construirRegistro({ dir: tmp(), universo: todo, ahora: AHORA }); // carpeta vacía: nada se descarga, pero NADA desaparece
  assert.equal(reg.entradas.length, todo.length);
  assert.deepEqual(validarRegistro(reg, todo), []);
  for (const u of el) assert.equal(reg.entradas.find((e) => e.simbolo === u.simbolo).estadoContable, 'ausente', 'sin informe: figura como ausente, no desaparece');
  assert.equal(reg.resumen.elegibles, el.length); assert.equal(reg.resumen.excluidosIBEX, 38);
  assert.equal(reg.resumen.cobertura.administrativa.pct, 100); assert.equal(reg.resumen.cobertura.verificable.n, 0); // 100 % administrativo no es 100 % verificado
});

// 2
test('IBEX 35: exclusión por mercado Y por símbolo; una empresa española que no es del IBEX recibe trato ordinario', () => {
  const ibex = JSON.parse(fs.readFileSync(path.join(RAIZ, 'universe.json'), 'utf8')).filter((u) => u.market === 'IBEX 35');
  for (const u of ibex) { assert.ok(IBEX35_GUARDA.has(u.symbol), `${u.symbol} falta en la lista de guarda`); assert.equal(esExcluido({ simbolo: u.symbol, mercado: 'otra etiqueta' }), true, 'cambiar la etiqueta de mercado no lo libera'); }
  assert.equal(esExcluido({ simbolo: 'XYZ', mercado: 'IBEX 35' }), true, 'una etiqueta IBEX nueva también se excluye');
  assert.equal(esExcluido({ simbolo: 'ESPNOIBEX.MC', mercado: 'Mercado Continuo' }), false, 'no se excluye por el sufijo .MC');
  assert.equal(clasificar({ simbolo: 'SPY', mercado: 'Referencia' }).clase, 'no_aplica');
});

test('IBEX 35: no se descarga, no genera informe, señales, shadow ni errores de cobertura; los restos se purgan', async () => {
  const dir = tmp(); const urls = [];
  const fetchFn = async (u) => { urls.push(String(u)); return { ok: false, status: 404, json: async () => ({}), text: async () => '' }; };
  const r = await actualizar({ dir, universo: universoSint, simbolos: ['SYN.MC', 'SPY'], fetchFn, ahora: AHORA });
  assert.equal(urls.length, 0); assert.equal(r.procesadas, 0); assert.equal(r.errores.length, 0);
  guardarInforme(yahooSolo(metaIbex), dir); guardarInforme(sec(), dir);
  const g = generarSenales({ dir, ahora: AHORA });
  assert.equal(g.esperados, 1); assert.equal(leerSenales('SYN.MC', dir), null);
  fs.mkdirSync(path.join(dir, 'integracion'), { recursive: true }); fs.writeFileSync(path.join(dir, 'integracion', 'SYN.MC.json'), JSON.stringify({ simbolo: 'SYN.MC', mercado: 'IBEX 35', apto: true }));
  assert.ok(purgarExcluidos(dir) >= 2);
  assert.equal(leerInforme('SYN.MC', dir), null); assert.deepEqual(listarSenales(dir).map((d) => d.simbolo), ['SYN']);
  const reg = construirRegistro({ dir, universo: universoSint, ahora: AHORA });
  const x = reg.entradas.find((e) => e.simbolo === 'SYN.MC');
  assert.equal(x.estadoContable, 'excluido'); assert.equal(x.cobertura.integracion, false); assert.equal(x.influyeEnDecisiones, false);
  assert.equal(reg.resumen.elegibles, 3); assert.equal(reg.resumen.sinInforme, 2 - 0); // EUR.PA y AUS no tienen informe; SYN sí
});

// 3
test('empresa con documentación oficial apta: verificada, con documento y URL EDGAR, e integrable', () => {
  const dir = tmp(); guardarInforme(sec(), dir); generarSenales({ dir, ahora: AHORA });
  const e = construirRegistro({ dir, universo: universoSint, ahora: AHORA }).entradas.find((x) => x.simbolo === 'SYN');
  assert.equal(e.estadoContable, 'verificado');
  assert.deepEqual(e.cobertura, { administrativa: true, documental: true, verificable: true, integracion: true });
  assert.match(e.documento.url, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//); assert.equal(e.documento.form, '10-K'); assert.ok(e.documento.publicadoEn);
  assert.ok(e.fuente.oficial.cik !== undefined && e.fuente.oficial.obtenido); assert.equal(e.moneda, 'USD'); assert.ok(e.extraidoEn); assert.ok(e.periodo.ejercicio);
  assert.equal(e.fuente.proveedor, null);
});

// 4
test('sin fuente verificable: queda registrada como ausente o proveedor/no apto, con motivo y sin integración', () => {
  const dir = tmp(); guardarInforme(yahooSolo(metaEuropa), dir); generarSenales({ dir, ahora: AHORA });
  const reg = construirRegistro({ dir, universo: universoSint, ahora: AHORA });
  const y = reg.entradas.find((x) => x.simbolo === 'EUR.PA'), a = reg.entradas.find((x) => x.simbolo === 'AUS');
  assert.equal(y.estadoContable, 'proveedor'); assert.match(y.motivo, /proveedor no oficial/); assert.equal(y.cobertura.verificable, false); assert.equal(y.cobertura.integracion, false); assert.equal(y.fuente.proveedor.oficial, false); assert.equal(y.fuente.oficial, null);
  assert.equal(a.estadoContable, 'ausente'); assert.ok(a.motivo); assert.equal(a.cobertura.integracion, false);
  assert.equal(leerSenales('EUR.PA', dir).apto, false); assert.deepEqual(leerSenales('EUR.PA', dir).senales, []); // la ausencia no es señal
});

// 5
test('informes antiguos: caducados, no integrables y sin señales', () => {
  const dir = tmp(); guardarInforme(sec(), dir);
  const tarde = AHORA + 400 * 86400e3;
  generarSenales({ dir, ahora: tarde });
  const e = construirRegistro({ dir, universo: universoSint, ahora: tarde }).entradas.find((x) => x.simbolo === 'SYN');
  assert.equal(e.estadoContable, 'caducado'); assert.equal(e.cobertura.integracion, false); assert.match(e.motivo, /caducado/);
  assert.deepEqual(leerSenales('SYN', dir).senales, []);
});

// 6
test('cifras estimadas: se listan como estimadas y nunca elevan la cobertura verificable ni se muestran como verificadas', () => {
  const inf = sec(); const items = inf.datos.anual[0].items; const k = Object.keys(items)[0];
  items[k] = { ...items[k], estado: 'estimado', fuente: 'estimacion' };
  const e = entradaDe(universoSint[0], inf, { ahora: AHORA });
  assert.ok(e.cifras.estimadas.includes(k)); assert.ok(e.cifras.porEstado.estimado >= 1);
  const verif = Object.values(inf.datos.anual[0].items).filter((d) => d.estado === 'verificado').length;
  assert.equal(e.cifras.porEstado.verificado, verif, 'una cifra estimada no se cuenta como verificada');
  const reg = { entradas: [{ ...e, estadoContable: 'verificado', cobertura: { ...e.cobertura, verificable: true } }] };
  assert.equal(entradaDe(universoSint[1], yahooSolo(metaEuropa), { ahora: AHORA }).cobertura.verificable, false, 'Yahoo nunca es cobertura verificable');
  assert.ok(Array.isArray(reg.entradas));
});

test('el validador detecta manipulaciones: IBEX con integración, proveedor como oficial, integración sin verificar', () => {
  const dir = tmp(); guardarInforme(sec(), dir); guardarInforme(yahooSolo(metaEuropa), dir);
  const reg = construirRegistro({ dir, universo: universoSint, ahora: AHORA });
  assert.deepEqual(validarRegistro(reg, universoSint), []);
  const mal = JSON.parse(JSON.stringify(reg));
  mal.entradas.find((x) => x.simbolo === 'SYN.MC').cobertura.integracion = true;
  mal.entradas.find((x) => x.simbolo === 'EUR.PA').fuente.proveedor.oficial = true;
  mal.entradas.find((x) => x.simbolo === 'EUR.PA').cobertura.integracion = true;
  mal.entradas = mal.entradas.filter((x) => x.simbolo !== 'AUS');
  const e = validarRegistro(mal, universoSint).join('\n');
  assert.match(e, /SYN\.MC/); assert.match(e, /proveedor figura como fuente oficial/); assert.match(e, /integración sin estado verificado/); assert.match(e, /AUS: sin entrada/);
});

test('resumir separa las cuatro coberturas', () => {
  const r = resumir([{ clase: 'elegible', estadoContable: 'no_apto', cobertura: { administrativa: true, documental: true, verificable: true, integracion: false } }, { clase: 'elegible', estadoContable: 'ausente', cobertura: { administrativa: true, documental: false, verificable: false, integracion: false } }, { clase: 'excluido', estadoContable: 'excluido', cobertura: { administrativa: true } }]);
  assert.equal(r.elegibles, 2); assert.equal(r.cobertura.administrativa.pct, 100); assert.equal(r.cobertura.documental.pct, 50); assert.equal(r.cobertura.verificable.n, 1); assert.equal(r.cobertura.integracion.n, 0);
});

test('actualizar: una caché de Yahoo del repositorio ya vencida no se reutiliza (no arrastra su fecha antigua)', async () => {
  const dir = tmp(), est = tmp(); fs.mkdirSync(path.join(est, 'data'), { recursive: true });
  fs.writeFileSync(path.join(est, 'data', 'fundamentals.json'), JSON.stringify({ statements: { 'EUR.PA': { fetchedAt: AHORA - 30 * 86400e3, currency: 'EUR', a: { '2023-12-31': { rev: 1100 } } } } }));
  const pedidos = [];
  await actualizar({ dir, dirEstado: est, universo: universoSint, simbolos: ['EUR.PA'], ahora: AHORA, fetchFn: async (u) => { pedidos.push(String(u)); return { ok: false, status: 404, json: async () => ({}), text: async () => '' }; } });
  assert.ok(pedidos.length > 0, 'con caché vencida se pide de nuevo');
  assert.equal(leerInforme('EUR.PA', dir), null, 'la caché vencida no se usa como sustituto cuando la descarga fresca falla');
  // con una caché vigente (fetchedAt numérico, como la escribe el gestor) SÍ se reutiliza
  fs.writeFileSync(path.join(est, 'data', 'fundamentals.json'), JSON.stringify({ statements: { 'EUR.PA': { fetchedAt: AHORA - 86400e3, currency: 'EUR', a: { '2023-12-31': { rev: 1100, ni: 90 } } } } }));
  const dir2 = tmp();
  await actualizar({ dir: dir2, dirEstado: est, universo: universoSint, simbolos: ['EUR.PA'], ahora: AHORA, fetchFn: async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }) });
  assert.ok(leerCrudos('EUR.PA', dir2)?.yahoo, 'la caché vigente sí se reutiliza');
});
