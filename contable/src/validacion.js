// Validación de la primera descarga real. Recalcula a mano (fórmulas escritas aparte, sin reutilizar calculos.js) las cifras clave a partir de los
// datos originales del informe y las compara con lo que dice el informe. Opcionalmente compara con cifras de referencia escritas por una persona
// desde la memoria anual (referencias.json). No descarga nada por sí mismo: trabaja sobre los informes ya generados.
import { tieneValor } from './modelo.js';

const CLAVES = ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'capex', 'efectivo', 'deudaCorriente', 'deudaLargoPlazo', 'deudaTotal', 'activos', 'patrimonio', 'activosCorrientes', 'pasivosCorrientes'];
const val = (it, k) => (tieneValor(it?.[k]) ? it[k].v : null);
const cercano = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

function chequeo(id, esperado, obtenido, nota = '', tol = 1e-6) {
  let ok, estado;
  if (esperado == null && obtenido == null) { ok = true; estado = 'ambos ausentes'; }
  else if (esperado == null || obtenido == null) { ok = false; estado = esperado == null ? 'el informe da valor y el recálculo no puede' : 'el recálculo da valor y el informe lo marca ausente'; }
  else { ok = cercano(esperado, obtenido, tol); estado = ok ? 'coincide' : 'DIFERENTE'; }
  return { id, ok, estado, esperado, obtenido, nota };
}

export function verificarInforme(inf, { refs = null } = {}) {
  const a0 = inf.datos.anual[0], a1 = inf.datos.anual[1];
  const m0 = inf.calculos.anual[0]?.metricas ?? {};
  const out = { simbolo: inf.empresa.simbolo, mercado: inf.empresa.mercado, perfil: inf.empresa.perfil, fuentes: Object.keys(inf.fuentes), ejercicio: a0?.fin ?? null, tabla: [], chequeos: [], ausentes: [], referencias: [] };
  if (!a0) { out.chequeos.push({ id: 'hay-ejercicio', ok: false, estado: 'sin ejercicio anual', nota: '' }); return out; }
  const it = a0.items, prev = a1?.items;

  for (const k of CLAVES) {
    const d = it[k];
    if (tieneValor(d)) out.tabla.push({ concepto: k, v: d.v, estado: d.estado, fuente: d.fuente, tag: d.tag, presentado: d.presentado ?? null, obtenido: d.obtenido });
    else out.ausentes.push(k);
  }
  const deuda = val(it, 'deudaTotal') ?? (val(it, 'deudaCorriente') != null && val(it, 'deudaLargoPlazo') != null ? val(it, 'deudaCorriente') + val(it, 'deudaLargoPlazo') : null);
  if (deuda != null) out.ausentes = out.ausentes.filter((k) => k !== 'deudaTotal'); // deudaTotal se obtiene sumando sus componentes
  const caja = val(it, 'efectivoEInversiones') ?? val(it, 'efectivo');
  const div = (a, b) => (a != null && b != null && b !== 0 ? a / b : null);
  const ing = val(it, 'ingresos');

  // ---- cálculos manuales independientes ----
  const metrica = (k) => (tieneValor(m0[k]) ? m0[k].v : null);
  out.chequeos.push(chequeo('margenOperativo', div(val(it, 'resultadoOperativo'), ing), metrica('margenOperativo'), 'resultado operativo / ingresos'));
  out.chequeos.push(chequeo('margenNeto', div(val(it, 'beneficioNeto'), ing), metrica('margenNeto'), 'beneficio neto / ingresos'));
  const prevIng = val(prev, 'ingresos');
  out.chequeos.push(chequeo('crecimientoIngresos', ing != null && prevIng > 0 ? ing / prevIng - 1 : null, metrica('crecimientoIngresos'), 'ingresos / ingresos del ejercicio anterior − 1'));
  out.chequeos.push(chequeo('deudaNeta', deuda != null && caja != null ? deuda - caja : null, metrica('deudaNeta'), `deuda ${deuda} − caja ${caja}`));
  const ac = val(it, 'activosCorrientes'), pc = val(it, 'pasivosCorrientes');
  out.chequeos.push(chequeo('ratioCorriente', pc > 0 && ac != null ? ac / pc : null, metrica('ratioCorriente'), 'activos corrientes / pasivos corrientes'));
  const ocf = val(it, 'flujoOperativo'), capex = val(it, 'capex');
  const fcfInf = tieneValor(it.flujoLibre) ? it.flujoLibre.v : (inf.calculos.anual[0]?.derivados?.flujoLibre?.v ?? null);
  out.chequeos.push(chequeo('flujoLibre', ocf != null && capex != null ? ocf - Math.abs(capex) : (tieneValor(it.flujoLibre) ? it.flujoLibre.v : null), fcfInf, 'flujo operativo − |capex| (o el flujo libre original si no hay capex)'));
  const ni = val(it, 'beneficioNeto');
  out.chequeos.push(chequeo('conversionCaja', ocf != null && ni > 0 ? ocf / ni : null, metrica('conversionCaja'), 'flujo operativo / beneficio neto'));
  // TTM: suma a mano de los 4 trimestres más recientes si son contiguos (fechas separadas 70-115 días)
  const q = inf.datos.trimestral.slice(0, 4);
  const contiguos = q.length === 4 && q.every((p, i) => i === 0 || (Date.parse(q[i - 1].fin) - Date.parse(p.fin)) / 86400e3 >= 70 && (Date.parse(q[i - 1].fin) - Date.parse(p.fin)) / 86400e3 <= 115);
  const sumaIng = contiguos && q.every((p) => val(p.items, 'ingresos') != null) ? q.reduce((s, p) => s + val(p.items, 'ingresos'), 0) : null;
  const ttmIng = inf.calculos.ttm?.disponible && tieneValor(inf.calculos.ttm.items?.ingresos) ? inf.calculos.ttm.items.ingresos.v : null;
  out.chequeos.push(chequeo('ttm.ingresos', sumaIng, ttmIng, contiguos ? 'suma de los 4 últimos trimestres' : 'no hay 4 trimestres contiguos: el TTM debe estar ausente'));
  // coherencia
  out.chequeos.push({ id: 'ingresos-positivos', ok: ing == null || ing > 0, estado: ing == null || ing > 0 ? 'coincide' : 'DIFERENTE', nota: 'los ingresos deben ser positivos' });
  out.chequeos.push({ id: 'efectivo-no-negativo', ok: val(it, 'efectivo') == null || val(it, 'efectivo') >= 0, estado: 'coherencia', nota: 'el efectivo no puede ser negativo' });
  out.chequeos.push({ id: 'balance-cuadra', ok: (() => { const A = val(it, 'activos'), P = val(it, 'pasivos'), E = val(it, 'patrimonio'); return A == null || P == null || E == null || Math.abs(A - P - E) / Math.abs(A) < 0.05; })(), estado: 'coherencia', nota: 'activos ≈ pasivos + patrimonio (tolerancia 5 % por intereses minoritarios)' });
  // ningún cero silencioso: una métrica con estado ausente/no_significativo/no_aplica no puede tener valor
  const cerosFalsos = Object.entries(m0).filter(([, m]) => ['ausente', 'no_significativo', 'no_aplica'].includes(m.estado) && m.v !== null).map(([k]) => k);
  out.chequeos.push({ id: 'sin-valores-fantasma', ok: cerosFalsos.length === 0, estado: cerosFalsos.length ? 'DIFERENTE' : 'coincide', nota: cerosFalsos.join(', ') });
  out.discrepanciasEntreFuentes = inf.calidadDatos.discrepancias;

  // ---- referencias manuales (memoria anual) ----
  const r = refs?.[inf.empresa.simbolo];
  if (r) {
    const per = r.fin ? [...inf.datos.anual, ...inf.datos.trimestral].find((p) => p.fin === r.fin) : a0;
    for (const [k, esperado] of Object.entries(r.valores ?? {})) {
      if (esperado == null) continue;
      const obtenido = val(per?.items, k) ?? metrica(k);
      const tol = (r.tolPct ?? 0.5) / 100;
      out.referencias.push({ concepto: k, fin: per?.fin ?? r.fin, esperado, obtenido, ok: obtenido != null && cercano(esperado, obtenido, tol), tolPct: r.tolPct ?? 0.5 });
    }
  }
  return out;
}

