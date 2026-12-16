// Detección de anomalías y señales de calidad contable. 100 % reglas con umbrales explícitos y por perfil sectorial.
// Son «señales a revisar», NO veredictos: cada una lleva su umbral, su evidencia (métrica, periodo, valor) y la confianza de los datos usados.
// Los títulos NO contienen cifras (para que un narrador pueda citarlos sin riesgo); el detalle sí, y lo formatea el código.
import { tieneValor, confianzaDe, minConfianza, diasEntre, aFecha } from './modelo.js';
import { pct, pp, veces, numero, importe, dias as fdias } from './formato.js';
import { completar, verificarBalance } from './calculos.js';

const ORDEN = { alta: 0, media: 1, baja: 2 };
export const NO_EVALUABLE = Object.freeze([
  { id: 'auditoria', texto: 'Opiniones y salvedades de auditoría: no existe una fuente gratuita estructurada y fiable; no se evalúan.' },
  { id: 'cambios-contables', texto: 'Cambios de criterio contable: no se detectan de forma automática; solo se señalan las reexpresiones de cifras ya publicadas (SEC).' },
  { id: 'dilucion-potencial', texto: 'Dilución potencial (opciones, convertibles, planes de acciones): solo se mide la variación del número de acciones.' },
  { id: 'operaciones-extraordinarias', texto: 'Operaciones extraordinarias: solo deterioros y partidas inusuales cuando la fuente las informa.' },
]);

const val = (d) => (tieneValor(d) ? d.v : null);
const mkAlerta = (id, titulo, severidad, categoria, detalle, evidencia, umbral, datos) => ({
  id, titulo, severidad, categoria, detalle, umbral, evidencia: evidencia.filter((e) => e.valor != null),
  estado: 'calculado', confianza: minConfianza(datos.filter(Boolean).map(confianzaDe)),
});
const ev = (ref, periodo, valor) => ({ ref, periodo, valor });

