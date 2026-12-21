// BLK (31-dic-2025): activos 169.998 − pasivos 108.456 − patrimonio total 56.115 = 5.427 M$ (3,19 %), que son DOS hechos dimensionales de patrimonio temporal
// (2.636 + 2.791) que `companyfacts` no publica. Cifras reales del balance presentado; el XML es una instancia sintética con la misma estructura.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extraerTemporalDimensional, construirPatrimonioTemporal, enriquecerPatrimonioTemporal } from '../src/fuentes/sec-instancia.js';
import { verificarBalance } from '../src/calculos.js';

const M = 1e6;
const dato = (v, extra = {}) => ({ v: v * M, estado: 'verificado', fuente: 'sec', tag: 'X', presentado: '2026-11-04', form: '10-Q', obtenido: '2026-12-21', accn: '0001193125-26-447043', ...extra });
const periodo = (extra = {}) => ({ activos: dato(169998), pasivos: dato(108456), patrimonio: dato(55888), patrimonioTotal: dato(56115), minoritarios: dato(227), ...extra });
const ctx = (id, fecha, dims = []) => `<context id="${id}"><entity><identifier scheme="http://www.sec.gov/CIK">0002012383</identifier>${dims.length ? `<segment>${dims.map(([d, m]) => `<xbrldi:explicitMember dimension="${d}">${m}</xbrldi:explicitMember>`).join('')}</segment>` : ''}</entity><period><instant>${fecha}</instant></period></context>`;
const hecho = (tag, c, v) => `<us-gaap:${tag} contextRef="${c}" decimals="-6" id="F_${c}" unitRef="U_USD">${v}</us-gaap:${tag}>`;
const T = 'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests';
const XML10Q = `<xbrl>${ctx('a', '2025-12-31', [['srt:ConsolidatedEntitiesAxis', 'blk:ConsolidatedSponsoredInvestmentProductsMember']])}${ctx('b', '2025-12-31', [['srt:ConsolidatedEntitiesAxis', 'blk:SubCoMember']])}${ctx('c', '2026-09-30', [['srt:ConsolidatedEntitiesAxis', 'blk:ConsolidatedSponsoredInvestmentProductsMember']])}${ctx('d', '2025-12-31', [['srt:ConsolidatedEntitiesAxis', 'blk:X'], ['us-gaap:Y', 'blk:Z']])}${hecho(T, 'a', 2636 * M)}${hecho(T, 'b', 2791 * M)}${hecho(T, 'c', 3850 * M)}${hecho(T, 'd', 99 * M)}</xbrl>`;
const XML10K = XML10Q.replace('srt:ConsolidatedEntitiesAxis">blk:SubCoMember', 'us-gaap:StatementClassOfStockAxis">blk:SubCoMember');

test('BLK: sin el patrimonio temporal la identidad NO cuadra (3,19 %): el control no se relaja', () => {
  const r = verificarBalance(periodo());
  assert.equal(r.estado, 'no_cuadra');
  assert.ok(Math.abs(r.difPct - 0.03192) < 1e-4);
  assert.equal(r.tolerancia, 0.005);
});

test('extracción: solo hechos con UNA dimensión, del instante pedido; ignora otras fechas y combinaciones de dimensiones', () => {
  const h = extraerTemporalDimensional(XML10Q, '2025-12-31');
  assert.deepEqual(h.map((x) => x.v).sort(), [2636 * M, 2791 * M]);
  assert.ok(h.every((x) => x.tag === T));
  assert.equal(extraerTemporalDimensional(XML10Q, '2026-09-30').length, 1);
  assert.equal(extraerTemporalDimensional(XML10Q, '2024-12-31').length, 0);
});

test('la suma de hechos publicados cierra el balance dentro de la tolerancia general, con su trazabilidad', () => {
  const t = construirPatrimonioTemporal(extraerTemporalDimensional(XML10Q, '2025-12-31'), { accn: 'A', archivo: 'blk_htm.xml', presentado: 'p', form: '10-Q', obtenido: 'o' });
  assert.equal(t.v, 5427 * M);
  assert.equal(t.estado, 'calculado'); assert.equal(t.fuente, 'sec'); assert.equal(t.componentes.length, 2); assert.equal(t.tag, T); assert.equal(t.archivo, 'blk_htm.xml');
  const r = verificarBalance(periodo({ patrimonioTemporal: t }));
  assert.equal(r.estado, 'cuadra'); assert.ok(r.difPct <= 0.005); assert.match(r.via, /patrimonio temporal/);
});

const servidor = (xml, log = []) => async (url) => {
  log.push(url);
  if (url.endsWith('/index.json')) return { ok: true, status: 200, json: async () => ({ directory: { item: [{ name: 'blk-20260930.htm' }, { name: 'blk-20260930_cal.xml' }, { name: 'blk-20260930_htm.xml' }] } }) };
  if (url.endsWith('_htm.xml')) return { ok: true, status: 200, text: async () => xml };
  return { ok: false, status: 404 };
};

test('enriquecimiento: consulta el filing solo cuando la identidad no cuadra y deja el dato trazable', async () => {
  const sec = { anual: { '2025-12-31': periodo() }, trimestral: {} };
  const log = [];
  const notas = await enriquecerPatrimonioTemporal(sec, '0002012383', { fetchFn: servidor(XML10Q, log) });
  const t = sec.anual['2025-12-31'].patrimonioTemporal;
  assert.equal(t.v, 5427 * M); assert.equal(t.accn, '0001193125-26-447043');
  assert.match(notas[0], /cierra la identidad/);
  assert.equal(verificarBalance(sec.anual['2025-12-31']).estado, 'cuadra');
  assert.equal(log.length, 2);
});

