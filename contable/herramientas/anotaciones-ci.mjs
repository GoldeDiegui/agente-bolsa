#!/usr/bin/env node
// Vuelca un resumen compacto de la validación como anotaciones de GitHub Actions (::notice), legibles con la API aunque el artefacto no se pueda descargar.
// Uso: node contable/herramientas/anotaciones-ci.mjs <dirDatos> SIM [SIM...]
import fs from 'node:fs';
import path from 'node:path';
import { leerInforme, leerJson } from '../src/almacen.js';
import { verificarInforme } from '../src/validacion.js';

const [, , dir, ...simbolos] = process.argv;
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const nota = (titulo, lineas) => console.log(`::notice title=${esc(titulo).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${esc(lineas.join('\n'))}`);
const num = (v) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v);
const ITEMS = ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'capex', 'flujoLibre', 'efectivo', 'efectivoEInversiones', 'deudaTotal', 'deudaCorriente', 'deudaLargoPlazo', 'arrendamientos', 'inversionesCortoPlazo', 'activos', 'pasivos', 'patrimonio', 'patrimonioTotal', 'minoritarios', 'patrimonioTemporal', 'activosCorrientes', 'pasivosCorrientes', 'inventarios', 'clientes', 'accionesCirculacion', 'accionesMedias', 'bpa', 'amortizaciones', 'gastosFinancieros', 'impuestos'];

const ult = leerJson(path.join(dir, 'ultima-ejecucion.json'));
nota('contable: ejecución', [JSON.stringify(ult ?? 'sin ultima-ejecucion.json'), 'informes generados: ' + (fs.existsSync(path.join(dir, 'informes')) ? fs.readdirSync(path.join(dir, 'informes')).join(' ') : 'NINGUNO')]);

const bloques = [];
for (const s of simbolos) {
  const inf = leerInforme(s, dir);
  if (!inf) { bloques.push([s, [`SIN INFORME`]]); continue; }
  const v = verificarInforme(inf), a0 = inf.datos.anual[0], m0 = inf.calculos.anual[0]?.metricas ?? {}, L = [];
  L.push(`${inf.empresa.mercado}/${inf.empresa.perfil} fuentes=${Object.keys(inf.fuentes).join('+')} ejercicio=${a0?.fin ?? 'n/d'} anuales=${inf.datos.anual.length} trimestres=${inf.datos.trimestral.length} calidad=${inf.calidadDatos.nivel} moneda=${inf.empresa.moneda}`);
  const dm = inf.calidadDatos.dimensiones;
  L.push(`CALIDAD global=${inf.calidadDatos.nivel} cobertura=${dm.cobertura.nivel}(${dm.cobertura.valor}) fuente=${dm.fuente.nivel}(oficial ${dm.fuente.porcentajeOficial}) consistencia=${dm.consistencia.nivel} actualidad=${dm.actualidad.nivel}(anual ${dm.actualidad.antiguedadAnualDias}d, ref ${dm.actualidad.periodoReferencia?.tipo}:${dm.actualidad.antiguedadReferenciaDias}d, ${dm.actualidad.frecuenciaDetectada}) APTA-INVERSION=${inf.calidadDatos.aptitudDecisionesInversion?.apta} limita=${inf.calidadDatos.motivoNivel.join('+') || '-'}`);
  L.push('CONSISTENCIA ' + dm.consistencia.chequeos.map((c) => `${c.id}:${c.estado}`).join(' ') + ' | FUENTE-CLASES ' + Object.entries(dm.fuente.clases).map(([k, x]) => `${k}=${x.length}`).join(' '));
  const der = inf.calculos.anual[0]?.derivados ?? {};
  L.push('DERIVADOS ' + Object.entries(der).map(([k, d]) => (d.v != null ? `${k}=${num(d.v)}[${(d.fuentes ?? [d.fuente]).join('+')}${d.mezcla ? ' MEZCLA' : ''}]` : `${k}:${d.estado}`)).join(' '));
  L.push('DATOS ' + ITEMS.filter((k) => a0?.items?.[k]?.v != null).map((k) => `${k}=${num(a0.items[k].v)}[${a0.items[k].estado[0]}${(a0.items[k].fuente ?? '?')[0]}]`).join(' '));
  L.push('AUSENTES-ITEMS ' + ITEMS.filter((k) => a0?.items?.[k]?.v == null).join(','));
  const por = (f) => Object.entries(m0).filter(([, m]) => f(m)).map(([k]) => k).join(',');
  L.push('METRICAS-OK ' + Object.entries(m0).filter(([, m]) => m.v != null).map(([k, m]) => `${k}=${num(m.v)}`).join(' '));
  L.push('METRICAS-AUSENTES ' + por((m) => m.estado === 'ausente'));
  L.push('METRICAS-NO-SIGNIF ' + por((m) => m.estado === 'no_significativo') + ' | NO-APLICA ' + por((m) => m.estado === 'no_aplica'));
  L.push(`TTM disponible=${inf.calculos.ttm?.disponible} ${inf.calculos.ttm?.disponible ? '' : JSON.stringify(inf.calculos.ttm?.motivo ?? '')}`);
  L.push('TRIMESTRES ' + inf.datos.trimestral.slice(0, 8).map((p) => p.fin).join(','));
  L.push('ANUALES ' + inf.datos.anual.map((p) => `${p.fin}:ing=${num(p.items.ingresos?.v)}`).join(' '));
  L.push('BLOQUEANTES ' + (v.chequeos.filter((c) => !c.ok && c.severidad === 'bloqueante').map((c) => `${c.id}(${c.estado}; manual=${num(c.esperado)} informe=${num(c.obtenido)})`).join(' ') || 'ninguno'));
  L.push('AVISOS ' + (v.chequeos.filter((c) => !c.ok && c.severidad === 'aviso').map((c) => `${c.id}(${c.estado})`).join(' ') || 'ninguno') + ' | LIMITACIONES-CONOCIDAS ' + (v.chequeos.filter((c) => !c.ok && c.severidad === 'limitacion').map((c) => c.id).join(' ') || 'ninguna'));
  L.push('CHEQUEOS-OK ' + v.chequeos.filter((c) => c.ok).map((c) => c.id).join(' '));
  for (const [k, t] of Object.entries(v.trazas)) if (t) L.push(`TRAZA-${k} ` + t.map((e) => `${e.concepto}=${num(e.v)}[${e.fuente ?? 'calc'}${e.tag ? ' ' + e.tag : ''}]`).join(' ; '));
  for (const r of v.referenciasExternas) L.push(`REFERENCIA-EXTERNA ${r.concepto}: calc=${num(r.calculado)}(${r.fuenteCalculo}) ref=${num(r.referencia)}(${r.fuenteReferencia}) dif=${num(r.dif)} (${r.difPct}%) ${r.explicacion ?? 'coincide'}`);
  L.push('DISCREPANCIAS ' + JSON.stringify(inf.calidadDatos.discrepancias).slice(0, 300));
  L.push('REEXPRESIONES ' + inf.calidadDatos.reexpresiones + ' ANOMALIAS ' + inf.evaluacion.anomalias.map((x) => x.id + ':' + x.severidad).join(','));
  L.push('LIMITACIONES ' + inf.calidadDatos.limitaciones.join(' || ').slice(0, 200));
  bloques.push([s, L]);
}
// una anotación por empresa (GitHub corta el mensaje de cada anotación en torno a 4 KB)
for (const [s, L] of bloques) nota(`contable: ${s}`, L.map((l) => (l.length > 1500 ? l.slice(0, 1500) + '…' : l)));
