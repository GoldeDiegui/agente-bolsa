// Pruebas de la programación automática del gestor (gestor.yml): qué cron lanza cada modo, que las pasadas horarias de trade
// caen en horas de mercado, que gate.js sigue bloqueando cuando no hay ningún mercado abierto, que la concurrencia protege
// el estado y que la lectura de las señales contables sigue en el flujo. No hace red ni toca datos reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';
import { openMarkets } from '../hours.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const leer = (f) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', f), 'utf8');
const GESTOR = leer('gestor.yml');

// ---- lectura mínima del YAML (sin dependencias): crons y pasos ----
function crons(src) {
  const bloque = src.split(/^on:\s*$/m)[1].split(/^permissions:/m)[0];
  const out = [];
  for (const m of bloque.matchAll(/^\s*-\s*cron:\s*'([^']+)'[ \t]*(?:\n[ \t]+timezone:\s*'([^']+)')?/gm)) out.push({ cron: m[1], timezone: m[2] ?? null });
  return out;
}
function pasos(src) {
  const lineas = src.split('\n'), res = [];
  let actual = null;
  for (const l of lineas) {
    const m = /^      - (?:name|uses): (.*)$/.exec(l);
    if (m) { actual = { nombre: m[1].trim(), texto: l + '\n' }; res.push(actual); }
    else if (actual && /^      \S/.test(l) === false) actual.texto += l + '\n';
  }
  return res.map((p) => ({ ...p, nombre: (/^      - name:\s*(.*)$/m.exec(p.texto)?.[1] ?? p.nombre).trim() }));
}
const paso = (nombre) => { const p = pasos(GESTOR).find((x) => x.nombre === nombre); assert.ok(p, `no existe el paso «${nombre}»`); return p.texto; };

const TRADE = crons(GESTOR).find((c) => c.cron.startsWith('23 7-21'));
const DATOS = crons(GESTOR).find((c) => c.cron.startsWith('41 */3'));

test('programación: el gestor mantiene el cron de datos cada 3 horas y delega trade al programador encadenado', () => {
  const lista = crons(GESTOR);
  assert.equal(lista.length, 1, 'el gestor no debe tener cron horario directo');
  assert.deepEqual(DATOS, { cron: '41 */3 * * *', timezone: null });
  const controlador = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'gestor-horario.yml'), 'utf8');
  assert.match(controlador, /cron: '23 7 \\* \\* 1-5'/);
  assert.match(controlador, /actions: write/);
  assert.match(controlador, /timeout-minutes: 75/);
  assert.match(GESTOR, /INPUT_ORIGEN: \\$\\{\\{ inputs\\.origen \\}\\}/);
  assert.match(GESTOR, /INPUT_FRANJA_UTC: \\$\\{\\{ inputs\\.franja_utc \\}\\}/);
  assert.match(GESTOR, /TOLERANCIA|900/);
});

// ---- identificación del modo: se ejecuta el propio script del paso «Elegir modo» ----
function elegirModo(env) {
  const bloque = paso('Elegir modo');
  const run = bloque.split(/^\s+run: \|\n/m)[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  const dir = tmpDir('modo-');
  const salida = path.join(dir, 'out.txt'); fs.writeFileSync(salida, '');
  const r = spawnSync('bash', ['-c', run], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: salida, EVENT: 'schedule', INPUT_MODO: '', SCHEDULE: '', ...env }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr, modo: /modo=(\w+)/.exec(fs.readFileSync(salida, 'utf8'))?.[1] ?? null };
}

test('el cron de datos entra en datos; trade solo se activa por workflow_dispatch', () => {
  assert.equal(elegirModo({ SCHEDULE: DATOS.cron }).modo, 'datos');
  assert.equal(elegirModo({ SCHEDULE: `${DATOS.cron} UTC` }).modo, 'datos');
  const trade = spawnSync('bash', ['-c', paso('Elegir modo').split(/^\\s+run: \\|\\n/m)[1].split('\\n').map(l => l.replace(/^ {10}/, '')).join('\\n')], {
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: '/tmp/gestor-mode-test', EVENT: 'workflow_dispatch', INPUT_MODO: 'trade', SCHEDULE: '' },
    encoding: 'utf8'
  });
  assert.equal(trade.status, 0);
  assert.match(trade.stdout, /Modo elegido: trade/);
});