test('variante del 10-K: otra dimensión (clase de acción) para el mismo componente', async () => {
  const sec = { anual: { '2025-12-31': periodo() }, trimestral: {} };
  await enriquecerPatrimonioTemporal(sec, '0002012383', { fetchFn: servidor(XML10K) });
  assert.equal(sec.anual['2025-12-31'].patrimonioTemporal?.v, 5427 * M);
});

test('no toca empresas que ya cuadran (ninguna petición) ni las que ya informan patrimonio temporal', async () => {
  const log = [];
  const ok = { anual: { '2025-12-31': periodo({ patrimonioTotal: dato(61542) }) }, trimestral: {} };
  assert.deepEqual(await enriquecerPatrimonioTemporal(ok, '1', { fetchFn: servidor(XML10Q, log) }), []);
  const con = { anual: { '2025-12-31': periodo({ patrimonioTemporal: dato(5427) }) }, trimestral: {} };
  await enriquecerPatrimonioTemporal(con, '1', { fetchFn: servidor(XML10Q, log) });
  assert.equal(log.length, 0);
});

test('si el valor hallado NO cierra la identidad, no se usa (sin cifras residuales ni ajustes)', async () => {
  const sec = { anual: { '2025-12-31': periodo({ activos: dato(175000) }) }, trimestral: {} };
  const notas = await enriquecerPatrimonioTemporal(sec, '1', { fetchFn: servidor(XML10Q) });
  assert.equal(sec.anual['2025-12-31'].patrimonioTemporal, undefined);
  assert.match(notas[0], /no cierra la identidad/);
  assert.equal(verificarBalance(sec.anual['2025-12-31']).estado, 'no_cuadra');
});

test('un fallo de red no rompe nada y se declara; sin hechos dimensionales tampoco se inventa nada', async () => {
  const s1 = { anual: { '2025-12-31': periodo() }, trimestral: {} };
  const n1 = await enriquecerPatrimonioTemporal(s1, '1', { fetchFn: async () => ({ ok: false, status: 404 }) });
  assert.match(n1[0], /no se pudo leer/); assert.equal(s1.anual['2025-12-31'].patrimonioTemporal, undefined);
  const s2 = { anual: { '2025-12-31': periodo() }, trimestral: {} };
  const n2 = await enriquecerPatrimonioTemporal(s2, '1', { fetchFn: servidor('<xbrl></xbrl>') });
  assert.match(n2[0], /sin patrimonio temporal dimensional/); assert.equal(s2.anual['2025-12-31'].patrimonioTemporal, undefined);
});

test('periodo sin accession (datos de Yahoo o crudos antiguos): no se consulta nada', async () => {
  const p = periodo(); delete p.activos.accn;
  const log = [];
  await enriquecerPatrimonioTemporal({ anual: { '2025-12-31': p }, trimestral: {} }, '1', { fetchFn: servidor(XML10Q, log) });
  assert.equal(log.length, 0);
});

test('contrato: el informe con patrimonio temporal dimensional es válido; se rechaza si la suma no coincide con sus componentes', async () => {
  const { construirInforme, validarInforme } = await import('../src/informe.js');
  const { ESTADOS } = await import('../src/modelo.js');
  const t = construirPatrimonioTemporal(extraerTemporalDimensional(XML10Q, '2025-12-31'), { accn: 'A', archivo: 'f', presentado: 'p', form: '10-K', obtenido: '2026-12-21' });
  const base = (tt) => {
    const mk = (n) => ({ v: n * M, estado: ESTADOS.VERIFICADO, fuente: 'sec', tag: 'T', presentado: '2026-02-25', form: '10-K', obtenido: '2026-12-21', accn: 'A' });
    const anual = { '2025-12-31': { ingresos: mk(24000), beneficioNeto: mk(6000), resultadoOperativo: mk(9000), flujoOperativo: mk(5000), activos: mk(169998), pasivos: mk(108456), patrimonio: mk(55888), patrimonioTotal: mk(56115), minoritarios: mk(227), patrimonioTemporal: tt } };
    return construirInforme({ sec: { fuente: 'sec', obtenido: '2026-12-21', moneda: 'USD', anual, trimestral: {}, reexpresiones: [] }, actualizadoEn: '2026-12-21T00:00:00Z' }, { simbolo: 'BLK', nombre: 'BlackRock', mercado: 'S&P 500', perfil: 'financiero' }, { ahora: Date.parse('2026-12-21') });
  };
  assert.equal(validarInforme(base(t)).ok, true, JSON.stringify(validarInforme(base(t)).errores));
  const mal = validarInforme(base({ ...t, v: t.v + 1e9 }));
  assert.equal(mal.ok, false); assert.match(mal.errores.join(' '), /solo caben cifras originales/);
});

test('validar-real: un informe rechazado por el contrato es un BLOQUEANTE (exit 1), no un «fallo de descarga»; un fallo de red sigue siendo no concluyente (exit 2)', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const cli = path.resolve(import.meta.dirname, '../cli.js');
  const correr = (error) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'blk-'));
    fs.writeFileSync(path.join(d, 'ultima-ejecucion.json'), JSON.stringify({ errores: [{ simbolo: 'BLK', error }] }));
    return spawnSync('node', [cli, 'validar-real', 'BLK', `--dir=${d}`], { encoding: 'utf8' });
  };
  const inval = correr('informe no válido: datos.anual[0].items.patrimonioTemporal: en «datos» solo caben cifras originales');
  assert.equal(inval.status, 1); assert.match(inval.stdout, /BLOQUEANTE BLK: informe-valido/);
  const red = correr('SEC: HTTP 503');
  assert.equal(red.status, 2);
});
