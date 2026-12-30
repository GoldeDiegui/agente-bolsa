#!/usr/bin/env node
/**
 * Programador horario gratuito del gestor (solo GitHub Actions, repositorio público).
 *
 * Por qué existe: GitHub retrasa y descarta muchos disparos `schedule` (el cron de cada 5 minutos y el horario por zona horaria
 * generaron una pequeña fracción de las ejecuciones esperadas). Un `workflow_dispatch` hecho con GITHUB_TOKEN sí crea ejecución
 * siempre, así que la cadena horaria se sostiene con dispatches y el cron queda solo como arranque/respaldo.
 *
 * Arquitectura:
 *   · gestor-horario.yml → «controlador». Un controlador atiende UNA franja (hh:23 UTC, lun-vie, 07:23-21:23):
 *       espera la franja → pide una pasada de trade al gestor (con reintentos y sin duplicar) → supervisa que no se la cancelen
 *       (reintenta si el grupo de concurrencia del gestor la descartó) → espera la franja siguiente → lanza al siguiente controlador.
 *   · Un fallo al pedir la pasada NO rompe la cadena: se registra, se sigue encadenando y el trabajo termina en rojo al final.
 *   · Si la cadena cae igualmente, los arranques de respaldo (cada hora, mismo minuto) la retoman. Todos los controladores comparten
 *     el grupo de concurrencia `gestor-horario` (uno en marcha y, como mucho, uno pendiente: el más reciente sustituye al anterior).
 *   · Idempotencia: cada pasada lleva el título «Gestor trade <franja>»; no se pide una pasada si ya existe una viva para esa
 *     franja, y el gestor se descarta a sí mismo si encuentra otra anterior igual (comando `validar`).
 *   · Nada de esto lee ni escribe carteras, estrategias ni señales. gate.js sigue siendo la protección final.
 */
const API = 'https://api.github.com';
export const WORKFLOW_GESTOR = 'gestor.yml';
export const WORKFLOW_CONTROLADOR = 'gestor-horario.yml';
export const REF = 'main';
export const MINUTO_FRANJA = 23;
export const HORA_INICIO_UTC = 7;
export const HORA_FIN_UTC = 21;
export const HORA_MS = 60 * 60 * 1000;
export const TOLERANCIA_RETRASO_MS = 15 * 60 * 1000;
export const TOLERANCIA_ANTICIPACION_MS = 60 * 1000;
export const VENTANA_REINTENTO_MS = 10 * 60 * 1000; // una pasada cancelada solo se repite si aún es de su franja
export const SONDEO_MS = 3 * 60 * 1000;
export const REINTENTOS_DISPATCH = 3;
export const ESPERA_REINTENTO_MS = [2000, 6000, 15000];

// ---------- franjas ----------
export function parseFranjaUTC(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:23:00Z$/.test(value)) {
    throw new Error('franja_utc debe tener formato YYYY-MM-DDTHH:23:00Z.');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString().replace('.000Z', 'Z') !== value) {
    throw new Error('franja_utc no es una fecha UTC válida.');
  }
  return date;
}
export const franjaISO = (date) => date.toISOString().replace('.000Z', 'Z');

export function esFranjaTrade(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return false;
  const day = date.getUTCDay();
  const hour = date.getUTCHours();
  return day >= 1 && day <= 5 && hour >= HORA_INICIO_UTC && hour <= HORA_FIN_UTC &&
    date.getUTCMinutes() === MINUTO_FRANJA && date.getUTCSeconds() === 0;
}

export function franjaDeEstaHora(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), MINUTO_FRANJA, 0, 0));
}
export function primeraFranjaFutura(now) {
  let slot = franjaDeEstaHora(now);
  if (slot.getTime() <= now.getTime()) slot = new Date(slot.getTime() + HORA_MS);
  return esFranjaTrade(slot) ? slot : null;
}
export function siguienteFranjaTrade(slot) {
  const next = new Date(slot.getTime() + HORA_MS);
  return esFranjaTrade(next) ? next : null;
}
export function estaEnVentanaDeDespacho(slot, now) {
  if (!esFranjaTrade(slot)) return false;
  const delta = now.getTime() - slot.getTime();
  return delta >= -TOLERANCIA_ANTICIPACION_MS && delta <= TOLERANCIA_RETRASO_MS;
}

