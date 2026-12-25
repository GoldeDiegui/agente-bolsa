// Validación de la primera descarga real. Recalcula a mano (fórmulas escritas aparte, sin reutilizar calculos.js) las cifras clave a partir de los
// datos originales del informe y las compara con lo que dice el informe. Opcionalmente compara con cifras de referencia escritas por una persona
// desde la memoria anual (referencias.json). No descarga nada por sí mismo: trabaja sobre los informes ya generados.
import { tieneValor } from './modelo.js';
import { validarInforme } from './informe.js';

const val = (it, k) => (tieneValor(it?.[k]) ? it[k].v : null);
const cercano = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

// Severidades: «bloqueante» (el dato o el cálculo es incorrecto: impide publicar), «aviso» (conviene revisar, no impide) y
// «limitacion» (carencia conocida y declarada que hoy no se puede resolver). Un chequeo con ok = true no tiene severidad que mostrar.
function chequeo(id, esperado, obtenido, nota = '', tol = 1e-6, severidad = 'bloqueante') {
  let ok, estado;
  if (esperado == null && obtenido == null) { ok = true; estado = 'ambos ausentes'; }
  else if (esperado == null || obtenido == null) { ok = false; estado = esperado == null ? 'el informe da valor y el recálculo no puede' : 'el recálculo da valor y el informe lo marca ausente'; }
  else { ok = cercano(esperado, obtenido, tol); estado = ok ? 'coincide' : 'DIFERENTE'; }
  return { id, ok, estado, severidad: ok ? null : severidad, esperado, obtenido, nota };
}
const simple = (id, ok, estado, nota, severidad = 'bloqueante') => ({ id, ok, estado, severidad: ok ? null : severidad, nota });
const noAplicaOk = (id, m) => simple(id, m?.estado === 'no_aplica' && m.v === null, m?.estado === 'no_aplica' ? 'no_aplica (correcto en banca)' : `debería ser no_aplica y es ${m?.estado ?? 'inexistente'}`, 'perfil financiero: el indicador industrial no es comparable');

