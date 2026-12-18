// Hechos citables: lo único que un narrador puede mencionar con cifras. Cada hecho tiene un id; el narrador escribe {{id}} y el CÓDIGO
// sustituye el marcador por la cifra formateada. Así una IA no puede inventar ni alterar un número: solo puede referirse a los que existen.
import { tieneValor } from '../modelo.js';
import { pct, pp, veces, dias, numero, importe, fechaCorta } from '../formato.js';

const METRICAS = [
  ['crecimientoIngresos', 'Crecimiento de ingresos del último ejercicio', pct], ['margenBruto', 'Margen bruto', pct], ['margenOperativo', 'Margen operativo', pct],
  ['margenNeto', 'Margen neto', pct], ['roe', 'ROE', pct], ['roa', 'ROA', pct], ['roic', 'ROIC', pct], ['ndEbitda', 'Deuda neta / EBITDA', veces],
  ['ratioCorriente', 'Ratio corriente', numero], ['conversionFcf', 'Flujo libre / beneficio neto', (v) => veces(v, 2)], ['conversionCaja', 'Flujo operativo / beneficio neto', (v) => veces(v, 2)],
  ['coberturaIntereses', 'Cobertura de intereses', veces], ['variacionAcciones', 'Variación del número de acciones', pct], ['dso', 'Días de cobro (DSO)', dias], ['dio', 'Días de inventario (DIO)', dias],
];

export function extraerHechos(informe) {
  const H = [];
  const m0 = informe.calculos.anual[0]?.metricas ?? {};
  const mon = informe.empresa.moneda;
  const poner = (id, etiqueta, texto) => H.push({ id, etiqueta, texto });
  for (const [k, etq, f] of METRICAS) if (tieneValor(m0[k])) poner(k, etq, f(m0[k].v));
  if (tieneValor(m0.deudaNeta)) poner('deudaNeta', 'Deuda neta (negativa = caja neta)', importe(m0.deudaNeta.v, mon));
  const it0 = informe.datos.anual[0]?.items ?? {}, d0 = informe.calculos.anual[0]?.derivados ?? {};
  if (tieneValor(it0.ingresos)) poner('ingresos', 'Ingresos del último ejercicio', importe(it0.ingresos.v, mon));
  if (tieneValor(it0.beneficioNeto)) poner('beneficioNeto', 'Beneficio neto del último ejercicio', importe(it0.beneficioNeto.v, mon));
  const fcf = tieneValor(d0.flujoLibre) ? d0.flujoLibre : it0.flujoLibre;
  if (tieneValor(fcf)) poner('flujoLibre', 'Flujo de caja libre del último ejercicio', importe(fcf.v, mon));
  const t = informe.calculos.tendencias ?? {};
  if (t.margenOperativo?.disponible) poner('cambioMargenOperativo', 'Cambio del margen operativo frente al ejercicio anterior', pp(t.margenOperativo.delta));
  if (t.roe?.disponible) poner('cambioRoe', 'Cambio del ROE frente al ejercicio anterior', pp(t.roe.delta));
  const tt = informe.calculos.ttm;
  if (tt?.disponible) {
    if (tieneValor(tt.metricas.margenOperativo)) poner('ttmMargenOperativo', 'Margen operativo de los últimos 4 trimestres', pct(tt.metricas.margenOperativo.v));
    if (tieneValor(tt.metricas.ndEbitda)) poner('ttmNdEbitda', 'Deuda neta / EBITDA de los últimos 4 trimestres', veces(tt.metricas.ndEbitda.v));
  }
  poner('cobertura', 'Cobertura de datos clave', pct(informe.calidadDatos.cobertura, 0));
  poner('numAnomalias', 'Número de señales a revisar', numero(informe.evaluacion.anomalias.length, 0));
  poner('ejercicio', 'Último ejercicio cerrado', informe.ejercicio.etiqueta ?? 'n/d');
  poner('fechaCierre', 'Fecha de cierre del último ejercicio', fechaCorta(informe.ejercicio.ultimoAnual));
  return H;
}

// Años que pueden aparecer escritos tal cual (fechas de los periodos del informe)
export function aniosPermitidos(informe) {
  const s = new Set();
  for (const p of [...informe.datos.anual, ...informe.datos.trimestral]) s.add(p.fin.slice(0, 4));
  if (informe.ejercicio.etiqueta) s.add(informe.ejercicio.etiqueta.slice(2));
  return s;
}