export function detectarAnomalias(ds, calc, { ahora = Date.now() } = {}) {
  const A = [];
  const perfil = ds.perfil ?? 'industrial';
  const industrial = perfil === 'industrial', operativo = perfil !== 'financiero';
  const a0 = ds.anual[0], a1 = ds.anual[1], a2 = ds.anual[2];
  const c0 = calc.anual[0]?.metricas, c1 = calc.anual[1]?.metricas;
  const it = (p) => p?.items ?? {};
  const fin0 = a0?.fin;

  if (a0) {
    // --- estructura financiera ---
    if (val(it(a0).patrimonio) != null && val(it(a0).patrimonio) < 0) {
      A.push(mkAlerta('patrimonio-negativo', 'Patrimonio neto negativo', 'alta', 'solvencia', `El patrimonio neto es negativo (${importe(val(it(a0).patrimonio), ds.moneda)}).`, [ev('patrimonio', fin0, val(it(a0).patrimonio))], 'patrimonio < 0', [it(a0).patrimonio]));
    }
    if (perfil !== 'financiero' && val(c0?.ndEbitda) != null) {
      const [m, al] = industrial ? [4, 6] : [6, 8];
      const x = val(c0.ndEbitda);
      if (x >= m) A.push(mkAlerta('apalancamiento-alto', 'Endeudamiento elevado frente al EBITDA', x >= al ? 'alta' : 'media', 'solvencia', `Deuda neta/EBITDA de ${veces(x)} (umbral ${veces(m, 0)} para el perfil ${perfil}).`, [ev('ndEbitda', fin0, x)], `≥ ${m}x`, [c0.ndEbitda]));
    }
    if (operativo && val(c0?.coberturaIntereses) != null && val(c0.coberturaIntereses) < 3) {
      const x = val(c0.coberturaIntereses);
      A.push(mkAlerta('cobertura-intereses-baja', 'Cobertura de intereses ajustada', x < 1.5 ? 'alta' : 'media', 'solvencia', `El resultado operativo cubre ${veces(x)} los gastos financieros.`, [ev('coberturaIntereses', fin0, x)], '< 3x', [c0.coberturaIntereses]));
    }
    if (industrial && val(c0?.ratioCorriente) != null && val(c0.ratioCorriente) < 0.8) {
      A.push(mkAlerta('liquidez-ajustada', 'Liquidez corriente ajustada', 'media', 'solvencia', `Ratio corriente de ${numero(val(c0.ratioCorriente))}: los activos corrientes no cubren los pasivos corrientes.`, [ev('ratioCorriente', fin0, val(c0.ratioCorriente))], '< 0,8', [c0.ratioCorriente]));
    }
    // --- beneficios frente a caja ---
    if (operativo && c0) {
      const ni = val(it(a0).beneficioNeto), ocf = val(it(a0).flujoOperativo);
      if (ni != null && ni > 0 && ocf != null && ocf < 0) A.push(mkAlerta('caja-operativa-negativa', 'Beneficio contable con caja operativa negativa', 'alta', 'caja', `Beneficio neto positivo (${importe(ni, ds.moneda)}) y flujo operativo negativo (${importe(ocf, ds.moneda)}).`, [ev('beneficioNeto', fin0, ni), ev('flujoOperativo', fin0, ocf)], 'ocf < 0 con beneficio > 0', [it(a0).beneficioNeto, it(a0).flujoOperativo]));
      else if (c1 && val(c0.conversionCaja) != null && val(c1.conversionCaja) != null && val(c0.conversionCaja) < 0.7 && val(c1.conversionCaja) < 0.7) {
        A.push(mkAlerta('conversion-caja-baja', 'Baja conversión de beneficio en caja operativa', 'media', 'caja', `El flujo operativo fue ${veces(val(c0.conversionCaja), 2)} el beneficio neto, y ${veces(val(c1.conversionCaja), 2)} el ejercicio anterior.`, [ev('conversionCaja', fin0, val(c0.conversionCaja)), ev('conversionCaja', a1.fin, val(c1.conversionCaja))], '< 0,7x dos ejercicios seguidos', [c0.conversionCaja, c1.conversionCaja]));
      }
      const dv = val(c0.devengos);
      if (dv != null && dv > 0.1) A.push(mkAlerta('devengos-altos', 'Devengos elevados sobre los activos', dv > 0.15 ? 'alta' : 'media', 'caja', `(Beneficio neto − flujo operativo) / activos = ${pct(dv)}: parte del beneficio no se ha convertido en caja.`, [ev('devengos', fin0, dv)], '> 10 %', [c0.devengos]));
      if (industrial && c1) {
        const f0 = val(completar(it(a0), perfil, a0.fin).flujoLibre), f1 = val(completar(it(a1), perfil, a1.fin).flujoLibre);
        if (f0 != null && f1 != null && f0 < 0 && f1 < 0 && val(it(a0).beneficioNeto) > 0) A.push(mkAlerta('fcf-negativo-recurrente', 'Flujo de caja libre negativo con beneficios positivos', 'media', 'caja', `Flujo libre negativo dos ejercicios seguidos (${importe(f0, ds.moneda)} y ${importe(f1, ds.moneda)}) con beneficio neto positivo.`, [ev('flujoLibre', fin0, f0), ev('flujoLibre', a1.fin, f1)], 'fcf < 0 dos ejercicios', [it(a0).flujoOperativo, it(a0).capex]));
      }
    }
    if (a1 && val(it(a0).beneficioNeto) != null && val(it(a0).beneficioNeto) < 0 && val(it(a1).beneficioNeto) != null && val(it(a1).beneficioNeto) < 0) {
      A.push(mkAlerta('perdidas-recurrentes', 'Pérdidas en ejercicios consecutivos', 'media', 'rentabilidad', `Beneficio neto negativo en ${fin0} y en ${a1.fin}.`, [ev('beneficioNeto', fin0, val(it(a0).beneficioNeto)), ev('beneficioNeto', a1.fin, val(it(a1).beneficioNeto))], 'ni < 0 dos ejercicios', [it(a0).beneficioNeto, it(a1).beneficioNeto]));
    }
    // --- crecimiento anómalo de cuentas a cobrar e inventarios ---
    if (industrial && a1) {
      const crec = (k) => (val(it(a0)[k]) != null && val(it(a1)[k]) > 0 ? val(it(a0)[k]) / val(it(a1)[k]) - 1 : null);
      const gCl = crec('clientes'), gIng = val(c0?.crecimientoIngresos);
      if (gCl != null && gIng != null && gCl > 0.1 && gCl - gIng > 0.15) {
        A.push(mkAlerta('clientes-vs-ingresos', 'Cuentas a cobrar crecen muy por encima de los ingresos', 'media', 'contable', `Cuentas a cobrar ${pp(gCl)} frente a ingresos ${pp(gIng)}; DSO de ${fdias(val(c0.dso))}${val(c1?.dso) != null ? ` (antes ${fdias(val(c1.dso))})` : ''}.`, [ev('crecimientoClientes', fin0, gCl), ev('crecimientoIngresos', fin0, gIng)], 'clientes − ingresos > 15 pp y clientes > 10 %', [it(a0).clientes, it(a1).clientes, c0.crecimientoIngresos]));
      }
      const gInv = crec('inventarios'), gCoste = val(it(a0).costeVentas) != null && val(it(a1).costeVentas) > 0 ? Math.abs(val(it(a0).costeVentas)) / Math.abs(val(it(a1).costeVentas)) - 1 : null;
      if (gInv != null && gCoste != null && gInv > 0.1 && gInv - gCoste > 0.15) {
        A.push(mkAlerta('inventarios-acumulados', 'Acumulación de inventarios por encima de la actividad', 'media', 'contable', `Inventarios ${pp(gInv)} frente a coste de ventas ${pp(gCoste)}; DIO de ${fdias(val(c0.dio))}.`, [ev('crecimientoInventarios', fin0, gInv), ev('crecimientoCosteVentas', fin0, gCoste)], 'inventarios − coste > 15 pp y inventarios > 10 %', [it(a0).inventarios, it(a1).inventarios, it(a0).costeVentas]));
      }
    }
    // --- dilución, deterioros, extraordinarios ---
    const dil = val(c0?.variacionAcciones);
    if (dil != null && dil > 0.03) A.push(mkAlerta('dilucion', 'Dilución de accionistas por aumento del número de acciones', dil > 0.08 ? 'alta' : 'media', 'contable', `El número de acciones creció un ${pct(dil)} en el último ejercicio.`, [ev('variacionAcciones', fin0, dil)], '> 3 %', [c0.variacionAcciones]));
    const det = val(it(a0).deterioros), ebit = val(it(a0).resultadoOperativo), act = val(it(a0).activos);
    if (det != null && Math.abs(det) > 0 && ((ebit != null && ebit !== 0 && Math.abs(det) > 0.25 * Math.abs(ebit)) || (act > 0 && Math.abs(det) / act > 0.01))) {
      A.push(mkAlerta('deterioros-relevantes', 'Deterioros de activos relevantes', 'media', 'contable', `Deterioros de ${importe(Math.abs(det), ds.moneda)}${ebit ? ` (${pct(Math.abs(det) / Math.abs(ebit))} del resultado operativo)` : ''}.`, [ev('deterioros', fin0, det)], '> 25 % del EBIT o > 1 % de los activos', [it(a0).deterioros, it(a0).resultadoOperativo]));
    }
    const ext = val(it(a0).partidasExtraordinarias), pre = val(it(a0).antesImpuestos);
    if (ext != null && pre != null && pre !== 0 && Math.abs(ext) > 0.2 * Math.abs(pre)) {
      A.push(mkAlerta('partidas-extraordinarias', 'Partidas inusuales con peso en el resultado', 'media', 'contable', `Partidas inusuales por ${importe(ext, ds.moneda)} (${pct(Math.abs(ext) / Math.abs(pre))} del resultado antes de impuestos).`, [ev('partidasExtraordinarias', fin0, ext)], '> 20 % del resultado antes de impuestos', [it(a0).partidasExtraordinarias, it(a0).antesImpuestos]));
    }
    // --- márgenes ---
    if (operativo && c1 && a2) {
      const m0 = val(c0.margenOperativo), m1 = val(c1.margenOperativo), m2 = val(calc.anual[2]?.metricas?.margenOperativo);
      if (m0 != null && m1 != null && m0 - m1 <= -0.03) {
        const dos = m2 != null && m0 - m2 <= -0.05;
        A.push(mkAlerta('margen-operativo-deterioro', 'Deterioro del margen operativo', dos ? 'media' : 'baja', 'rentabilidad', `Margen operativo ${pct(m0)} (${pp(m0 - m1)} en un año${dos ? `, ${pp(m0 - m2)} en dos` : ''}).`, [ev('margenOperativo', fin0, m0), ev('margenOperativo', a1.fin, m1)], '≤ −3 pp interanual', [c0.margenOperativo, c1.margenOperativo]));
      }
    }
  }
  // --- reexpresiones de la SEC ---
  const rec = (ds.reexpresiones ?? []).filter((r) => fin0 && diasEntre(r.fin, fin0) <= 3 * 365 + 30);
  if (rec.length) {
    const grave = rec.some((r) => ['ingresos', 'beneficioNeto'].includes(r.concepto) && Math.abs(r.difPct) > 5);
    const top = rec.slice(0, 3).map((r) => `${r.concepto} ${r.fin} (${r.difPct > 0 ? '+' : ''}${numero(r.difPct, 1)} %)`).join('; ');
    A.push(mkAlerta('reexpresion-cifras', 'Cifras ya publicadas aparecen después con otro valor', grave ? 'media' : 'baja', 'contable', `Reexpresión o reclasificación detectada en ${rec.length} cifra(s): ${top}. Puede ser una reclasificación sin efecto económico; conviene revisarlo en la nota del informe.`, rec.slice(0, 3).map((r) => ev(`${r.concepto}.reexpresion`, r.fin, r.difPct)), `> 1 % de diferencia entre la primera y la última versión`, [{ estado: 'verificado' }]));
  }
  // --- coherencia y frescura de los datos ---
  if (a0) {
    const i0 = it(a0);
    const bruto = val(i0.beneficioBruto), ing = val(i0.ingresos);
    if ((ing != null && ing < 0) || (bruto != null && ing != null && bruto > ing * 1.0001 && ing > 0)) A.push(mkAlerta('signos-incoherentes', 'Cifras con signo o relación incoherente', 'media', 'datos', 'Ingresos negativos o beneficio bruto superior a los ingresos: revisar la fuente.', [ev('ingresos', fin0, ing), ev('beneficioBruto', fin0, bruto)], 'coherencia básica', [i0.ingresos, i0.beneficioBruto]));
    const ci0 = completar(i0, perfil, fin0);
    const bal = verificarBalance(ci0);
    if (bal.estado === 'no_cuadra') A.push(mkAlerta('balance-descuadrado', 'El balance no cuadra', 'media', 'datos', `Activos − pasivos − patrimonio total (${bal.via}) = ${pct(bal.difPct, 2)} de los activos (tolerancia ${pct(bal.tolerancia, 1)} solo por redondeo). Revisar extracción o mapeo.`, [ev('descuadreBalance', fin0, bal.difPct)], `> ${pct(bal.tolerancia, 1)} de los activos`, [i0.activos, i0.pasivos, i0.patrimonioTotal ?? i0.patrimonio]));
    if (bal.estado === 'no_concluyente') A.push(mkAlerta('balance-no-concluyente', 'El balance no cuadra y faltan los minoritarios', 'baja', 'datos', `Activos − pasivos − patrimonio atribuible = ${pct(bal.difPct, 2)} de los activos; la fuente no informa los intereses minoritarios, que podrían explicarlo.`, [ev('descuadreBalance', fin0, bal.difPct)], `> ${pct(bal.tolerancia, 1)} de los activos`, [i0.activos, i0.pasivos, i0.patrimonio]));
    if (ci0.deudaFinanciera?.estado === 'inconsistente') A.push(mkAlerta('deuda-inconsistente', 'La deuda total no concilia con sus componentes', 'media', 'datos', `${ci0.deudaFinanciera.motivo}. No se usa para la deuda neta ni otros ratios.`, [], 'total de deuda ≠ componentes (± 0,5 %)', [i0.deudaTotal]));
  }
  const hoy = aFecha(ahora);
  if (a0 && diasEntre(a0.fin, hoy) > 18 * 30) A.push(mkAlerta('datos-desactualizados', 'Último ejercicio anual muy antiguo', 'baja', 'datos', `El último ejercicio anual disponible cierra el ${a0.fin}.`, [ev('antiguedadDias', a0.fin, diasEntre(a0.fin, hoy))], '> 18 meses', []));
  if (ds.discrepancias?.length) A.push(mkAlerta('fuentes-discrepan', 'Las fuentes discrepan en cifras clave', 'media', 'datos', `${ds.discrepancias.length} cifra(s) difieren más de un 2 % entre SEC y Yahoo; se usa la SEC. Mayor diferencia: ${ds.discrepancias[0].concepto} ${ds.discrepancias[0].fin} (${numero(ds.discrepancias[0].difPct, 1)} %).`, ds.discrepancias.slice(0, 3).map((d) => ev(`${d.concepto}.discrepancia`, d.fin, d.difPct)), '> 2 %', [{ estado: 'proveedor' }]));
  if (ds.anual.length < 3) A.push(mkAlerta('historico-corto', 'Historial anual insuficiente para tendencias', 'baja', 'datos', `Solo hay ${ds.anual.length} ejercicio(s) anual(es) con datos.`, [ev('ejerciciosAnuales', null, ds.anual.length)], '< 3 ejercicios', []));

  return { alertas: A.sort((x, y) => ORDEN[x.severidad] - ORDEN[y.severidad] || (x.id < y.id ? -1 : 1)), noEvaluable: NO_EVALUABLE };
}

// FCF de un periodo si no viene dado (flujo operativo − |capex|), solo para la regla de caja
function completarFcf(items) {
  return tieneValor(items.flujoOperativo) && tieneValor(items.capex) ? { v: items.flujoOperativo.v - Math.abs(items.capex.v), estado: 'calculado', confianza: 'media' } : null;
}
