// Pruebas del programador horario (scripts/gestor-horario.js) con reloj y API de GitHub simulados: no hay red, no hay ciclos reales,
// no se toca ninguna cartera. Cubren encadenamiento, duplicados, cancelaciones por concurrencia, retrasos, fallos y cambios de horario.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseFranjaUTC, esFranjaTrade, franjaDeEstaHora, primeraFranjaFutura, siguienteFranjaTrade, estaEnVentanaDeDespacho,
  TOLERANCIA_RETRASO_MS, controlar, validarPasada, crearTraza, horaMadrid, tituloGestor, despacharConReintentos, crearApi,
} from '../scripts/gestor-horario.js';
import { openMarkets } from '../hours.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const MIN = 60e3;

// ---------- mundo simulado ----------
function mundo({ inicio, gestorFalla = () => false, controladorFalla = () => false, cancelarGestor = () => false, listadoFalla = false }) {
  let t = Date.parse(inicio);
  let idSeq = 1000;
  const gestorRuns = [];      // pasadas pedidas al gestor
  const controladores = [];   // controladores pedidos (cadena)
  const despachos = [];
  const rj = { ahora: () => new Date(t), dormir: async (ms) => { t += Math.max(0, ms); } };
  const api = {
    async despachar(workflow, inputs) {
      const ahora = new Date(t);
      despachos.push({ workflow, inputs, en: ahora.toISOString() });
      if (workflow === 'gestor.yml') {
        if (gestorFalla(inputs, gestorRuns.length)) throw new Error('GitHub rechazó gestor.yml (HTTP 500).');
        const n = gestorRuns.filter((r) => r.titulo === tituloGestor(inputs.modo, inputs.franja_utc)).length;
        const run = { id: ++idSeq, titulo: tituloGestor(inputs.modo, inputs.franja_utc), inputs, en: ahora.toISOString(), creada: ahora.toISOString(), estado: 'completed', conclusion: cancelarGestor(inputs, n) ? 'cancelled' : 'success' };
        gestorRuns.push(run);
      } else {
        if (controladorFalla(inputs)) throw new Error('GitHub rechazó gestor-horario.yml (HTTP 503).');
        controladores.push({ inputs, en: ahora.toISOString() });
      }
    },
    async ejecuciones(workflow) {
      if (listadoFalla) throw new Error('HTTP 502');
      return workflow === 'gestor.yml' ? gestorRuns.map((r) => ({ id: r.id, estado: r.estado, conclusion: r.conclusion, titulo: r.titulo, creada: r.creada })) : [];
    },
  };
  return { rj, api, gestorRuns, controladores, despachos, ahora: () => new Date(t) };
}
const silencio = (rj) => { const salida = []; const traza = crearTraza({ reloj: rj, salida: (l) => salida.push(JSON.parse(l)) }); return { traza, salida }; };

/** Recorre toda la cadena: arranque por cron (sin franja) y luego cada controlador pendiente, como haría GitHub. */
async function recorrerCadena(m, { entrada = {}, max = 40, evento = 'schedule' } = {}) {
  const { traza, salida } = silencio(m.rj);
  const fallos = [];
  let env = { EVENT: evento, ...entrada };
  for (let i = 0; i < max; i++) {
    const antes = m.controladores.length;
    const r = await controlar({ env, api: m.api, rj: m.rj, traza });
    if (r.fallo) fallos.push(r.fallo);
    if (m.controladores.length === antes) break;
    const sig = m.controladores[m.controladores.length - 1];
    env = { EVENT: 'workflow_dispatch', INPUT_FRANJA_UTC: sig.inputs.franja_utc };
  }
  return { salida, fallos };
}

// ---------- franjas ----------
test('parseFranjaUTC valida formato y fecha real', () => {
  assert.equal(parseFranjaUTC('2026-12-29T08:23:00Z').toISOString(), '2026-12-29T08:23:00.000Z');
  assert.throws(() => parseFranjaUTC('2026-12-29T08:00:00Z'));
  assert.throws(() => parseFranjaUTC('2026-02-30T08:23:00Z'));
});

