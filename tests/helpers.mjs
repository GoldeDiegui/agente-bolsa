// Utilidades de las pruebas: carpeta temporal aislada para que ninguna prueba toque datos reales
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export function tmpDir(prefix = 'agente-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
export function isolate() {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  process.env.DATA_FILE = path.join(dir, 'data', 'state.json');
  process.env.SITE_DIR = path.join(dir, 'site');
  return dir;
}