export function verificarInforme(inf, { refs = null } = {}) {
  const a0 = inf.datos.anual[0], a1 = inf.datos.anual[1];
  const c0 = inf.calculos.anual[0];
  const m0 = c0?.metricas ?? {}, der = c0?.derivados ?? {};
  const financiero = inf.empresa.perfil === 'financiero';
  const out = { simbolo: inf.empresa.simbolo, mercado: inf.empresa.mercado, perfil: inf.empresa.perfil, fuentes: Object.keys(inf.fuentes), ejercicio: a0?.fin ?? null, calidad: { global: inf.calidadDatos.nivel, ...Object.fromEntries(Object.entries(inf.calidadDatos.dimensiones ?? {}).map(([k, v]) => [k, v.nivel])) }, tabla: [], chequeos: [], ausentes: [], referencias: [], referenciasExternas: c0?.referenciasExternas ?? [], trazas: {} };
  if (!a0) { out.chequeos.push(simple('hay-ejercicio', false, 'sin ejercicio anual', '')); return out; }
  const it = a0.items, prev = a1?.items;
  const contrato = validarInforme(inf);
  out.chequeos.push(simple('contrato-informe', contrato.ok, contrato.ok ? 'coincide' : contrato.errores.slice(0, 3).join(' | '), 'el informe cumple el contrato (estados, fórmulas, trazabilidad)'));

  const CLAVES = ['ingresos', 'resultadoOperativo', 'beneficioNeto', 'flujoOperativo', 'capex', 'efectivo', 'inversionesCortoPlazo', 'efectivoEInversiones', 'deudaCorriente', 'deudaLargoPlazo', 'arrendamientos', 'deudaTotal', 'activos', 'patrimonio', 'minoritarios', 'patrimonioTemporal', 'patrimonioTotal', 'activosCorrientes', 'pasivosCorrientes'];
  for (const k of CLAVES) {
    const d = it[k];
    if (tieneValor(d)) out.tabla.push({ concepto: k, v: d.v, estado: d.estado, fuente: d.fuente, tag: d.tag, presentado: d.presentado ?? null, obtenido: d.obtenido });
    else if (!(financiero && ['capex', 'deudaCorriente', 'deudaLargoPlazo', 'deudaTotal', 'activosCorrientes', 'pasivosCorrientes', 'arrendamientos', 'inversionesCortoPlazo', 'efectivoEInversiones'].includes(k)) && !['minoritarios', 'patrimonioTemporal', 'patrimonioTotal', 'arrendamientos', 'inversionesCortoPlazo', 'efectivoEInversiones'].includes(k)) out.ausentes.push(k);
  }
  const val2 = (k) => (tieneValor(it[k]) ? it[k].v : tieneValor(der[k]) ? der[k].v : null);
  const div = (a, b) => (a != null && b != null && b !== 0 ? a / b : null);
  const ing = val(it, 'ingresos');
  const metrica = (k) => (tieneValor(m0[k]) ? m0[k].v : null);

  // ---- no_aplica en banca: se comprueba que NO se calculen (y no se marcan como fallo) ----
  if (financiero) {
    for (const k of ['deudaNeta', 'conversionCaja', 'conversionFcf', 'ndEbitda', 'fondoManiobra', 'ratioCorriente', 'margenEbitda', 'roic']) out.chequeos.push(noAplicaOk(`${k}-no-aplica`, m0[k]));
    for (const k of ['ebitda', 'flujoLibre']) out.chequeos.push(simple(`${k}-no-aplica`, der[k] === undefined || der[k].estado === 'no_aplica', 'no_aplica (correcto en banca)', 'no se presenta un flujo libre / EBITDA industrial para un banco'));
  }

  // ---- cálculos manuales independientes ----
  out.chequeos.push(chequeo('margenOperativo', div(val(it, 'resultadoOperativo'), ing), metrica('margenOperativo'), 'resultado operativo / ingresos'));
  out.chequeos.push(chequeo('margenNeto', div(val(it, 'beneficioNeto'), ing), metrica('margenNeto'), 'beneficio neto / ingresos'));
  const prevIng = val(prev, 'ingresos');
  out.chequeos.push(chequeo('crecimientoIngresos', ing != null && prevIng > 0 ? ing / prevIng - 1 : null, metrica('crecimientoIngresos'), 'ingresos / ingresos del ejercicio anterior − 1'));
  const ni = val(it, 'beneficioNeto');
  if (!financiero) {
    // deuda financiera = corriente + largo plazo (+ papel comercial si la fuente lo informa)
    const dC = val(it, 'deudaCorriente'), dL = val(it, 'deudaLargoPlazo'), dO = val(it, 'deudaCortoPlazoOtra');
    // misma regla contable, escrita aparte: DebtCurrent ya incluye préstamos y papel comercial; ShortTermBorrowings ≥ parte corriente la engloba; el papel comercial se suma
    const dOtag = it.deudaCortoPlazoOtra?.tag, dCtag = it.deudaCorriente?.tag;
    const mismaFuente = it.deudaCortoPlazoOtra?.fuente === it.deudaCorriente?.fuente;
    const cur = dO == null || dCtag === 'DebtCurrent' || !mismaFuente ? dC : dOtag === 'ShortTermBorrowings' && dO >= dC ? dO : dC + dO;
    const deudaMan = dC != null && dL != null ? cur + dL : null;
    const df = der.deudaFinanciera ?? it.deudaFinanciera;
    const incons = df?.estado === 'inconsistente';
    if (incons) {
      out.chequeos.push(simple('deuda-conciliada', false, 'inconsistente', `${df.motivo}`, 'limitacion'));
      out.chequeos.push(simple('deuda-inconsistente-no-alimenta', !tieneValor(m0.deudaNeta) && !tieneValor(m0.ndEbitda), tieneValor(m0.deudaNeta) ? 'la deuda inconsistente ha alimentado la deuda neta' : 'aislada (deuda neta y ND/EBITDA ausentes)', 'una deuda que no concilia no puede alimentar ratios'));
    } else {
      out.chequeos.push(chequeo('deudaFinanciera', deudaMan, tieneValor(df) ? df.v : null, `corriente ${dC} + largo plazo ${dL}${dO != null ? ' + corto plazo otra ' + dO : ''}`));
      const tot = val(it, 'deudaTotal'), arr = val(it, 'arrendamientos');
      if (tot != null && deudaMan != null) out.chequeos.push(simple('deuda-total-concilia', cercano(tot, deudaMan, 0.005) || (arr != null && cercano(tot, deudaMan + arr, 0.005)), cercano(tot, deudaMan, 0.005) ? 'total = componentes' : 'total = componentes + arrendamientos', `total de la fuente ${tot}; componentes ${deudaMan}; arrendamientos ${arr}`));
    }
    // deuda neta: se reconstruye con la caja que el propio informe declara en sus «entradas»
    const nd = m0.deudaNeta;
    if (tieneValor(nd)) {
      const entCaja = (nd.entradas ?? []).find((e) => e.concepto !== 'deudaFinanciera');
      // la caja puede ser un dato original (datos) o un derivado mostrado en «derivados»; en ambos casos debe existir con el MISMO valor
      const cands = entCaja ? [it[entCaja.concepto], der[entCaja.concepto]].filter(tieneValor) : [];
      let origen = cands.find((c) => c.v === entCaja.v) ?? null;
      if (origen && origen === der[entCaja?.concepto] && entCaja.concepto === 'efectivoEInversiones') {
        // derivado: efectivo + inversiones a corto plazo, ambos presentes en «datos» con ese total
        const e = val(it, 'efectivo'), inv = val(it, 'inversionesCortoPlazo');
        if (!(e != null && inv != null && Math.abs(e + inv - entCaja.v) <= 1e-6 * Math.max(1, Math.abs(entCaja.v)))) origen = null;
      }
      out.trazas.deudaNeta = nd.entradas ?? null;
      out.chequeos.push(chequeo('deudaNeta', deudaMan != null && entCaja ? deudaMan - entCaja.v : null, nd.v, `deuda financiera ${deudaMan} − ${entCaja?.concepto} ${entCaja?.v} (${entCaja?.fuente})`));
      out.chequeos.push(simple('deudaNeta-caja-trazable', Boolean(entCaja) && origen != null && tieneValor(origen) && origen.v === entCaja.v, entCaja ? `caja = ${entCaja.concepto} (${entCaja.fuente}, ${entCaja.periodo})` : 'sin entradas', 'la caja usada coincide con un dato mostrado en el informe'));
      if (nd.mezcla) out.chequeos.push(simple('deudaNeta-fuentes', false, 'mezcla', nd.mezcla, 'aviso'));
    } else out.chequeos.push(chequeo('deudaNeta', null, null, 'sin deuda neta'));
    const ac = val(it, 'activosCorrientes'), pc = val(it, 'pasivosCorrientes');
    // perfil inmobiliario: sin circulante (ratio corriente y rotaciones no aplican): el informe NO debe mostrarlo y el validador no lo exige
    const esperaCorriente = inf.empresa.perfil !== 'inmobiliario' && pc > 0 && ac != null ? ac / pc : null;
    out.chequeos.push(chequeo('ratioCorriente', esperaCorriente, metrica('ratioCorriente'), inf.empresa.perfil === 'inmobiliario' ? 'perfil inmobiliario: sin circulante, ratio corriente no aplica (no debe aparecer)' : 'activos corrientes / pasivos corrientes'));
    // flujo libre: operativo − |capex|, siempre calculado; el de Yahoo es solo referencia
    const ocf = val(it, 'flujoOperativo'), capex = tieneValor(der.capex) ? der.capex.v : val(it, 'capex');
    const fl = der.flujoLibre ?? (tieneValor(it.flujoLibre) && it.flujoLibre.estado === 'calculado' ? it.flujoLibre : null);
    out.chequeos.push(chequeo('flujoLibre', ocf != null && capex != null ? ocf - Math.abs(capex) : null, tieneValor(fl) ? fl.v : null, `flujo operativo ${ocf} − |capex| ${capex}`));
    if (fl?.entradas) out.trazas.flujoLibre = fl.entradas;
    if (fl?.mezcla) out.chequeos.push(simple('flujoLibre-fuentes', false, 'mezcla', fl.mezcla, 'aviso'));
    for (const r of out.referenciasExternas.filter((x) => !x.coincide)) out.chequeos.push(simple(`referencia-externa-${r.concepto}`, false, `${r.difPct} % de diferencia con ${r.fuenteReferencia}`, r.explicacion, r.explicacion?.startsWith('causa no identificada') ? 'aviso' : 'limitacion'));
    out.chequeos.push(chequeo('conversionCaja', ocf != null && ni > 0 ? ocf / ni : null, metrica('conversionCaja'), 'flujo operativo / beneficio neto'));
  }
  // TTM
  const q = inf.datos.trimestral.slice(0, 4);
  const contiguos = q.length === 4 && q.every((p, i) => i === 0 || (Date.parse(q[i - 1].fin) - Date.parse(p.fin)) / 86400e3 >= 70 && (Date.parse(q[i - 1].fin) - Date.parse(p.fin)) / 86400e3 <= 115);
  const sumaIng = contiguos && q.every((p) => val(p.items, 'ingresos') != null) ? q.reduce((s, p) => s + val(p.items, 'ingresos'), 0) : null;
  const ttmIng = inf.calculos.ttm?.disponible && tieneValor(inf.calculos.ttm.items?.ingresos) ? inf.calculos.ttm.items.ingresos.v : null;
  out.chequeos.push(chequeo('ttm.ingresos', sumaIng, ttmIng, contiguos ? 'suma de los 4 últimos trimestres' : 'no hay 4 trimestres contiguos: el TTM debe estar ausente'));
  // coherencia
  out.chequeos.push(simple('ingresos-positivos', ing == null || ing > 0, ing == null || ing > 0 ? 'coincide' : 'DIFERENTE', 'los ingresos deben ser positivos'));
  out.chequeos.push(simple('efectivo-no-negativo', val(it, 'efectivo') == null || val(it, 'efectivo') >= 0, 'coherencia', 'el efectivo no puede ser negativo'));
  // identidad del balance: activos = pasivos + patrimonio total (SIN tolerancia ampliada; solo redondeo 0,5 %). Recalculada aparte, con la misma norma:
  // solo es definitiva si todos los términos son de la MISMA fuente; con fuentes mezcladas una diferencia es un aviso (no concluyente), no un error.
  {
    const A = val(it, 'activos'), P = val(it, 'pasivos'), pasivoDerivado = it.pasivos?.estado === 'calculado';
    const fu = (k) => (tieneValor(it[k]) ? it[k].fuente : null), S = fu('activos');
    const mis = (k) => (fu(k) === S ? val(it, k) : null);
    let tot = mis('patrimonioTotal'); const pat = mis('patrimonio'), mi = mis('minoritarios');
    if (tot != null && pat != null && tot - pat < -0.005 * Math.abs(A)) tot = null;           // total < atribuible: dato no fiable (se declara en el informe)
    let E = tot ?? (pat != null && mi != null ? pat + mi : pat), concl = tot != null || (pat != null && mi != null), mezcla = fu('pasivos') !== S;
    const sinTotalDescartado = tot == null && pat != null && mi == null && tieneValor(it.patrimonioTotal) && val(it, 'patrimonioTotal') - pat < -0.005 * Math.abs(A);
    if (sinTotalDescartado) concl = true;
    if (E == null) { const o = val(it, 'patrimonioTotal') ?? (val(it, 'patrimonio') != null && val(it, 'minoritarios') != null ? val(it, 'patrimonio') + val(it, 'minoritarios') : val(it, 'patrimonio')); if (o != null) { E = o; mezcla = true; concl = false; } }
    if (E != null) E += mis('patrimonioTemporal') ?? 0;
    if (A == null || P == null || pasivoDerivado) out.chequeos.push(simple('balance-cuadra', false, 'no verificable', 'faltan pasivos originales: no se puede comprobar la identidad', 'limitacion'));
    else if (E == null) out.chequeos.push(simple('balance-cuadra', false, 'no verificable', 'falta el patrimonio', 'limitacion'));
    else {
      const dif = Math.abs(A - P - E) / Math.abs(A);
      if (dif <= 0.005) out.chequeos.push(simple('balance-cuadra', true, 'cuadra', `activos ${A} − pasivos ${P} − patrimonio ${E} = ${(dif * 100).toFixed(3)} % de los activos${mezcla ? ' (fuentes mezcladas)' : ''}`));
      else if (mezcla || !concl) out.chequeos.push(simple('balance-cuadra', false, `no concluyente (${(dif * 100).toFixed(2)} %)`, mezcla ? 'activos, pasivos y patrimonio de fuentes distintas: la diferencia no es concluyente' : 'sin minoritarios ni patrimonio total: la diferencia puede deberse a ellos', 'aviso'));
      else out.chequeos.push(simple('balance-cuadra', false, 'DESCUADRADO', `activos ${A} − pasivos ${P} − patrimonio total ${E} = ${(dif * 100).toFixed(3)} % de los activos (tolerancia 0,5 %)`));
    }
  }
  const cerosFalsos = Object.entries(m0).filter(([, m]) => ['ausente', 'no_significativo', 'no_aplica', 'inconsistente'].includes(m?.estado) && m.v !== null).map(([k]) => k);
  out.chequeos.push(simple('sin-valores-fantasma', cerosFalsos.length === 0, cerosFalsos.length ? 'DIFERENTE' : 'coincide', cerosFalsos.join(', ')));
  const yv = []; JSON.stringify(inf.datos, (k, v) => { if (v && v.fuente === 'yahoo' && v.estado === 'verificado') yv.push(k); return v; });
  out.chequeos.push(simple('yahoo-nunca-verificado', yv.length === 0, yv.length ? 'DIFERENTE' : 'coincide', 'ningún dato de Yahoo puede figurar como oficial verificado'));
  {
    const apt = inf.calidadDatos.aptitudDecisionesInversion, hayOficial = Boolean(inf.fuentes.sec);
    out.aptitud = apt ? { apta: apt.apta, motivos: apt.motivos } : null;
    const coherente = Boolean(apt) && (hayOficial || apt.apta === false) && (!apt.apta || (inf.calidadDatos.dimensiones?.fuente?.nivel === 'alta' && inf.calidadDatos.nivel !== 'bajo'));
    out.chequeos.push(simple('aptitud-inversion', coherente, !apt ? 'sin indicador' : hayOficial || !apt.apta ? (apt.apta ? 'apta (fuente oficial, calidad suficiente)' : 'no apta (correcto, con motivos)') : 'DIFERENTE: apta sin fuente oficial', 'el indicador de aptitud para decisiones de inversión es coherente con la fuente y la calidad; sin fuente oficial nunca es apta'));
  }
  if (!inf.fuentes.sec) out.chequeos.push(simple('fuente-oficial', false, 'sin contraste oficial', 'todas las cifras son de proveedor (Yahoo); aún no hay integración ESEF/CNMV', 'limitacion'));
  out.discrepanciasEntreFuentes = inf.calidadDatos.discrepancias;
  out.calidadDetalle = inf.calidadDatos.dimensiones;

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
  const por = (sev) => lista.flatMap((v) => [...v.chequeos.filter((c) => !c.ok && c.severidad === sev).map((c) => `${v.simbolo}: ${c.id} (${c.estado})${c.nota ? ' — ' + c.nota : ''}`), ...(sev === 'bloqueante' ? v.referencias.filter((c) => !c.ok).map((c) => `${v.simbolo}: referencia ${c.concepto} (esperado ${c.esperado}, informe ${c.obtenido})`) : [])]);
  const bloqueantes = por('bloqueante'), avisos = por('aviso'), limitaciones = por('limitacion');
  return { empresas: lista.length, chequeos: lista.reduce((n, v) => n + v.chequeos.length, 0), bloqueantes, avisos, limitaciones, fallos: bloqueantes };
}