test('solo son franjas válidas lunes-viernes de 07:23 a 21:23 UTC', () => {
  assert.equal(esFranjaTrade(new Date('2026-12-28T07:23:00Z')), true);
  assert.equal(esFranjaTrade(new Date('2026-12-28T21:23:00Z')), true);
  assert.equal(esFranjaTrade(new Date('2026-12-28T06:23:00Z')), false);
  assert.equal(esFranjaTrade(new Date('2026-12-28T22:23:00Z')), false);
  assert.equal(esFranjaTrade(new Date('2026-12-26T12:23:00Z')), false);
  assert.equal(esFranjaTrade(new Date('2026-12-27T12:23:00Z')), false);
});

test('calcula la siguiente franja sin saltarse horas y se detiene al cierre', () => {
  const now = new Date('2026-12-29T08:01:00Z');
  assert.equal(franjaDeEstaHora(now).toISOString(), '2026-12-29T08:23:00.000Z');
  assert.equal(primeraFranjaFutura(now).toISOString(), '2026-12-29T08:23:00.000Z');
  assert.equal(siguienteFranjaTrade(new Date('2026-12-29T08:23:00Z')).toISOString(), '2026-12-29T09:23:00.000Z');
  assert.equal(siguienteFranjaTrade(new Date('2026-12-29T21:23:00Z')), null);
  assert.equal(primeraFranjaFutura(new Date('2026-12-29T21:30:00Z')), null);
  assert.equal(siguienteFranjaTrade(new Date('2026-12-25T21:23:00Z')), null, 'viernes 21:23 cierra la semana');
});

test('rechaza disparos atrasados más de 15 minutos y acepta los cercanos a su franja', () => {
  const slot = new Date('2026-12-29T08:23:00Z');
  assert.equal(TOLERANCIA_RETRASO_MS, 15 * MIN);
  assert.equal(estaEnVentanaDeDespacho(slot, new Date('2026-12-29T08:22:30Z')), true);
  assert.equal(estaEnVentanaDeDespacho(slot, new Date('2026-12-29T08:38:00Z')), true);
  assert.equal(estaEnVentanaDeDespacho(slot, new Date('2026-12-29T08:38:01Z')), false);
});

// ---------- cobertura de mercado: sin huecos en ningún día del año, con todos los cambios de hora ----------
test('las franjas 07:23-21:23 UTC cubren sin huecos la sesión de Madrid y Nueva York todos los días (verano, invierno y semanas desajustadas)', () => {
  let dias = 0, cerrados = 0;
  for (let d = Date.UTC(2026, 6, 1); d < Date.UTC(2028, 0, 1); d += 86400e3) {
    const fecha = new Date(d), dow = fecha.getUTCDay();
    // minutos con mercado abierto de ese día
    let primero = null, ultimo = null;
    for (let m = 0; m < 1440; m++) if (openMarkets(d + m * MIN).length) { primero ??= m; ultimo = m; }
    if (dow === 0 || dow === 6) { assert.equal(primero, null, `${fecha.toISOString().slice(0, 10)}: fin de semana abierto`); cerrados++; continue; }
    assert.notEqual(primero, null, `${fecha.toISOString().slice(0, 10)}: sin mercado`);
    const franjas = [];
    for (let h = 7; h <= 21; h++) { const f = new Date(d + (h * 60 + 23) * MIN); assert.equal(esFranjaTrade(f), true); if (openMarkets(f).length) franjas.push(h * 60 + 23); }
    const etiqueta = fecha.toISOString().slice(0, 10);
    assert.ok(franjas.length >= 12, `${etiqueta}: pocas franjas con mercado (${franjas.length})`);
    assert.ok(franjas[0] - primero <= 60, `${etiqueta}: la primera franja llega ${franjas[0] - primero} min después de la apertura`);
    assert.ok(ultimo - franjas.at(-1) <= 60, `${etiqueta}: la última franja queda ${ultimo - franjas.at(-1)} min antes del cierre`);
    for (let i = 1; i < franjas.length; i++) assert.equal(franjas[i] - franjas[i - 1], 60, `${etiqueta}: hueco entre franjas`);
    // ninguna franja posterior al cierre de Nueva York con mercado abierto: la guarda es gate.js, aquí solo se comprueba que el cierre cae dentro de 07:23-21:23
    assert.ok(ultimo < 22 * 60 + 23, `${etiqueta}: hay sesión después de la última franja`);
    dias++;
  }
  assert.equal(dias + cerrados, 549, 'se recorrieron los 549 días de julio de 2026 a diciembre de 2027');
  assert.ok(dias === 393 && cerrados === 156);
});

