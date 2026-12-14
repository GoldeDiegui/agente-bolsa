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
const PERMITIDO = [/^contable\//, /^\.github\/workflows\/contable\.yml$/];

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
