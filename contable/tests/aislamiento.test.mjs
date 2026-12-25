// Garantías de la integración (fase 3). Tras la fusión en main las comprobaciones de diferencias solo corren con CONTABLE_BASE definido. Respecto a la rama base solo pueden cambiar las rutas del agente contable y una lista CERRADA de ficheros del agente bursátil,
// cada uno con su motivo. Además: el agente bursátil no importa código de contable/, solo analysis.js conoce el puente, y las reglas de decisión no cambian de estructura.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (c) => execSync(`git ${c}`, { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const PERMITIDO = [
  /^contable\//, /^\.github\/workflows\/(contable|gestor)\.yml$/,
  /^public\/index\.html$/,        // sección contable de la ficha (solo lectura)
  /^contable-puente\.js$/,         // nuevo: único punto del agente bursátil que lee las señales contables
  /^analysis\.js$/,                // integra las señales en veredicto/puntuación/confianza (conserva el original)
  /^rules\.js$/,                   // las razones contables no cuentan para abrir compras; nota de influencia en el motivo de la orden
  /^journal\.js$/,                 // el diario registra la influencia contable de cada operación
  /^mandato\.js$/,                 // parámetros contable.* (activo, topes) y su validación
  /^carteras\.json$/,              // cartera de control «sin-contable» y perfiles de riesgo contable
  /^tests\//,                      // pruebas de integración y muestra de fundamentales
];

test('solo cambian rutas permitidas respecto a la base (se activa con CONTABLE_BASE: guarda de la fase de integración)', (t) => {
  if (!process.env.CONTABLE_BASE) return t.skip('guarda de la fase de integración: ya fusionada; se activa definiendo CONTABLE_BASE=<commit base>');
  let cambiados;
  try {
    const base = process.env.CONTABLE_BASE;
    cambiados = [...new Set([...git(`diff --name-only ${base}`).split('\n'), ...git('ls-files --others --exclude-standard').split('\n')])].filter(Boolean);
  } catch { return t.skip('sin repositorio git o sin origin/main (p. ej. copia exportada con git archive)'); }
  assert.deepEqual(cambiados.filter((f) => !PERMITIDO.some((r) => r.test(f))), [], 'archivos modificados fuera de la lista cerrada de la integración');
});
test('el agente bursátil no importa código de contable/ y solo analysis.js conoce el puente', () => {
  for (const f of fs.readdirSync(RAIZ).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    assert.doesNotMatch(s, /from ['"]\.\/contable\//, `${f} importa código del agente contable`);
    if (!['analysis.js', 'contable-puente.js'].includes(f)) assert.doesNotMatch(s, /contable-puente/, `${f} no debe conocer el puente`);
  }
});
test('contable/ no escribe fuera de su carpeta de datos (sin referencias a rutas del estado)', () => {
  const dirs = ['src', 'src/fuentes', 'src/narrador', 'shadow', 'integracion'].map((d) => path.join(RAIZ, 'contable', d));
  for (const d of dirs) for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(d, f), 'utf8');
    assert.doesNotMatch(s, /writeFileSync\([^)]*(state\.json|carteras|mandato|estado)/, `${f} escribe en archivos del agente bursátil`);
  }
});
test('las reglas de decisión conservan su estructura: portfolio.js, carteras.js y los límites de riesgo no cambian', (t) => {
  if (!process.env.CONTABLE_BASE) return t.skip('guarda de la fase de integración: se activa definiendo CONTABLE_BASE=<commit base>');
  const base = process.env.CONTABLE_BASE;
  for (const f of ['portfolio.js', 'carteras.js', 'cycle.js', 'experimento.js', 'mandato.json', 'universe.json', 'experimento.json']) assert.equal(git(`diff ${base} -- ${f}`), '', `${f} no debe cambiar`);
  const quitadas = (f) => git(`diff ${base} -- ${f}`).split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---'));
  assert.ok(quitadas('rules.js').length <= 5, 'rules.js: solo líneas retocadas para la nota y el filtro de razones contables');
  assert.ok(quitadas('public/index.html').length <= 4, 'index.html: solo se retocan las llamadas de la ficha');
});