// ---------- cadena completa ----------
test('la cadena atiende las 15 franjas del día, una vez cada una, y se detiene sola al cierre', async () => {
  const m = mundo({ inicio: '2026-12-28T07:24:10Z' });
  const { salida, fallos } = await recorrerCadena(m);
  assert.deepEqual(fallos, []);
  const trade = m.despachos.filter((d) => d.workflow === 'gestor.yml');
  assert.equal(trade.length, 15);
  assert.deepEqual(trade.map((d) => d.inputs.franja_utc.slice(11, 13)), Array.from({ length: 15 }, (_, i) => String(7 + i).padStart(2, '0')));
  for (const d of trade) {
    assert.equal(d.inputs.modo, 'trade'); assert.equal(d.inputs.origen, 'github-chain');
    const retraso = Date.parse(d.en) - Date.parse(d.inputs.franja_utc);
    assert.ok(retraso >= -60e3 && retraso <= 2 * MIN, `pasada fuera de su franja (${retraso} ms)`);
  }
  assert.equal(new Set(trade.map((d) => d.inputs.franja_utc)).size, 15, 'ninguna franja duplicada');
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor-horario.yml').length, 14, 'cada controlador lanza exactamente al siguiente; el último, ninguno');
  assert.ok(salida.some((l) => l.evento === 'cadena_detenida' && /última franja/.test(l.motivo)));
  assert.equal(salida.filter((l) => l.evento === 'resultado_pasada').length, 14);
});

test('el viernes la cadena termina y el fin de semana no arranca ni opera', async () => {
  const m = mundo({ inicio: '2026-12-25T21:24:00Z' });
  await recorrerCadena(m);
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor.yml').length, 1);
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor-horario.yml').length, 0, 'tras la última franja del viernes no se encadena nada');
  for (const inicio of ['2026-12-26T12:23:00Z', '2026-12-27T08:23:00Z', '2026-12-28T05:30:00Z', '2026-12-28T22:30:00Z']) {
    const w = mundo({ inicio });
    const { salida } = await recorrerCadena(w, { max: 1 });
    assert.equal(w.despachos.length, 0, `${inicio}: no debe pedir nada`);
    assert.ok(salida.some((l) => l.evento === 'cadena_detenida' || l.evento === 'franja_omitida'));
  }
});

test('un fallo al pedir la pasada NO rompe la cadena: se reintenta, se registra y se sigue encadenando', async () => {
  const m = mundo({ inicio: '2026-12-28T10:23:30Z', gestorFalla: (i) => i.franja_utc.startsWith('2026-12-28T10') });
  const { salida, fallos } = await recorrerCadena(m, { max: 3, entrada: { INPUT_FRANJA_UTC: '2026-12-28T10:23:00Z' }, evento: 'workflow_dispatch' });
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor.yml' && d.inputs.franja_utc.includes('T10:')).length, 3, 'tres intentos con espera');
  assert.ok(m.controladores.length >= 1, 'el siguiente controlador salió igualmente');
  assert.equal(m.controladores[0].inputs.franja_utc, '2026-12-28T11:23:00Z');
  assert.ok(fallos.length >= 1, 'el trabajo termina en rojo para que se vea');
  const f = salida.find((l) => l.evento === 'pasada_fallida');
  assert.match(f.motivo, /HTTP 500/);
  assert.ok(m.gestorRuns.some((r) => r.titulo.includes('T11:')), 'la franja siguiente sí se atendió');
});

