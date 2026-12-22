// Garantía de aislamiento: respecto a la rama base, solo pueden cambiar rutas de contable/ y el workflow del agente contable.
// Además: ningún módulo del agente bursátil importa nada de contable/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (c) => execSync(`git ${c}`, { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
// public/index.html: único archivo del agente bursátil que la fase shadow toca (sección visual experimental); se comprueba aparte que solo AÑADE líneas.
const PERMITIDO = [/^contable\//, /^\.github\/workflows\/contable\.yml$/, /^public\/index\.html$/];

test('solo cambian rutas permitidas respecto a la base', (t) => {
  let cambiados;
  try {
    const base = process.env.CONTABLE_BASE || git('merge-base HEAD origin/main');
    cambiados = [...new Set([...git(`diff --name-only ${base}`).split('\n'), ...git('ls-files --others --exclude-standard').split('\n')])].filter(Boolean);
  } catch { return t.skip('sin repositorio git o sin origin/main (p. ej. copia exportada con git archive)'); }
  const fuera = cambiados.filter((f) => !PERMITIDO.some((r) => r.test(f)));
  assert.deepEqual(fuera, [], 'archivos modificados fuera del área del agente contable');
});
test('el agente bursátil no importa el agente contable (sigue desconectado)', () => {
  const raiz = fs.readdirSync(RAIZ).filter((f) => f.endsWith('.js'));
  for (const f of raiz) assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /contable\//, `${f} referencia contable/`);
});
test('contable/ no escribe fuera de su carpeta de datos (sin referencias a rutas del estado)', () => {
  const dirs = ['src', 'src/fuentes', 'src/narrador'].map((d) => path.join(RAIZ, 'contable', d));
  for (const d of dirs) for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(d, f), 'utf8');
    assert.doesNotMatch(s, /writeFileSync\([^)]*(state\.json|carteras|mandato|estado)/, `${f} escribe en archivos del agente bursátil`);
  }
});

test('public/index.html: la fase shadow solo añade (la única línea retocada es la llamada que carga la sección) y nada de lo congelado cambia', (t) => {
  let diff, base;
  try { base = process.env.CONTABLE_BASE || git('merge-base HEAD origin/main'); diff = git(`diff ${base} -- public/index.html`); } catch { return t.skip('sin repositorio git o sin origin/main'); }
  const quitadas = diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---'));
  assert.ok(quitadas.length <= 1, `se han eliminado ${quitadas.length} líneas de index.html`);
  if (quitadas.length) assert.match(quitadas[0], /loadFin\(symbol\); loadPrice\(symbol\);/);
  // nada de lo que cuenta como «código» del experimento (experimento.js: .js de la raíz y JSON de configuración) cambia
  const congelados = git(`diff --name-only ${base}`).split('\n').filter((f) => f && !f.includes('/') && (/\.js$/.test(f) || ['mandato.json', 'carteras.json', 'universe.json', 'experimento.json', 'package.json'].includes(f)));
  assert.deepEqual(congelados, [], 'archivos congelados modificados');
});