test('una programación desconocida falla de forma visible en lugar de caer en silencio en datos', () => {
  for (const s of ['*/5 6-21 * * 1-5', '', '0 9 * * 1-5']) {
    const r = elegirModo({ SCHEDULE: s });
    assert.notEqual(r.code, 0, `«${s}» debería fallar`);
    assert.equal(r.modo, null);
    assert.match(r.out, /Programación no reconocida/);
  }
});

test('ejecución manual: respeta el modo elegido y, sin elegir, usa datos', () => {
  assert.equal(elegirModo({ EVENT: 'workflow_dispatch', INPUT_MODO: 'trade' }).modo, 'trade');
  assert.equal(elegirModo({ EVENT: 'workflow_dispatch', INPUT_MODO: 'datos' }).modo, 'datos');
  assert.equal(elegirModo({ EVENT: 'workflow_dispatch', INPUT_MODO: '' }).modo, 'datos');
});

// ---- las pasadas horarias UTC cubren la apertura y cierre de Madrid/Nueva York en invierno, verano y semanas de cambio horario ----
function instanteMadrid(y, m, d, h, min) {
  for (const off of [1, 2]) {
    const t = Date.UTC(y, m - 1, d, h - off, min);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map((x) => [x.type, x.value]));
    if (Number(p.hour) === h && Number(p.minute) === min) return t;
  }
  throw new Error('hora local inexistente');
}
const [HORAS_INI, HORAS_FIN] = [7, 23]; // horas locales de Madrid que se recorren para probar gate/horarios

test('trade horario: abierto desde las 9:23 hasta el último pase de mercado; 22:23 y 23:23 nunca operan (en todas las épocas del año)', () => {
  assert.deepEqual([HORAS_INI, HORAS_FIN], [7, 23]);
  // 2026-12-14 (invierno), 2026-07-13 (verano), 2027-03-15 (EE. UU. ya en horario de verano y Europa todavía no),
  // 2026-10-28 (Europa ya en invierno y EE. UU. todavía en verano), 2027-03-29 (ambos en verano)
  for (const [y, m, d] of [[2026, 12, 14], [2026, 7, 13], [2027, 3, 15], [2026, 10, 28], [2027, 3, 29]]) {
    const abiertas = [];
    for (let h = HORAS_INI; h <= HORAS_FIN; h++) abiertas.push(openMarkets(instanteMadrid(y, m, d, h, 23)).length > 0);
    const primero = abiertas.indexOf(true), ultimo = abiertas.lastIndexOf(true);
    assert.equal(HORAS_INI + primero, 9, `${y}-${m}-${d}: la primera pasada (9:17) debe encontrar Madrid abierto`);
    assert.ok(abiertas.slice(primero, ultimo + 1).every(Boolean), `${y}-${m}-${d}: sin huecos entre apertura y cierre`);
    assert.ok(HORAS_INI + ultimo >= 20, `${y}-${m}-${d}: la última pasada con mercado abierto es tardía (${HORAS_INI + ultimo}:17)`);
    assert.ok(HORAS_INI + ultimo <= 21, `${y}-${m}-${d}: ninguna pasada con mercado abierto tras el cierre de Nueva York`);
    assert.equal(abiertas[22 - HORAS_INI], false, '22:23 está cerrado');
    assert.equal(abiertas[23 - HORAS_INI], false, '23:23 está cerrado');
  }
});

// ---- gate.js: sin mercado abierto no se opera; datos siempre pasa ----
function gate(modo, ahoraISO, extra = {}) {
  const dir = tmpDir('gate-');
  const salida = path.join(dir, 'out.txt'); fs.writeFileSync(salida, '');
  const reloj = path.join(dir, 'reloj.mjs');
  fs.writeFileSync(reloj, "const t = Date.parse(process.env.MOCK_NOW); Date.now = () => t;\n");
  const r = spawnSync(process.execPath, ['--import', reloj, path.join(ROOT, 'gate.js'), modo], { env: { PATH: process.env.PATH, MOCK_NOW: ahoraISO, GITHUB_OUTPUT: salida, ...extra }, encoding: 'utf8' });
  return { code: r.status, go: /go=(\w+)/.exec(fs.readFileSync(salida, 'utf8'))?.[1] };
}

