// Orquestación de la actualización. Aislada: lee el estado del agente bursátil SOLO en lectura (carpeta `estado` opcional) y escribe en su almacén.
//  - Prioridad: posiciones en cartera → valores con veredicto «Atractiva» → nunca descargados → los más antiguos.
//  - Presupuesto de tiempo y aislamiento de errores por valor: un fallo no detiene el resto.
//  - No duplica descargas: reutiliza la caché de cuentas de Yahoo del repositorio (data/fundamentals.json → statements) y pide solo lo que falta.
import path from 'node:path';
import { cargarUniverso, clasificar } from './universo.js';
import { purgarExcluidos } from './cobertura.js';
import { leerJson, leerCrudos, guardarCrudos, guardarInforme, escribirIndice, escribirSiCambia, DIR_POR_DEFECTO } from './almacen.js';
import { construirInforme, validarInforme } from './informe.js';
import { mapaTickerCik, descargarCompanyFacts, normalizarCompanyFacts } from './fuentes/sec.js';
import { enriquecerPatrimonioTemporal } from './fuentes/sec-instancia.js';
import { descargarYahoo, normalizarCacheRepo, unirYahoo, conceptosEnCacheRepo, YAHOO } from './fuentes/yahoo.js';
import { CONCEPTOS_BANCA } from './modelo.js';

const DIA = 86400e3;
export const TTL = { sec: 7 * DIA, yahoo: 5 * DIA };

export function leerEstadoBursatil(dirEstado) {
  if (!dirEstado) return { posiciones: new Set(), atractivas: new Set(), cacheCuentas: {} };
  const st = leerJson(path.join(dirEstado, 'data', 'state.json'));
  const an = leerJson(path.join(dirEstado, 'site', 'analyses.json'));
  const fu = leerJson(path.join(dirEstado, 'data', 'fundamentals.json'));
  const posiciones = new Set();
  for (const [s, p] of Object.entries(st?.positions ?? {})) if ((p?.shares ?? 0) > 0) posiciones.add(s);
  for (const c of Object.values(st?.portfolios ?? {})) for (const [s, p] of Object.entries(c?.positions ?? {})) if ((p?.shares ?? 0) > 0) posiciones.add(s);
  const atractivas = new Set(Object.entries(an?.analyses ?? {}).filter(([, a]) => a?.verdict === 'Atractiva').map(([s]) => s));
  return { posiciones, atractivas, cacheCuentas: fu?.statements ?? {} };
}

export function ordenarPrioridad(universo, { posiciones, atractivas }, edades) {
  const peso = (u) => (posiciones.has(u.simbolo) ? 0 : atractivas.has(u.simbolo) ? 1 : edades.get(u.simbolo) == null ? 2 : 3);
  return [...universo].sort((a, b) => peso(a) - peso(b) || (edades.get(a.simbolo) ?? -1) - (edades.get(b.simbolo) ?? -1) || (a.simbolo < b.simbolo ? -1 : 1));
}