export function aMarkdown(lista, { titulo = 'Validación con datos reales' } = {}) {
  const f = (x) => (typeof x === 'number' ? new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 }).format(x) : x ?? 'n/d');
  const R = resumenValidacion(lista);
  const L = [`# ${titulo}`, '', `Bloqueantes: **${R.bloqueantes.length}** · Avisos: ${R.avisos.length} · Limitaciones conocidas: ${R.limitaciones.length}`, '',
    '| Empresa | Perfil | Calidad global | Cobertura | Fuente | Consistencia | Actualidad | Aptitud inversión |', '|---|---|---|---|---|---|---|---|',
    ...lista.map((v) => `| ${v.simbolo} | ${v.perfil} | **${v.calidad?.global}** | ${v.calidad?.cobertura} | ${v.calidad?.fuente} | ${v.calidad?.consistencia} | ${v.calidad?.actualidad} | ${v.aptitud ? (v.aptitud.apta ? 'apta' : '**NO apta**') : 'n/d'} |`), ''];
  for (const v of lista) {
    L.push(`## ${v.simbolo} (${v.mercado}, perfil ${v.perfil}) — ejercicio ${v.ejercicio ?? 'n/d'} — fuentes: ${v.fuentes.join(', ') || 'ninguna'}`, '');
    L.push('| Concepto | Valor | Estado | Fuente | Etiqueta | Presentado | Obtenido |', '|---|---:|---|---|---|---|---|');
    for (const t of v.tabla) L.push(`| ${t.concepto} | ${f(t.v)} | ${t.estado} | ${t.fuente} | ${t.tag} | ${t.presentado ?? ''} | ${t.obtenido} |`);
    L.push('', `Ausentes: ${v.ausentes.join(', ') || 'ninguno'}`, '', '| Chequeo | Resultado | Severidad | Recálculo manual | Informe | Nota |', '|---|---|---|---:|---:|---|');
    for (const c of v.chequeos) L.push(`| ${c.id} | ${c.ok ? '✅' : '❌'} ${c.estado} | ${c.severidad ?? ''} | ${f(c.esperado)} | ${f(c.obtenido)} | ${c.nota ?? ''} |`);
    for (const [k, t] of Object.entries(v.trazas ?? {})) if (t) L.push('', `Traza de ${k}: ` + t.map((e) => `${e.concepto}=${f(e.v)} [${e.fuente ?? 'calculado'}${e.tag ? ' ' + e.tag : ''}, ${e.periodo}${e.definicion ? ', ' + e.definicion : ''}]`).join(' ; '));
    for (const r of v.referenciasExternas ?? []) L.push('', `Referencia externa ${r.concepto}: calculado ${f(r.calculado)} (${r.fuenteCalculo}) frente a ${r.fuenteReferencia} ${f(r.referencia)} (${r.difPct} %)${r.explicacion ? ' — ' + r.explicacion : ''}`);
    if (v.referencias.length) { L.push('', '| Referencia manual | Esperado | Informe | Resultado |', '|---|---:|---:|---|'); for (const r of v.referencias) L.push(`| ${r.concepto} (${r.fin}) | ${f(r.esperado)} | ${f(r.obtenido)} | ${r.ok ? '✅' : '❌'} (±${r.tolPct} %) |`); }
    if (v.discrepanciasEntreFuentes?.length) L.push('', `Discrepancias SEC/Yahoo >2 %: ${JSON.stringify(v.discrepanciasEntreFuentes).slice(0, 600)}`);
    L.push('');
  }
  return L.join('\n');
}
