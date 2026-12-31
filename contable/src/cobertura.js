// Registro de COBERTURA del agente contable: una entrada identificable por cada valor del universo del agente bursátil.
// Nada desaparece en silencio: cada empresa figura con un estado explícito y con el motivo por el que su informe se integra o no.
// El IBEX 35 figura como «excluido» (no es un error de cobertura) y NUNCA tiene informe, señales ni shadow.
//
// Cuatro coberturas distintas (no se mezclan):
//   administrativa  existe una ficha (siempre, por construcción)
//   documental      hay documentación financiera identificable (documento oficial con referencia: SEC EDGAR, form + accession)
//   verificable     las cifras están respaldadas por una fuente oficial verificada
//   integracion     el informe cumple TODOS los requisitos (apto + vigente) para que el agente bursátil pueda usarlo
import fs from 'node:fs';
import path from 'node:path';
import { cargarUniversoCompleto, esExcluido } from './universo.js';
import { leerInforme, leerJson, nombreFichero, escribirSiCambia, DIR_POR_DEFECTO } from './almacen.js';
import { aptitud } from '../shadow/shadow.js';
import { leerSenales } from '../integracion/ejecutar.js';

export const ESTADOS_CONTABLES = Object.freeze(['verificado', 'no_apto', 'caducado', 'proveedor', 'ausente', 'no_aplica', 'excluido']);
const ESQUEMA = 1;

// Fuentes por mercado: lo implementado y lo que NO existe (sin inventar cobertura).
export const FUENTES_POR_MERCADO = Object.freeze({
  'S&P 500': { oficial: 'SEC EDGAR (companyfacts XBRL: 10-K/10-Q)', implementada: true, contraste: 'Yahoo Finance (proveedor no oficial, solo contraste/complemento)' },
  'IBEX 35': { oficial: null, implementada: false, contraste: null, nota: 'Excluido de la influencia contable' },
  'Referencia': { oficial: null, implementada: false, contraste: null, nota: 'Instrumento de referencia sin estados financieros' },
  _otros: { oficial: 'Registros oficiales del país (ESEF/CNMV/informes anuales/IR)', implementada: false, contraste: 'Yahoo Finance (proveedor no oficial: nunca sustituye a un informe oficial)' },
});

const cuenta = (items) => { const o = {}; for (const d of Object.values(items ?? {})) o[d?.estado ?? 'sin_estado'] = (o[d?.estado ?? 'sin_estado'] ?? 0) + 1; return o; };