export async function actualizar({
  dir = DIR_POR_DEFECTO, dirEstado = process.env.CONTABLE_ESTADO || null, simbolos = null, presupuestoMs = 20 * 60e3, maxEmpresas = Infinity,
  forzar = false, ahora = Date.now(), fetchFn = fetch, log = () => {}, universo = cargarUniverso(),
} = {}) {
  let purgadosExcluidos = 0;
  const estado = leerEstadoBursatil(dirEstado);
  // el IBEX 35 (y cualquier valor excluido) NUNCA se descarga ni se calcula, aunque llegue por un universo inyectado o por --simbolos
  const elegibles = universo.filter((u) => clasificar({ simbolo: u.simbolo, mercado: u.mercado }).clase === 'elegible');
  const lista = simbolos ? elegibles.filter((u) => simbolos.includes(u.simbolo)) : elegibles;
  purgadosExcluidos = purgarExcluidos(dir); // lo que quedara del IBEX 35 de ejecuciones anteriores se elimina antes de validar o publicar nada
  const edades = new Map();
  for (const u of lista) { const c = leerCrudos(u.simbolo, dir); if (c?.actualizadoEn) edades.set(u.simbolo, Date.parse(c.actualizadoEn)); }
  const orden = ordenarPrioridad(lista, estado, edades);
  const inicio = Date.now();
  const res = { procesadas: 0, omitidas: 0, errores: [], sinTiempo: 0, informes: 0, purgadosExcluidos: purgadosExcluidos };
  let ciks = null;
  const cubiertoPorCache = conceptosEnCacheRepo();
  // los conceptos bancarios solo se piden para el perfil financiero (no alargan la petición del resto)
  const paraPerfil = (u) => Object.keys(YAHOO).filter((c) => u.perfil === 'financiero' || !CONCEPTOS_BANCA.includes(c));
  const faltanDe = (u) => paraPerfil(u).filter((c) => !cubiertoPorCache.has(c));

  for (const u of orden) {
    if (res.procesadas >= maxEmpresas) break;
    if (Date.now() - inicio > presupuestoMs) { res.sinTiempo++; continue; }
    const previo = leerCrudos(u.simbolo, dir) ?? {};
    const caduca = (f) => !previo[f]?.obtenido || ahora - Date.parse(previo[f].obtenido) > TTL[f];
    if (!forzar && !caduca('yahoo') && (u.mercado !== 'S&P 500' || !caduca('sec'))) { res.omitidas++; continue; }
    const crudos = { ...previo };
    const errores = [];
    try {
      if (u.mercado === 'S&P 500' && (forzar || caduca('sec'))) {
        try {
          ciks ??= await mapaTickerCik({ fetchFn });
          const cik = ciks.get(u.simbolo.toUpperCase());
          if (!cik) throw new Error('sin CIK en la SEC');
          const j = await descargarCompanyFacts(cik, { fetchFn });
          if (j) {
            const n = normalizarCompanyFacts(j, { obtenido: new Date(ahora).toISOString().slice(0, 10) });
            if (!n) throw new Error('companyfacts sin datos normalizables');
            crudos.sec = n;
            // solo si la identidad del balance no cuadra y falta el patrimonio temporal: se busca en la instancia XBRL del filing (hechos con dimensión)
            try { const notas = await enriquecerPatrimonioTemporal(crudos.sec, cik, { fetchFn }); if (notas.length) crudos.sec.notasBalance = notas; }
            catch (e) { crudos.sec.notasBalance = [`patrimonio temporal dimensional no consultado (${e.message})`]; }
          }
        } catch (e) { errores.push(`SEC: ${e.message}`); }
      }
      if (forzar || caduca('yahoo')) {
        let y = normalizarCacheRepo(estado.cacheCuentas[u.simbolo]);
        // una caché del repositorio más antigua que el TTL no se reutiliza: arrastraría su fecha antigua al informe (caducaría en días) y se pediría todo de nuevo
        const cacheVieja = Boolean(y) && new Date(estado.cacheCuentas[u.simbolo]?.fetchedAt ?? 0).getTime() < ahora - TTL.yahoo;
        if (cacheVieja) y = null;
        try {
          // con caché del repositorio: solo se piden los conceptos que no trae; sin ella: se piden todos
          const extra = await descargarYahoo(u.simbolo, { conceptos: y && !cacheVieja ? faltanDe(u) : paraPerfil(u), fetchFn });
          y = unirYahoo(y, extra);
        } catch (e) { errores.push(y ? `Yahoo (complemento): ${e.message}` : `Yahoo: ${e.message}`); }
        if (y) crudos.yahoo = y;
      }
      if (!crudos.sec && !crudos.yahoo) throw new Error(errores.join('; ') || 'sin datos');
      crudos.actualizadoEn = new Date(ahora).toISOString();
      guardarCrudos(u.simbolo, crudos, dir);
      const inf = construirInforme(crudos, u, { ahora });
      if (errores.length) inf.calidadDatos.limitaciones.push(...errores.map((e) => `Descarga parcial (${e}).`));
      const v = validarInforme(inf);
      if (!v.ok) throw new Error('informe no válido: ' + v.errores.slice(0, 3).join(' | '));
      guardarInforme(inf, dir); res.informes++;
      res.procesadas++;
      log(`${u.simbolo}: ok${errores.length ? ' (parcial)' : ''}`);
    } catch (e) { res.errores.push({ simbolo: u.simbolo, error: e.message }); log(`${u.simbolo}: ${e.message}`); }
  }
  escribirIndice(dir);
  escribirSiCambia(path.join(dir, 'ultima-ejecucion.json'), { fin: new Date(ahora).toISOString(), ...res, errores: res.errores.slice(0, 50) });
  return res;
}

// Recalcula todos los informes desde los crudos guardados, sin red
export function recalcular({ dir = DIR_POR_DEFECTO, ahora = Date.now(), universo = cargarUniverso() } = {}) {
  let n = 0; const fallos = [];
  for (const u of universo.filter((x) => clasificar({ simbolo: x.simbolo, mercado: x.mercado }).clase === 'elegible')) {
    const c = leerCrudos(u.simbolo, dir); if (!c) continue;
    try { const inf = construirInforme(c, u, { ahora }); const v = validarInforme(inf); if (!v.ok) throw new Error(v.errores[0]); guardarInforme(inf, dir); n++; }
    catch (e) { fallos.push({ simbolo: u.simbolo, error: e.message }); }
  }
  escribirIndice(dir);
  return { recalculados: n, fallos };
}