test('si no se puede lanzar al siguiente controlador, la cadena se declara rota y un arranque de respaldo la retoma sin duplicar', async () => {
  const m = mundo({ inicio: '2026-12-28T12:23:20Z', controladorFalla: () => true });
  const r1 = await recorrerCadena(m, { max: 1, entrada: { INPUT_FRANJA_UTC: '2026-12-28T12:23:00Z' }, evento: 'workflow_dispatch' });
  assert.ok(r1.salida.some((l) => l.evento === 'cadena_rota'));
  assert.ok(r1.fallos.length === 1);
  // 13:23 → falla; GitHub lanza el cron de respaldo hacia las 13:30 (cadena caída): el controlador atiende 13:23 (aún dentro de tolerancia)
  const w = mundo({ inicio: '2026-12-28T13:30:00Z' });
  w.gestorRuns.push(...m.gestorRuns);
  const r2 = await recorrerCadena(w, { max: 2 });
  assert.deepEqual(r2.fallos, []);
  const t = w.despachos.filter((d) => d.workflow === 'gestor.yml');
  assert.equal(t[0].inputs.franja_utc, '2026-12-28T13:23:00Z');
  assert.equal(new Set(t.map((d) => d.inputs.franja_utc)).size, t.length);
  assert.equal(t.filter((d) => d.inputs.franja_utc.includes('T12:')).length, 0, 'la franja de las 12:23 no se repite');
});

test('un arranque de respaldo que coincide con la cadena no duplica la pasada ni la cadena', async () => {
  const m = mundo({ inicio: '2026-12-28T11:23:30Z' });
  // la cadena ya pidió la pasada de las 11:23 y luego llega el respaldo cron para la misma franja
  m.gestorRuns.push({ id: 1, titulo: tituloGestor('trade', '2026-12-28T11:23:00Z'), estado: 'in_progress', conclusion: null, creada: '2026-12-28T11:23:05Z', inputs: {} });
  const { salida } = await recorrerCadena(m, { max: 1, entrada: { INPUT_FRANJA_UTC: '2026-12-28T11:23:00Z' }, evento: 'workflow_dispatch' });
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor.yml').length, 0, 'no se pide otra pasada');
  assert.ok(salida.some((l) => l.evento === 'pasada_omitida' && /duplicada/.test(l.motivo)));
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor-horario.yml').length, 1, 'pero la cadena sigue (un solo sucesor)');
});

test('si el grupo de concurrencia cancela la pasada, se repite (máximo 2 veces) mientras siga dentro de su franja', async () => {
  const m = mundo({ inicio: '2026-12-28T14:23:10Z', cancelarGestor: (i, n) => n < 1 });
  const { salida } = await recorrerCadena(m, { max: 1, entrada: { INPUT_FRANJA_UTC: '2026-12-28T14:23:00Z' }, evento: 'workflow_dispatch' });
  const t = m.despachos.filter((d) => d.workflow === 'gestor.yml');
  assert.equal(t.length, 2);
  assert.ok(salida.some((l) => l.evento === 'pasada_repetida'));
  const tope = mundo({ inicio: '2026-12-28T15:23:10Z', cancelarGestor: () => true });
  await recorrerCadena(tope, { max: 1, entrada: { INPUT_FRANJA_UTC: '2026-12-28T15:23:00Z' }, evento: 'workflow_dispatch' });
  assert.equal(tope.despachos.filter((d) => d.workflow === 'gestor.yml').length, 3, 'una pasada + 2 repeticiones como máximo');
});

test('un controlador atrasado no opera fuera de su franja: omite la perdida y espera a la siguiente', async () => {
  const m = mundo({ inicio: '2026-12-28T10:50:00Z' });
  const { salida } = await recorrerCadena(m, { max: 1, entrada: { INPUT_FRANJA_UTC: '2026-12-28T10:23:00Z' }, evento: 'workflow_dispatch' });
  assert.ok(salida.some((l) => l.evento === 'franja_omitida' && l.franja === '2026-12-28T10:23:00Z'));
  const t = m.despachos.filter((d) => d.workflow === 'gestor.yml');
  assert.deepEqual(t.map((d) => d.inputs.franja_utc), ['2026-12-28T11:23:00Z']);
  assert.ok(Date.parse(t[0].en) >= Date.parse('2026-12-28T11:22:00Z'), 'no se adelantó a su franja');
});