function documentoSec(inf) {
  const cik = inf.fuentes?.sec?.cik;
  const items = Object.values(inf.datos?.anual?.[0]?.items ?? {}).filter((d) => d?.fuente === 'sec' && d.accn);
  if (!cik || !items.length) return null;
  const frec = new Map(); for (const d of items) frec.set(d.accn, (frec.get(d.accn) ?? 0) + 1);
  const accn = [...frec.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const d = items.find((x) => x.accn === accn);
  return { form: d.form ?? null, accn, url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replace(/-/g, '')}/`, publicadoEn: d.presentado ?? null };
}

export function entradaDe(u, inf, { ahora = Date.now(), senales = null, errorDescarga = null } = {}) {
  const base = { simbolo: u.simbolo, nombre: u.nombre, mercado: u.mercado, sector: u.sector, clase: u.clase, moneda: u.moneda ?? null };
  const nula = { documental: false, verificable: false, integracion: false };
  if (u.clase === 'excluido') return { ...base, estadoContable: 'excluido', motivo: u.motivo, cobertura: { administrativa: true, ...nula }, fuente: null, documento: null, influyeEnDecisiones: false };
  if (u.clase === 'no_aplica') return { ...base, estadoContable: 'no_aplica', motivo: u.motivo, cobertura: { administrativa: true, ...nula }, fuente: null, documento: null, influyeEnDecisiones: false };
  if (!inf) return { ...base, estadoContable: 'ausente', motivo: errorDescarga ? `sin informe contable (${errorDescarga})` : 'sin informe contable (aún no descargado o sin fuente disponible)', cobertura: { administrativa: true, ...nula }, fuente: null, documento: null, influyeEnDecisiones: false };

  const ap = aptitud(inf, ahora), cal = inf.calidadDatos ?? {};
  const sec = inf.fuentes?.sec ?? null, yh = inf.fuentes?.yahoo ?? null;
  const doc = sec ? documentoSec(inf) : null;
  const verificable = Boolean(ap.apt.informacionContableVerificada) && Boolean(sec);
  const integra = Boolean(ap.apto) && Boolean(senales?.apto);
  let estadoContable, motivo;
  if (ap.apto) { estadoContable = 'verificado'; motivo = null; }
  else if (ap.apt.apta && !ap.vigente) { estadoContable = 'caducado'; motivo = ap.motivosNoApto.join('; '); }
  else if (!sec) { estadoContable = 'proveedor'; motivo = `solo proveedor no oficial (Yahoo): ${ap.motivosNoApto.join('; ') || 'sin fuente oficial'}`; }
  else { estadoContable = 'no_apto'; motivo = ap.motivosNoApto.join('; ') || 'no cumple los requisitos de aptitud'; }
  const a0 = inf.datos?.anual?.[0];
  return {
    ...base, estadoContable, motivo,
    cobertura: { administrativa: true, documental: Boolean(doc), verificable, integracion: integra },
    fuente: { oficial: sec ? { nombre: sec.nombre, entidad: sec.entidad ?? null, cik: sec.cik ?? null, url: sec.url ?? null, obtenido: sec.obtenido ?? null } : null,
      proveedor: yh ? { nombre: yh.nombre, tipo: yh.tipo, obtenido: yh.obtenido ?? null, oficial: false } : null },
    documento: doc,
    periodo: { ejercicio: inf.ejercicio?.etiqueta ?? null, cierre: a0?.fin ?? null },
    extraidoEn: inf.actualizadoEn ?? null,
    moneda: inf.empresa?.moneda ?? u.moneda ?? null,
    calidad: { nivel: cal.nivel ?? null, apta: Boolean(ap.apt.apta), vigenteHasta: cal.vigenteHasta ?? null, vigente: ap.vigente },
    cifras: { porEstado: cuenta(a0?.items), ausentes: cal.dimensiones?.cobertura?.ausentes ?? [], estimadas: Object.entries(a0?.items ?? {}).filter(([, d]) => d?.estado === 'estimado').map(([k]) => k) },
    influyeEnDecisiones: false, // las señales solo pueden influir a través del puente, con sus propios límites del mandato
  };
}

export function construirRegistro({ dir = DIR_POR_DEFECTO, universo = cargarUniversoCompleto(), ahora = Date.now() } = {}) {
  const ult = leerJson(path.join(dir, 'ultima-ejecucion.json'));
  const errores = new Map((ult?.errores ?? []).map((e) => [e.simbolo, e.error]));
  const entradas = universo.map((u) => {
    const elegible = u.clase === 'elegible';
    return entradaDe(u, elegible ? leerInforme(u.simbolo, dir) : null, { ahora, senales: elegible ? leerSenales(u.simbolo, dir) : null, errorDescarga: errores.get(u.simbolo) ?? null });
  });
  return { esquema: ESQUEMA, generadoEn: new Date(ahora).toISOString(), resumen: resumir(entradas), fuentesPorMercado: FUENTES_POR_MERCADO, entradas };
}

export function resumir(entradas) {
  const por = {}; for (const e of entradas) por[e.estadoContable] = (por[e.estadoContable] ?? 0) + 1;
  const el = entradas.filter((e) => e.clase === 'elegible');
  const n = (f) => el.filter(f).length;
  const pct = (x) => (el.length ? Number(((100 * x) / el.length).toFixed(1)) : 0);
  const informes = n((e) => e.estadoContable !== 'ausente');
  const doc = n((e) => e.cobertura.documental), ver = n((e) => e.cobertura.verificable), integ = n((e) => e.cobertura.integracion);
  return { universo: entradas.length, excluidosIBEX: entradas.filter((e) => e.estadoContable === 'excluido').length, noAplica: entradas.filter((e) => e.estadoContable === 'no_aplica').length, elegibles: el.length, informesDisponibles: informes,
    sinInforme: el.length - informes, porEstado: por,
    cobertura: { administrativa: { n: el.length, pct: pct(el.length) }, documental: { n: doc, pct: pct(doc) }, verificable: { n: ver, pct: pct(ver) }, integracion: { n: integ, pct: pct(integ) } } };
}

// Reglas que el registro debe cumplir siempre. Devuelve la lista de errores (vacía = correcto).
export function validarRegistro(reg, universo = cargarUniversoCompleto()) {
  const e = [];
  const por = new Map((reg?.entradas ?? []).map((x) => [x.simbolo, x]));
  for (const u of universo) {
    const x = por.get(u.simbolo);
    if (!x) { e.push(`${u.simbolo}: sin entrada en el registro`); continue; }
    if (u.clase === 'elegible' && ['excluido', 'no_aplica'].includes(x.estadoContable)) e.push(`${u.simbolo}: empresa elegible marcada como ${x.estadoContable}`);
    if (u.clase === 'excluido' && (x.estadoContable !== 'excluido' || x.cobertura.integracion || x.influyeEnDecisiones)) e.push(`${u.simbolo}: el IBEX 35 debe figurar excluido y sin integración`);
    if (!ESTADOS_CONTABLES.includes(x.estadoContable)) e.push(`${u.simbolo}: estado desconocido ${x.estadoContable}`);
    if (x.cobertura.integracion && x.estadoContable !== 'verificado') e.push(`${u.simbolo}: integración sin estado verificado`);
    if (x.estadoContable === 'verificado' && (x.cifras?.estimadas?.length ?? 0) > 0 && !x.cobertura.verificable) e.push(`${u.simbolo}: cifras estimadas presentadas como verificadas`);
    if (x.cobertura.verificable && !x.fuente?.oficial) e.push(`${u.simbolo}: cobertura verificable sin fuente oficial`);
    if (x.fuente?.proveedor?.oficial) e.push(`${u.simbolo}: un proveedor figura como fuente oficial`);
    if (!['excluido', 'no_aplica', 'ausente'].includes(x.estadoContable) && !x.motivo && x.estadoContable !== 'verificado') e.push(`${u.simbolo}: estado ${x.estadoContable} sin motivo`);
  }
  for (const k of por.keys()) if (!universo.some((u) => u.simbolo === k)) e.push(`${k}: entrada que no pertenece al universo`);
  return e;
}

export function aMarkdown(reg) {
  const r = reg.resumen, c = r.cobertura;
  const L = [`# Cobertura del agente contable`, '', `Generado: ${reg.generadoEn}`, '',
    '| Concepto | Empresas |', '|---|---|',
    `| Universo total del agente bursátil | ${r.universo} |`, `| Excluidas (IBEX 35) | ${r.excluidosIBEX} |`, `| No aplica (referencia) | ${r.noAplica} |`, `| **Elegibles** | **${r.elegibles}** |`,
    `| Informes disponibles | ${r.informesDisponibles} |`, `| Sin informe | ${r.sinInforme} |`, '',
    '## Cuatro coberturas distintas (sobre las elegibles)', '', '| Cobertura | n | % |', '|---|---|---|',
    `| Administrativa (ficha) | ${c.administrativa.n} | ${c.administrativa.pct} |`, `| Documental (documento oficial identificable) | ${c.documental.n} | ${c.documental.pct} |`,
    `| Verificable (cifras respaldadas por fuente oficial) | ${c.verificable.n} | ${c.verificable.pct} |`, `| De integración (apto y vigente) | ${c.integracion.n} | ${c.integracion.pct} |`, '',
    '## Estados', '', ...Object.entries(r.porEstado).map(([k, v]) => `- ${k}: ${v}`), '',
    '## Empresas elegibles que NO se integran, con su motivo', '', '| Símbolo | Estado | Motivo |', '|---|---|---|'];
  for (const x of reg.entradas.filter((y) => y.clase === 'elegible' && y.estadoContable !== 'verificado')) L.push(`| ${x.simbolo} | ${x.estadoContable} | ${String(x.motivo ?? '').replace(/\|/g, '/').slice(0, 220)} |`);
  return L.join('\n') + '\n';
}