export function resumenValidacion(lista) {
  const fallos = lista.flatMap((v) => [...v.chequeos.filter((c) => !c.ok).map((c) => `${v.simbolo}: ${c.id} (${c.estado})`), ...v.referencias.filter((c) => !c.ok).map((c) => `${v.simbolo}: referencia ${c.concepto} (esperado ${c.esperado}, informe ${c.obtenido})`)]);
  return { empresas: lista.length, chequeos: lista.reduce((n, v) => n + v.chequeos.length, 0), fallos };
}

export function aMarkdown(lista) {
  const f = (x) => (typeof x === 'number' ? new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 }).format(x) : x ?? 'n/d');
  const L = ['# Validación de la primera descarga real', ''];
  for (const v of lista) {
    L.push(`## ${v.simbolo} (${v.mercado}, perfil ${v.perfil}) — ejercicio ${v.ejercicio ?? 'n/d'} — fuentes: ${v.fuentes.join(', ') || 'ninguna'}`, '');
    L.push('| Concepto | Valor | Estado | Fuente | Etiqueta | Presentado | Obtenido |', '|---|---:|---|---|---|---|---|');
    for (const t of v.tabla) L.push(`| ${t.concepto} | ${f(t.v)} | ${t.estado} | ${t.fuente} | ${t.tag} | ${t.presentado ?? ''} | ${t.obtenido} |`);
    L.push('', `Ausentes: ${v.ausentes.join(', ') || 'ninguno'}`, '', '| Chequeo | Resultado | Recálculo manual | Informe | Nota |', '|---|---|---:|---:|---|');
    for (const c of v.chequeos) L.push(`| ${c.id} | ${c.ok ? '✅' : '❌'} ${c.estado} | ${f(c.esperado)} | ${f(c.obtenido)} | ${c.nota ?? ''} |`);
    if (v.referencias.length) { L.push('', '| Referencia manual | Esperado | Informe | Resultado |', '|---|---:|---:|---|'); for (const r of v.referencias) L.push(`| ${r.concepto} (${r.fin}) | ${f(r.esperado)} | ${f(r.obtenido)} | ${r.ok ? '✅' : '❌'} (±${r.tolPct} %) |`); }
    if (v.discrepanciasEntreFuentes?.length) L.push('', `Discrepancias SEC/Yahoo >2 %: ${JSON.stringify(v.discrepanciasEntreFuentes).slice(0, 600)}`);
    L.push('');
  }
  return L.join('\n');
}