// ---------- trazabilidad ----------
export const tituloGestor = (modo, franja) => `Gestor ${modo} ${franja}`;
export function horaMadrid(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${p.timeZoneName}`;
}
/** Crea el registrador: una línea JSON por evento (UTC, Madrid, franja, modo, origen, resultado, motivo) y una fila en el resumen del job. */
export function crearTraza({ reloj, env = process.env, salida = (l) => console.log(l), escribirResumen = null, origen = 'github-chain' } = {}) {
  const filas = [];
  const traza = (evento, datos = {}) => {
    const ahora = reloj.ahora();
    const linea = { evento, utc: ahora.toISOString(), madrid: horaMadrid(ahora), origen, ...datos };
    salida(JSON.stringify(linea));
    filas.push(linea);
    return linea;
  };
  traza.volcarResumen = () => {
    const f = escribirResumen;
    if (!f || !filas.length) return null;
    const celda = (x) => String(x ?? '').replace(/\|/g, '/');
    const md = ['## Trazabilidad del programador horario', '', '| Evento | UTC | Madrid | Franja | Modo | Origen | Resultado / motivo |', '|---|---|---|---|---|---|---|',
      ...filas.map((l) => `| ${celda(l.evento)} | ${celda(l.utc)} | ${celda(l.madrid)} | ${celda(l.franja)} | ${celda(l.modo)} | ${celda(l.origen)} | ${celda(l.resultado ?? l.motivo)} |`), ''].join('\n');
    f(md);
    return md;
  };
  traza.filas = filas;
  return traza;
}

// ---------- API de GitHub (inyectable para las pruebas) ----------
export function crearApi({ token, repositorio, fetchFn = fetch }) {
  const cab = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'agente-bolsa-github-scheduler' };
  const base = `${API}/repos/${repositorio}/actions/workflows`;
  return {
    async despachar(workflow, inputs) {
      const r = await fetchFn(`${base}/${encodeURIComponent(workflow)}/dispatches`, { method: 'POST', headers: cab, body: JSON.stringify({ ref: REF, inputs }), signal: AbortSignal.timeout(20000) });
      if (r.status !== 204) throw new Error(`GitHub rechazó ${workflow} (HTTP ${r.status}). ${(await r.text()).slice(0, 500)}`);
    },
    async ejecuciones(workflow, desdeISO) {
      const r = await fetchFn(`${base}/${encodeURIComponent(workflow)}/runs?per_page=100&event=workflow_dispatch&created=${encodeURIComponent('>=' + desdeISO)}`, { headers: cab, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`No se pudo listar ${workflow} (HTTP ${r.status}).`);
      const j = await r.json();
      return (j.workflow_runs ?? []).map((x) => ({ id: x.id, estado: x.status, conclusion: x.conclusion, titulo: x.display_title, creada: x.created_at }));
    },
  };
}

export const reloj = {
  ahora: () => new Date(),
  dormir: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))),
};
async function esperarHasta(rj, fecha) {
  for (;;) {
    const falta = fecha.getTime() - rj.ahora().getTime();
    if (falta <= 0) return;
    await rj.dormir(Math.min(falta, 5 * 60 * 1000));
  }
}

/** Una pasada «viva» para esa franja: en cola, en marcha o terminada sin haber sido cancelada. */
export const estaViva = (r) => r.estado !== 'completed' || r.conclusion !== 'cancelled';
export async function pasadasDeFranja(api, modo, franja, rj) {
  const desde = new Date(Date.parse(franja) - 45 * 60e3).toISOString();
  const titulo = tituloGestor(modo, franja);
  return (await api.ejecuciones(WORKFLOW_GESTOR, desde)).filter((r) => r.titulo === titulo);
}

/** workflow_dispatch con reintentos. Devuelve { ok, intentos, error }. Nunca lanza. */
export async function despacharConReintentos(api, workflow, inputs, rj, { reintentos = REINTENTOS_DISPATCH, esperas = ESPERA_REINTENTO_MS } = {}) {
  let error = null;
  for (let i = 1; i <= reintentos; i++) {
    try { await api.despachar(workflow, inputs); return { ok: true, intentos: i, error: null }; }
    catch (e) { error = e instanceof Error ? e.message : String(e); if (i < reintentos) await rj.dormir(esperas[Math.min(i - 1, esperas.length - 1)]); }
  }
  return { ok: false, intentos: reintentos, error };
}

/**
 * Controlador: atiende una franja y deja lanzado al siguiente controlador.
 * opciones.simulacion: pide ciclos de DATOS (inocuos) en lugar de trade, no exige horario de mercado y permite acortar el paso
 * entre franjas; sirve para demostrar permisos, encadenamiento y concurrencia sin tocar carteras.
 */
export async function controlar({ env = process.env, api, rj = reloj, traza, simulacion = false, pasoMs = HORA_MS, saltos = Infinity }) {
  const modo = simulacion ? 'datos' : 'trade';
  const origenGestor = simulacion ? 'simulacion' : 'github-chain';
  let hayFallo = null;
  const ahora0 = rj.ahora();
  const entrada = env.INPUT_FRANJA_UTC;
  // la simulación admite franjas a cualquier minuto (para acortar el paso); producción exige hh:23 UTC
  let slot = entrada ? (simulacion ? new Date(entrada) : parseFranjaUTC(entrada)) : (simulacion ? new Date(Math.floor(ahora0.getTime() / 60e3) * 60e3) : franjaDeEstaHora(ahora0));
  const valida = (s) => (simulacion ? Number.isFinite(s.getTime()) : esFranjaTrade(s));
  const siguiente = (s) => (simulacion ? (saltos - 1 > 0 ? new Date(s.getTime() + pasoMs) : null) : siguienteFranjaTrade(s));
  const F = (s) => (s ? franjaISO(s) : null);

  traza('controlador_inicio', { franja: F(slot), modo, origen: env.EVENT === 'schedule' ? 'schedule (respaldo)' : env.EVENT === 'workflow_dispatch' ? (entrada ? 'cadena' : 'manual') : env.EVENT });
  if (!valida(slot)) { traza('cadena_detenida', { franja: F(slot), motivo: 'la franja cae fuera de lunes-viernes, 07:23-21:23 UTC' }); return { estado: 'detenida', fallo: null }; }

  if (!simulacion && rj.ahora().getTime() - slot.getTime() > TOLERANCIA_RETRASO_MS) {
    const perdida = slot;
    slot = primeraFranjaFutura(rj.ahora());
    traza('franja_omitida', { franja: F(perdida), motivo: `el controlador llegó con más de ${TOLERANCIA_RETRASO_MS / 60000} min de retraso: no se opera con retraso` });
    if (!slot) { traza('cadena_detenida', { motivo: 'no queda otra franja hoy' }); return { estado: 'detenida', fallo: null }; }
  }
  if (slot.getTime() - rj.ahora().getTime() > HORA_MS + TOLERANCIA_ANTICIPACION_MS && !simulacion) {
    traza('cadena_detenida', { franja: F(slot), motivo: 'franja futura fuera de tolerancia' }); return { estado: 'detenida', fallo: null };
  }
  await esperarHasta(rj, slot);

  // --- pasada de este controlador ---
  const franja = F(slot);
  const ventana = simulacion || estaEnVentanaDeDespacho(slot, rj.ahora());
  if (!ventana) {
    traza('franja_omitida', { franja, motivo: 'fuera de la tolerancia al despachar: no se opera con retraso' });
  } else {
    let viva = [];
    try { viva = (await pasadasDeFranja(api, modo, franja, rj)).filter(estaViva); } catch (e) { traza('aviso', { franja, modo, motivo: `no se pudo comprobar duplicados (${e.message}); se continúa` }); }
    if (viva.length) traza('pasada_omitida', { franja, modo, origen: origenGestor, motivo: `duplicada: ya existe la pasada ${viva[0].id} (${viva[0].estado}${viva[0].conclusion ? '/' + viva[0].conclusion : ''}) para esta franja` });
    else {
      const inputs = { modo, origen: origenGestor, franja_utc: franja };
      const d = await despacharConReintentos(api, WORKFLOW_GESTOR, inputs, rj);
      if (d.ok) traza('pasada_solicitada', { franja, modo, origen: origenGestor, resultado: `dispatch aceptado (intento ${d.intentos})` });
      else { hayFallo = d.error; traza('pasada_fallida', { franja, modo, origen: origenGestor, resultado: 'error', motivo: `no se pudo pedir la pasada: ${d.error}` }); }
    }

    // --- supervisión: si el grupo de concurrencia del gestor cancela la pasada, se repite mientras siga siendo de su franja ---
    const limiteSupervision = simulacion ? slot.getTime() + pasoMs * 0.75 : Math.min(slot.getTime() + VENTANA_REINTENTO_MS, slot.getTime() + pasoMs - 5 * 60e3);
    let reintentosCancelada = 0;
    for (let n = 0; n < 6 && rj.ahora().getTime() < limiteSupervision && !hayFallo; n++) {
      await rj.dormir(simulacion ? Math.min(SONDEO_MS, pasoMs / 4) : SONDEO_MS);
      let lista = [];
      try { lista = await pasadasDeFranja(api, modo, franja, rj); } catch { continue; }
      if (lista.some((r) => estaViva(r) && r.estado === 'completed')) break;
      if (lista.some(estaViva)) continue; // en cola o en marcha
      if (lista.length && reintentosCancelada < 2 && rj.ahora().getTime() < limiteSupervision - 60e3) {
        reintentosCancelada++;
        const d = await despacharConReintentos(api, WORKFLOW_GESTOR, { modo, origen: origenGestor, franja_utc: franja }, rj);
        traza(d.ok ? 'pasada_repetida' : 'pasada_fallida', { franja, modo, origen: origenGestor, resultado: d.ok ? 'repetida tras cancelación por concurrencia' : 'error', motivo: d.ok ? 'la pasada fue cancelada por el grupo de concurrencia' : d.error });
        if (!d.ok) hayFallo = d.error;
      }
    }
  }

  // --- encadenar el siguiente controlador (ocurra lo que ocurra con la pasada) ---
  const next = siguiente(slot);
  if (!next) { traza('cadena_detenida', { franja, motivo: simulacion ? 'se alcanzó el número de saltos de la simulación' : 'última franja del día completada' }); return { estado: 'completada', fallo: hayFallo }; }
  await esperarHasta(rj, next);
  try {
    const lista = await pasadasDeFranja(api, modo, franja, rj);
    const r = lista.find(estaViva) ?? lista[0];
    traza('resultado_pasada', { franja, modo, origen: origenGestor, resultado: r ? `${r.estado}${r.conclusion ? '/' + r.conclusion : ''} (run ${r.id})` : 'no consta ninguna ejecución del gestor para la franja' });
  } catch { /* la trazabilidad no debe romper la cadena */ }
  const inputsNext = { franja_utc: F(next) };
  if (simulacion) Object.assign(inputsNext, { simulacion: 'true', saltos: String(saltos - 1), paso_minutos: String(pasoMs / 60e3) });
  const d = await despacharConReintentos(api, WORKFLOW_CONTROLADOR, inputsNext, rj);
  if (d.ok) traza('cadena_continua', { franja: F(next), resultado: `siguiente controlador lanzado (intento ${d.intentos})` });
  else { traza('cadena_rota', { franja: F(next), resultado: 'error', motivo: `no se pudo lanzar el siguiente controlador: ${d.error}. Los arranques de respaldo la retomarán.` }); hayFallo = hayFallo ?? d.error; }
  return { estado: d.ok ? 'encadenada' : 'rota', fallo: hayFallo };
}

/**
 * Guarda del gestor: decide si una pasada encadenada debe ejecutarse. Escribe go=true|false y motivo en GITHUB_OUTPUT.
 * Se omite si llega caducada (> 15 min), si la franja no es válida, o si ya hay otra pasada viva anterior para la misma franja.
 */
export async function validarPasada({ env = process.env, api = null, rj = reloj, traza }) {
  const { EVENT: evento, INPUT_ORIGEN: origen, INPUT_FRANJA_UTC: franja, INPUT_MODO: modo = 'trade' } = env;
  const res = (go, motivo, extra = {}) => ({ go, motivo, ...extra });
  if (evento !== 'workflow_dispatch' || origen !== 'github-chain') return res(true, 'ejecución no encadenada: sin restricción de franja');
  if (!franja) throw new Error('Un disparo encadenado debe indicar franja_utc.');
  const slot = parseFranjaUTC(franja);
  if (!esFranjaTrade(slot)) return res(false, 'la franja prevista no es una franja de trade válida');
  const delta = rj.ahora().getTime() - slot.getTime();
  if (delta < -TOLERANCIA_ANTICIPACION_MS || delta > TOLERANCIA_RETRASO_MS) return res(false, `caducada: llegó ${Math.round(delta / 1000)} s después de su franja (máximo ${TOLERANCIA_RETRASO_MS / 1000} s): no se opera con retraso`);
  if (api && env.GITHUB_RUN_ID) {
    try {
      const otras = (await pasadasDeFranja(api, modo, franja, rj)).filter((r) => String(r.id) < String(env.GITHUB_RUN_ID) && estaViva(r));
      if (otras.length) return res(false, `duplicada: la pasada ${otras[0].id} ya atiende esta franja`);
    } catch (e) { traza?.('aviso', { franja, modo, motivo: `no se pudo comprobar duplicados (${e.message}); se ejecuta` }); }
  }
  return res(true, 'dentro de su franja y sin duplicados');
}

// ---------- línea de órdenes ----------
async function main() {
  const cmd = process.argv[2] ?? 'controlar';
  const env = process.env;
  const fs = await import('node:fs');
  const traza = crearTraza({ reloj, env, origen: cmd === 'validar' ? (env.INPUT_ORIGEN || 'schedule') : 'github-chain', escribirResumen: env.GITHUB_STEP_SUMMARY ? (t) => fs.appendFileSync(env.GITHUB_STEP_SUMMARY, t) : null });
  const repositorio = env.GITHUB_REPOSITORY || 'GoldeDiegui/agente-bolsa';
  const api = env.GH_TOKEN ? crearApi({ token: env.GH_TOKEN, repositorio }) : null;
  if (cmd === 'validar') {
    const r = await validarPasada({ env, api, rj: reloj, traza });
    traza(r.go ? 'pasada_aceptada' : 'pasada_omitida', { franja: env.INPUT_FRANJA_UTC || null, modo: env.INPUT_MODO, origen: env.INPUT_ORIGEN || env.EVENT, resultado: r.go ? 'se ejecuta' : 'omitida', motivo: r.motivo });
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `go=${r.go}\nmotivo=${r.motivo.replace(/\n/g, ' ')}\n`);
    if (!r.go) console.log(`::warning title=Pasada omitida::${r.motivo}`);
    traza.volcarResumen();
    return;
  }
  if (!api) throw new Error('Falta GITHUB_TOKEN; revisa permissions.actions: write.');
  const simulacion = env.INPUT_SIMULACION === 'true';
  const pasoMs = simulacion ? Math.max(1, Number(env.INPUT_PASO_MINUTOS || 3)) * 60e3 : HORA_MS;
  const saltos = simulacion ? Math.max(1, Number(env.INPUT_SALTOS || 3)) : Infinity;
  let r;
  try { r = await controlar({ env, api, rj: reloj, traza, simulacion, pasoMs, saltos }); }
  finally { traza.volcarResumen(); }
  if (r.fallo) { console.error(`[gestor-horario] ${r.fallo}`); process.exitCode = 1; }
}

if (process.argv[1] && process.argv[1].endsWith('gestor-horario.js')) {
  main().catch((error) => { console.error(`[gestor-horario] ${error instanceof Error ? error.message : 'Error desconocido'}`); process.exitCode = 1; });
}
