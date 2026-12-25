// Almacén en disco del agente contable. Escribe SOLO dentro de su propia carpeta (CONTABLE_DIR, por defecto contable/datos):
//   crudos/<SIMBOLO>.json     datos originales normalizados por fuente (permiten recalcular sin red)
//   informes/<SIMBOLO>.json   informe completo
//   indice.json               una línea por informe (nivel de datos, anomalías, antigüedad)
// Las escrituras son atómicas (fichero temporal + rename) y no tocan el fichero si el contenido no cambia (así la rama de datos no engorda).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DIR_POR_DEFECTO = process.env.CONTABLE_DIR || path.join(__dirname, '..', 'datos');
export const nombreFichero = (simbolo) => String(simbolo).replace(/[^A-Za-z0-9.\-]/g, '_') + '.json';

export function escribirSiCambia(file, obj) {
  const texto = JSON.stringify(obj);
  try { if (fs.readFileSync(file, 'utf8') === texto) return false; } catch { /* no existe */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, texto);
  fs.renameSync(tmp, file);
  return true;
}
export function leerJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

export const leerCrudos = (simbolo, dir = DIR_POR_DEFECTO) => leerJson(path.join(dir, 'crudos', nombreFichero(simbolo)));
export const guardarCrudos = (simbolo, crudos, dir = DIR_POR_DEFECTO) => escribirSiCambia(path.join(dir, 'crudos', nombreFichero(simbolo)), crudos);
export const leerInforme = (simbolo, dir = DIR_POR_DEFECTO) => leerJson(path.join(dir, 'informes', nombreFichero(simbolo)));

// Guarda un informe conservando la interpretación anterior (marcada como vigente solo si los cálculos no han cambiado)
export function guardarInforme(informe, dir = DIR_POR_DEFECTO) {
  const previo = leerInforme(informe.empresa.simbolo, dir);
  if (previo?.interpretacion) {
    informe.interpretacion = { ...previo.interpretacion, vigente: previo.interpretacion.hashCalculos === informe.hashCalculos };
  }
  return escribirSiCambia(path.join(dir, 'informes', nombreFichero(informe.empresa.simbolo)), informe);
}

export function listarInformes(dir = DIR_POR_DEFECTO) {
  try { return fs.readdirSync(path.join(dir, 'informes')).filter((f) => f.endsWith('.json')).map((f) => leerJson(path.join(dir, 'informes', f))).filter(Boolean); }
  catch { return []; }
}
export function escribirIndice(dir = DIR_POR_DEFECTO) {
  const filas = listarInformes(dir).map((i) => ({
    simbolo: i.empresa.simbolo, mercado: i.empresa.mercado, perfil: i.empresa.perfil, ejercicio: i.ejercicio.etiqueta, actualizadoEn: i.actualizadoEn, vigenteHasta: i.calidadDatos.vigenteHasta,
    nivelDatos: i.calidadDatos.nivel, cobertura: i.calidadDatos.cobertura, fuentePrincipal: i.fuentes.sec ? 'sec' : 'yahoo',
    anomalias: { alta: i.evaluacion.anomalias.filter((a) => a.severidad === 'alta').length, media: i.evaluacion.anomalias.filter((a) => a.severidad === 'media').length, baja: i.evaluacion.anomalias.filter((a) => a.severidad === 'baja').length },
    interpretacion: i.interpretacion ? { origen: i.interpretacion.origen, vigente: i.interpretacion.vigente !== false } : null,
  })).sort((a, b) => (a.simbolo < b.simbolo ? -1 : 1));
  escribirSiCambia(path.join(dir, 'indice.json'), { esquema: 1, total: filas.length, informes: filas });
  return filas;
}
