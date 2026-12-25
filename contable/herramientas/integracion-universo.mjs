// Herramienta de CI (solo lectura): ejecuta el análisis del agente bursátil sobre todo el universo con y sin la información contable y comprueba los invariantes de la integración.
// No es parte del módulo contable ni escribe en el estado: usa copias temporales. Uso:
//   FUNDAMENTALS_FILE=<estado>/data/fundamentals.json CONTABLE_DATOS_DIR=<carpeta con integracion/> node contable/herramientas/integracion-universo.mjs [--salida=informe.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-'));
process.env.DATA_FILE ||= path.join(tmp, 'state.json');
process.env.NO_SIMULATION = '1';
if (!process.env.FUNDAMENTALS_FILE) { console.error('Falta FUNDAMENTALS_FILE'); process.exit(2); }
const dir = process.env.CONTABLE_DATOS_DIR; if (!dir) { console.error('Falta CONTABLE_DATOS_DIR'); process.exit(2); }
const imp = (f) => import(pathToFileURL(path.join(RAIZ, f)).href);
const { M } = await imp('mandato.js');
const F = await imp('fundamentals.js');
await F.runFundamentalsBudget({ getWatched: () => [], getShortlist: () => [] }, 0); // solo carga la caché del agente bursátil (sin descargas)
const { UNIVERSE } = await imp('market.js');
const { analyze, clearAnalysisCache } = await imp('analysis.js');
const { limpiarCache } = await imp('contable-puente.js');
const salida = (process.argv.find((a) => a.startsWith('--salida=')) ?? '').slice(9);

const pasada = (activo) => { M.contable.activo = activo; clearAnalysisCache(); limpiarCache(); const o = {}; for (const u of UNIVERSE) { const a = analyze(u.symbol); if (a) o[u.symbol] = a; } return o; };
const sin = pasada(false), con = pasada(true);
const R = { analizados: Object.values(sin).filter((a) => a.score != null).length, estados: {}, verdictCambia: 0, scoreCambia: 0, confCambia: 0, maxAbsPuntos: 0, violaciones: [], porSector: {}, cambiosVeredicto: {}, ejemplos: [] };
const cap = { r: M.contable.puntosMaxRiesgo, f: M.contable.puntosMaxFortaleza, c: M.contable.confianzaMax };
for (const [s, a0] of Object.entries(sin)) {
  const a1 = con[s]; const i = a1?.integracion;
  const st = i?.estado ?? 'sin_senales'; R.estados[st] = (R.estados[st] ?? 0) + 1;
  if (!a1) { R.violaciones.push(`${s}: desaparece del análisis con contabilidad`); continue; }
  if (a0.score == null) { if (a1.score != null) R.violaciones.push(`${s}: sin datos y la contabilidad le da puntuación`); continue; }
  const d = a1.score - a0.score, dc = +(a1.confidence - a0.confidence).toFixed(3);
  if (st !== 'aplicado' && (d !== 0 || dc !== 0 || a1.verdict !== a0.verdict)) R.violaciones.push(`${s}: cambia sin informe apto (${st})`);
  if (d > cap.f + 1 || -d > cap.r + 1) R.violaciones.push(`${s}: ajuste ${d} fuera de los topes (${cap.r}/${cap.f})`);
  if (Math.abs(dc) > cap.c + 1e-9) R.violaciones.push(`${s}: confianza ${dc} fuera del tope ${cap.c}`);
  if (i?.original && (i.original.score !== a0.score || i.original.verdict !== a0.verdict)) R.violaciones.push(`${s}: integracion.original no coincide con el análisis sin contabilidad`);
  if (a1.verdict === 'Sin datos suficientes' && a0.verdict !== a1.verdict) R.violaciones.push(`${s}: la contabilidad cambia «Sin datos suficientes»`);
  R.maxAbsPuntos = Math.max(R.maxAbsPuntos, Math.abs(d));
  if (a1.verdict !== a0.verdict) { R.verdictCambia++; const k = `${a0.verdict}→${a1.verdict}`; R.cambiosVeredicto[k] = (R.cambiosVeredicto[k] ?? 0) + 1; if (R.ejemplos.length < 12) R.ejemplos.push({ simbolo: s, sector: a0.sector, antes: [a0.verdict, a0.score, a0.confidence], despues: [a1.verdict, a1.score, a1.confidence], cambios: i?.cambios?.slice(0, 3) }); }
  if (d) R.scoreCambia++; if (dc) R.confCambia++;
  const sec = (R.porSector[a0.sector] ??= { n: 0, aplicado: 0, cambia: 0 }); sec.n++; if (st === 'aplicado') sec.aplicado++; if (d) sec.cambia++;
}
console.log('INTEGRACION-UNIVERSO', JSON.stringify({ ...R, ejemplos: undefined }));
for (const e of R.ejemplos) console.log('EJEMPLO', JSON.stringify(e));
if (salida) fs.writeFileSync(salida, JSON.stringify(R, null, 2));
if (R.violaciones.length) { for (const v of R.violaciones.slice(0, 30)) console.log('VIOLACION', v); process.exitCode = 1; }
if (!R.analizados) { console.error('No se ha analizado ninguna empresa: no es un éxito'); process.exitCode = 1; }
