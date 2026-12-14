// Guardia anti-cifras: valida lo que devuelve un narrador de IA ANTES de aceptarlo.
// Reglas (cualquier incumplimiento rechaza todo el texto y se usa el narrador por reglas):
//   1. Estructura exacta: { resumen: string, fortalezas: string[], debilidades: string[], vigilar: string[] } con longitudes acotadas.
//   2. Toda cifra debe ir como marcador {{id}} con un id que exista entre los hechos; el código lo sustituye por la cifra real.
//   3. Fuera de los marcadores no puede haber ningún dígito, salvo años de periodos que existen en el informe.
//   4. Sin recomendaciones de inversión (comprar/vender/infravalorada…): el agente contable no decide operaciones.
export const MARCADOR = /\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g;
const PROHIBIDAS = /\b(compr[aeoé]\w*|vend[aeoé]\w*|recomend\w*|infravalorad\w*|sobrevalorad\w*|precio objetivo|price target)\b/i;
const LIMITES = { resumen: 900, item: 320, items: 6 };

export function validarTexto(obj, hechos, anios) {
  const motivos = [];
  const ids = new Set(hechos.map((h) => h.id));
  const revisar = (s, donde) => {
    if (typeof s !== 'string' || !s.trim()) { motivos.push(`${donde}: vacío o no es texto`); return; }
    if (s.length > (donde === 'resumen' ? LIMITES.resumen : LIMITES.item)) motivos.push(`${donde}: demasiado largo`);
    for (const m of s.matchAll(MARCADOR)) if (!ids.has(m[1])) motivos.push(`${donde}: marcador desconocido {{${m[1]}}}`);
    const resto = s.replace(MARCADOR, ' ');
    for (const d of resto.match(/\d+/g) ?? []) if (!(d.length === 4 && anios.has(d))) motivos.push(`${donde}: cifra «${d}» escrita sin marcador`);
    const p = resto.match(PROHIBIDAS);
    if (p) motivos.push(`${donde}: lenguaje de recomendación («${p[0]}»)`);
  };
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, motivos: ['la respuesta no es un objeto'] };
  const claves = Object.keys(obj).sort().join(',');
  if (claves !== 'debilidades,fortalezas,resumen,vigilar') motivos.push(`claves inesperadas: ${claves}`);
  revisar(obj.resumen, 'resumen');
  for (const k of ['fortalezas', 'debilidades', 'vigilar']) {
    if (!Array.isArray(obj[k])) { motivos.push(`${k}: no es una lista`); continue; }
    if (obj[k].length > LIMITES.items) motivos.push(`${k}: demasiados elementos`);
    obj[k].forEach((s, i) => revisar(s, `${k}[${i}]`));
  }
  return { ok: motivos.length === 0, motivos: motivos.slice(0, 12) };
}

export function renderizar(obj, hechos) {
  const mapa = new Map(hechos.map((h) => [h.id, h.texto]));
  const r = (s) => s.replace(MARCADOR, (_, id) => mapa.get(id) ?? '');
  return { resumen: r(obj.resumen), fortalezas: obj.fortalezas.map(r), debilidades: obj.debilidades.map(r), vigilar: obj.vigilar.map(r) };
}

// Extrae el JSON de una respuesta (con o sin vallas de código)
export function parsearRespuesta(texto) {
  if (typeof texto !== 'string') return null;
  const limpio = texto.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(limpio); } catch { /* seguir */ }
  const a = limpio.indexOf('{'), b = limpio.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(limpio.slice(a, b + 1)); } catch { /* nada */ } }
  return null;
}