test('si no se puede comprobar duplicados (API caída) la pasada se pide igualmente: perder una pasada es peor que repetirla (el gestor se descarta a sí mismo si es duplicada)', async () => {
  const m = mundo({ inicio: '2026-12-28T09:23:10Z', listadoFalla: true });
  const { salida } = await recorrerCadena(m, { max: 1, entrada: { INPUT_FRANJA_UTC: '2026-12-28T09:23:00Z' }, evento: 'workflow_dispatch' });
  assert.equal(m.despachos.filter((d) => d.workflow === 'gestor.yml').length, 1);
  assert.ok(salida.some((l) => l.evento === 'aviso'));
});

// ---------- guarda del gestor ----------
test('validarPasada: omite caducadas, duplicadas y franjas inválidas; no toca ejecuciones manuales ni de datos', async () => {
  const franja = '2026-12-29T08:23:00Z';
  const base = { EVENT: 'workflow_dispatch', INPUT_ORIGEN: 'github-chain', INPUT_FRANJA_UTC: franja, INPUT_MODO: 'trade', GITHUB_RUN_ID: '2000' };
  const con = (inicio, runs = []) => { const m = mundo({ inicio }); m.gestorRuns.push(...runs); return { rj: m.rj, api: m.api }; };
  assert.equal((await validarPasada({ env: base, ...con('2026-12-29T08:23:40Z') })).go, true);
  const tarde = await validarPasada({ env: base, ...con('2026-12-29T08:39:00Z') });
  assert.equal(tarde.go, false); assert.match(tarde.motivo, /caducada/);
  assert.equal((await validarPasada({ env: base, ...con('2026-12-29T08:22:30Z') })).go, true, 'un minuto antes se tolera');
  assert.equal((await validarPasada({ env: base, ...con('2026-12-29T08:21:00Z') })).go, false, 'adelantada');
  const viva = { id: 1999, titulo: tituloGestor('trade', franja), estado: 'in_progress', conclusion: null, creada: franja };
  const dup = await validarPasada({ env: base, ...con('2026-12-29T08:24:00Z', [viva]) });
  assert.equal(dup.go, false); assert.match(dup.motivo, /duplicada/);
  const cancelada = { ...viva, estado: 'completed', conclusion: 'cancelled' };
  assert.equal((await validarPasada({ env: base, ...con('2026-12-29T08:24:00Z', [cancelada]) })).go, true, 'una anterior cancelada no cuenta');
  assert.equal((await validarPasada({ env: base, ...con('2026-12-29T08:24:00Z', [{ ...viva, id: 2001 }]) })).go, true, 'una posterior no me anula a mí (gana la primera)');
  await assert.rejects(validarPasada({ env: { ...base, INPUT_FRANJA_UTC: '2026-12-29T08:30:00Z' }, ...con('2026-12-29T08:30:00Z') }), /franja_utc/, 'una franja que no es hh:23 UTC falla de forma visible');
  assert.equal((await validarPasada({ env: { ...base, INPUT_FRANJA_UTC: '2026-12-26T08:23:00Z' }, ...con('2026-12-26T08:23:00Z') })).go, false, 'sábado');
  for (const env of [{ EVENT: 'workflow_dispatch', INPUT_ORIGEN: 'manual', INPUT_MODO: 'trade' }, { EVENT: 'schedule' }, { EVENT: 'workflow_dispatch', INPUT_ORIGEN: 'simulacion', INPUT_FRANJA_UTC: franja }]) {
    assert.equal((await validarPasada({ env, ...con('2026-12-29T15:00:00Z') })).go, true);
  }
  await assert.rejects(validarPasada({ env: { ...base, INPUT_FRANJA_UTC: '' }, ...con('2026-12-29T08:23:00Z') }), /franja_utc/);
});

// ---------- simulación (para evidencias en Actions sin tocar carteras) ----------
test('la simulación pide ciclos de DATOS, nunca de trade, y encadena el número de saltos pedido', async () => {
  const m = mundo({ inicio: '2026-12-26T12:00:00Z' }); // sábado: en simulación no importa el horario
  const { traza, salida } = silencio(m.rj);
  let env = { EVENT: 'workflow_dispatch' };
  for (let i = 0; i < 5; i++) {
    const antes = m.controladores.length;
    await controlar({ env, api: m.api, rj: m.rj, traza, simulacion: true, pasoMs: 3 * MIN, saltos: i === 0 ? 3 : Number(env.INPUT_SALTOS) });
    if (m.controladores.length === antes) break;
    const s = m.controladores.at(-1).inputs;
    env = { EVENT: 'workflow_dispatch', INPUT_FRANJA_UTC: s.franja_utc, INPUT_SALTOS: s.saltos };
  }
  const g = m.despachos.filter((d) => d.workflow === 'gestor.yml');
  assert.equal(g.length, 3);
  assert.ok(g.every((d) => d.inputs.modo === 'datos' && d.inputs.origen === 'simulacion'));
  assert.ok(!m.despachos.some((d) => d.inputs.modo === 'trade'));
  assert.ok(salida.some((l) => l.evento === 'cadena_detenida' && /saltos/.test(l.motivo)));
});