// Elimina TODO rastro contable de los valores excluidos (informes, crudos, señales, shadow e historial). Devuelve cuántos ficheros/carpetas borró.
export function purgarExcluidos(dir = DIR_POR_DEFECTO) {
  let n = 0;
  const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); n++; } catch { /* nada */ } };
  for (const carpeta of ['informes', 'crudos', 'integracion', 'shadow']) {
    let fs_ = []; try { fs_ = fs.readdirSync(path.join(dir, carpeta)).filter((f) => f.endsWith('.json') && f !== 'indice.json'); } catch { continue; }
    for (const f of fs_) {
      const d = leerJson(path.join(dir, carpeta, f)); const s = d?.empresa?.simbolo ?? d?.simbolo ?? f.replace(/\.json$/, '');
      const mercado = d?.empresa?.mercado ?? d?.mercado ?? d?.original?.mercado;
      if (esExcluido({ simbolo: s, mercado })) rm(path.join(dir, carpeta, f));
    }
  }
  try { for (const d of fs.readdirSync(path.join(dir, 'shadow', 'historial'))) if (esExcluido({ simbolo: d })) rm(path.join(dir, 'shadow', 'historial', d)); } catch { /* sin historial */ }
  return n;
}

export function escribirRegistro(reg, dir = DIR_POR_DEFECTO) {
  const carpeta = path.join(dir, 'cobertura'); fs.mkdirSync(carpeta, { recursive: true });
  escribirSiCambia(path.join(carpeta, 'registro.json'), reg);
  fs.writeFileSync(path.join(carpeta, 'INFORME.md'), aMarkdown(reg));
}