test('gate.js: trade solo con algún mercado abierto; datos siempre; FORCE_RUN lo salta solo a propósito', () => {
  assert.equal(gate('trade', '2026-12-21T08:17:00Z').go, 'true', 'lunes 9:17 Madrid: IBEX abierto');
  assert.equal(gate('trade', '2026-12-21T15:17:00Z').go, 'true', 'lunes 16:17 Madrid: ambos abiertos');
  assert.equal(gate('trade', '2026-12-21T21:17:00Z').go, 'false', 'lunes 22:17 Madrid: todo cerrado');
  assert.equal(gate('trade', '2026-12-21T22:17:00Z').go, 'false', 'lunes 23:17 Madrid: todo cerrado');
  assert.equal(gate('trade', '2026-12-19T12:17:00Z').go, 'false', 'sábado: cerrado');
  assert.equal(gate('datos', '2026-12-19T12:41:00Z').go, 'true', 'datos no depende del mercado');
  assert.equal(gate('trade', '2026-12-19T12:17:00Z', { FORCE_RUN: '1' }).go, 'true');
});

// ---- concurrencia: un solo ciclo a la vez, sin cancelar uno en marcha, mismo grupo para todo lo que escribe el estado ----
test('concurrencia: grupo «gestor» compartido y sin cancelar ejecuciones en curso', () => {
  for (const f of ['gestor.yml', 'backtest.yml', 'copias.yml', 'reiniciar.yml', 'restaurar.yml']) {
    const src = leer(f);
    assert.match(src, /^concurrency:\s*\n\s+group: gestor\s*\n\s+cancel-in-progress: false/m, `${f}: concurrencia`);
  }
  // un ciclo cuelga como mucho 14 min; el tiempo máximo evita que uno atascado bloquee la cola
  assert.match(GESTOR, /timeout-minutes: 14/);
});

// ---- señales contables: se leen en cada ejecución (trade y datos), solo lectura, y la integración sigue activa ----
test('cada ejecución con puerta abierta lee contable-datos en solo lectura antes del ciclo', () => {
  const nombres = pasos(GESTOR).map((p) => p.nombre);
  const iPuerta = nombres.indexOf('Comprobar si hay mercado abierto'), iCont = nombres.indexOf('Recuperar señales contables (rama contable-datos, solo lectura; opcional)'), iCiclo = nombres.indexOf('Ejecutar el ciclo');
  assert.ok(iPuerta >= 0 && iCont > iPuerta && iCiclo > iCont, 'orden: puerta → señales contables → ciclo');
  const t = paso('Recuperar señales contables (rama contable-datos, solo lectura; opcional)');
  assert.match(t, /if: steps\.puerta\.outputs\.go == 'true'/, 'se lee siempre que el ciclo se ejecute, sea cual sea el modo');
  assert.doesNotMatch(t, /steps\.modo\.outputs\.modo/, 'no depende del modo');
  assert.match(t, /--branch contable-datos/);
  assert.match(t, /remote remove origin/, 'solo lectura: se quita el remoto para no poder escribir');
  assert.match(t, /CONTABLE_DATOS_DIR=.*>> "\$GITHUB_ENV"/);
  assert.match(t, /continue-on-error: true/, 'si falla, el ciclo sigue sin influencia contable');
  assert.match(paso('Ejecutar el ciclo'), /node cycle\.js "\$\{\{ steps\.modo\.outputs\.modo \}\}"/);
});

test('la integración contable sigue activa en el mandato', async () => {
  const dir = tmpDir('mand-');
  process.env.DATA_FILE = path.join(dir, 'state.json'); process.env.SITE_DIR = path.join(dir, 'site');
  const { M } = await import('../mandato.js');
  assert.equal(M.contable.activo, true);
});