// ---------- trazabilidad ----------
test('la traza registra UTC, hora de Madrid, franja, modo, origen y resultado o motivo; la hora de Madrid respeta el horario de verano', () => {
  assert.match(horaMadrid(new Date('2026-12-14T08:23:00Z')), /^2026-12-14 09:23:00 (CET|GMT\+1)$/);
  assert.match(horaMadrid(new Date('2026-07-13T07:23:00Z')), /^2026-07-13 09:23:00 (CEST|GMT\+2)$/);
  const m = mundo({ inicio: '2026-12-28T10:00:00Z' });
  const { traza, salida } = silencio(m.rj);
  traza('pasada_omitida', { franja: '2026-12-28T09:23:00Z', modo: 'trade', origen: 'github-chain', motivo: 'duplicada' });
  const l = salida[0];
  for (const k of ['evento', 'utc', 'madrid', 'franja', 'modo', 'origen', 'motivo']) assert.ok(l[k], `falta ${k}`);
  let md = '';
  const t2 = crearTraza({ reloj: m.rj, salida: () => {}, escribirResumen: (x) => { md += x; } });
  t2('pasada_omitida', { franja: 'F', modo: 'trade', motivo: 'a|b' });
  t2.volcarResumen();
  assert.match(md, /\| Evento \| UTC \| Madrid \| Franja \| Modo \| Origen \| Resultado \/ motivo \|/);
  assert.match(md, /a\/b/, 'las barras se escapan para no romper la tabla');
});

test('despacharConReintentos: reintenta con espera y devuelve el error final sin lanzar', async () => {
  let n = 0; const esperas = [];
  const api = { despachar: async () => { n++; if (n < 3) throw new Error('HTTP 500'); } };
  const rj = { dormir: async (ms) => { esperas.push(ms); } };
  assert.deepEqual(await despacharConReintentos(api, 'x.yml', {}, rj), { ok: true, intentos: 3, error: null });
  assert.equal(esperas.length, 2);
  const mal = await despacharConReintentos({ despachar: async () => { throw new Error('HTTP 403'); } }, 'x.yml', {}, rj);
  assert.equal(mal.ok, false); assert.match(mal.error, /403/);
});

test('crearApi usa el endpoint de dispatches con GITHUB_TOKEN y trata cualquier respuesta distinta de 204 como error', async () => {
  const llamadas = [];
  const fetchFn = async (url, o) => { llamadas.push({ url, o }); return { status: llamadas.length === 1 ? 204 : 403, ok: false, text: async () => 'Resource not accessible by integration' }; };
  const api = crearApi({ token: 'T', repositorio: 'o/r', fetchFn });
  await api.despachar('gestor.yml', { modo: 'datos' });
  assert.match(llamadas[0].url, /repos\/o\/r\/actions\/workflows\/gestor\.yml\/dispatches$/);
  assert.equal(llamadas[0].o.headers.Authorization, 'Bearer T');
  assert.deepEqual(JSON.parse(llamadas[0].o.body), { ref: 'main', inputs: { modo: 'datos' } });
  await assert.rejects(api.despachar('gestor.yml', {}), /HTTP 403/);
});

test('el programador no lee ni escribe carteras, estado, estrategias ni señales', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'gestor-horario.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  for (const prohibido of ['portfolio', 'carteras', 'mandato', 'state.json', 'estado/', 'rules.js', 'contable']) assert.ok(!src.includes(prohibido), `no debe mencionar ${prohibido}`);
  assert.ok(!/from '\.\.?\//.test(src), 'sin imports del proyecto');
});
