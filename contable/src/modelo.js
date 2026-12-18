// Modelo de datos del agente contable: estados de dato, conceptos canónicos y trazabilidad.
//
// Cada cifra del sistema es un «dato»: { v, estado, fuente?, tag?, presentado?, obtenido?, formula?, confianza?, periodo?, motivo? }
//   estado:
//     verificado        cifra original de una fuente oficial (SEC / ESEF) tal como la presentó la empresa
//     proveedor         cifra original de un proveedor no oficial (Yahoo Finance), sin contrastar con fuente oficial
//     calculado         resultado de una fórmula determinista del código; lleva `formula` y `confianza` (la del peor de sus datos de entrada)
//     estimado          calculado con un supuesto explícito (`supuesto`); confianza siempre baja
//     ausente           no hay dato (v = null; nunca se sustituye por 0 ni por una estimación silenciosa)
//     no_significativo  el cálculo existe pero no tiene sentido (p. ej. ratio sobre EBITDA negativo)
//     no_aplica         la métrica no es comparable en el perfil sectorial de la empresa (p. ej. EBITDA en un banco)
//     inconsistente     hay datos pero no concilian entre sí (p. ej. deuda total que no cuadra con sus componentes): v = null y NO alimenta otros cálculos
// Las interpretaciones de una IA NUNCA son datos: viven en otro bloque del informe (`interpretacion`) y no tienen cifras propias.

export const ESTADOS = Object.freeze({
  VERIFICADO: 'verificado', PROVEEDOR: 'proveedor', CALCULADO: 'calculado', ESTIMADO: 'estimado',
  AUSENTE: 'ausente', NO_SIGNIFICATIVO: 'no_significativo', NO_APLICA: 'no_aplica', INCONSISTENTE: 'inconsistente',
});

// Conceptos canónicos (los mismos para todas las fuentes). tipo: flujo (periodo), saldo (a fecha de cierre), accion (por acción), acciones (nº).
export const CONCEPTOS = Object.freeze({
  ingresos: { nombre: 'Ingresos', tipo: 'flujo' },
  costeVentas: { nombre: 'Coste de ventas', tipo: 'flujo' },
  beneficioBruto: { nombre: 'Beneficio bruto', tipo: 'flujo' },
  resultadoOperativo: { nombre: 'Resultado operativo (EBIT)', tipo: 'flujo' },
  amortizaciones: { nombre: 'Amortizaciones y depreciaciones', tipo: 'flujo' },
  ebitda: { nombre: 'EBITDA', tipo: 'flujo' },
  antesImpuestos: { nombre: 'Resultado antes de impuestos', tipo: 'flujo' },
  impuestos: { nombre: 'Impuesto sobre beneficios', tipo: 'flujo' },
  gastosFinancieros: { nombre: 'Gastos financieros', tipo: 'flujo' },
  beneficioNeto: { nombre: 'Beneficio neto', tipo: 'flujo' },
  flujoOperativo: { nombre: 'Flujo de caja operativo', tipo: 'flujo' },
  capex: { nombre: 'CAPEX (compras de inmovilizado material)', tipo: 'flujo' },
  capexIntangibles: { nombre: 'Compras de activos intangibles', tipo: 'flujo' },
  flujoLibre: { nombre: 'Flujo de caja libre', tipo: 'flujo' },
  deterioros: { nombre: 'Deterioros de activos', tipo: 'flujo' },
  partidasExtraordinarias: { nombre: 'Partidas extraordinarias', tipo: 'flujo' },
  bpa: { nombre: 'BPA diluido', tipo: 'accion' },
  accionesMedias: { nombre: 'Acciones medias diluidas', tipo: 'acciones' },
  accionesCirculacion: { nombre: 'Acciones en circulación', tipo: 'acciones' },
  activos: { nombre: 'Activos totales', tipo: 'saldo' },
  activosCorrientes: { nombre: 'Activos corrientes', tipo: 'saldo' },
  pasivos: { nombre: 'Pasivos totales', tipo: 'saldo' },
  pasivosCorrientes: { nombre: 'Pasivos corrientes', tipo: 'saldo' },
  patrimonio: { nombre: 'Patrimonio neto atribuible a la matriz', tipo: 'saldo' },
  patrimonioTotal: { nombre: 'Patrimonio neto total (incluye minoritarios)', tipo: 'saldo' },
  minoritarios: { nombre: 'Intereses minoritarios', tipo: 'saldo' },
  patrimonioTemporal: { nombre: 'Patrimonio temporal / participaciones rescatables (entre el pasivo y el patrimonio)', tipo: 'saldo' },
  efectivo: { nombre: 'Efectivo y equivalentes', tipo: 'saldo' },
  inversionesCortoPlazo: { nombre: 'Inversiones financieras a corto plazo', tipo: 'saldo' },
  efectivoEInversiones: { nombre: 'Efectivo e inversiones a corto plazo', tipo: 'saldo' },
  deudaTotal: { nombre: 'Deuda total tal como la informa la fuente (puede incluir arrendamientos)', tipo: 'saldo' },
  deudaFinanciera: { nombre: 'Deuda financiera sin arrendamientos (conciliada)', tipo: 'saldo' },
  deudaConArrendamientos: { nombre: 'Deuda financiera con arrendamientos (conciliada)', tipo: 'saldo' },
  arrendamientos: { nombre: 'Pasivos por arrendamientos', tipo: 'saldo' },
  deudaCortoPlazoOtra: { nombre: 'Papel comercial y préstamos a corto plazo', tipo: 'saldo' },
  deudaCorriente: { nombre: 'Deuda a corto plazo', tipo: 'saldo' },
  deudaLargoPlazo: { nombre: 'Deuda a largo plazo', tipo: 'saldo' },
  inventarios: { nombre: 'Inventarios', tipo: 'saldo' },
  clientes: { nombre: 'Cuentas a cobrar', tipo: 'saldo' },
  fondoComercio: { nombre: 'Fondo de comercio', tipo: 'saldo' },
  // banca (solo se piden y calculan en el perfil financiero)
  gastosNoFinancieros: { nombre: 'Gastos de explotación bancarios (no por intereses)', tipo: 'flujo' },
  valorContableTangible: { nombre: 'Valor contable tangible', tipo: 'saldo' },
});
// Conceptos que solo existen para el perfil financiero (no se piden a Yahoo para el resto, para no alargar la petición)
export const CONCEPTOS_BANCA = Object.freeze(['gastosNoFinancieros', 'valorContableTangible']);
export const ID_CONCEPTOS = Object.freeze(Object.keys(CONCEPTOS));

const RANGO = { alta: 3, media: 2, baja: 1 };
const DE_RANGO = { 3: 'alta', 2: 'media', 1: 'baja' };

// Confianza de un dato: oficial → alta; proveedor → media; estimado → baja; calculado → la que heredó de sus entradas.
export function confianzaDe(d) {
  if (!d) return 'baja';
  switch (d.estado) {
    case ESTADOS.VERIFICADO: return 'alta';
    case ESTADOS.PROVEEDOR: return 'media';
    case ESTADOS.ESTIMADO: return 'baja';
    case ESTADOS.CALCULADO: return d.confianza ?? 'media';
    default: return 'baja';
  }
}
export const minConfianza = (lista) => DE_RANGO[Math.min(3, ...lista.map((c) => RANGO[c] ?? 1))] ?? 'baja';

export const ausente = (motivo, formula = null, periodo = null) => ({ v: null, estado: ESTADOS.AUSENTE, motivo, ...(formula ? { formula } : {}), ...(periodo ? { periodo } : {}) });
export const tieneValor = (d) => Boolean(d) && typeof d.v === 'number' && Number.isFinite(d.v);

// Redondeo estable para que el mismo cálculo dé siempre el mismo JSON
export const redondear = (v) => (Number.isFinite(v) ? Number(Math.abs(v) >= 1e6 ? v.toFixed(0) : v.toFixed(6)) : v);

// ---- fechas (siempre 'AAAA-MM-DD', al mediodía UTC para evitar saltos de horario) ----
const DAY = 86400e3;
export const ms = (f) => Date.parse(f + 'T12:00:00Z');
export const diasEntre = (a, b) => Math.round((ms(b) - ms(a)) / DAY); // b - a
export const aFecha = (t) => new Date(t).toISOString().slice(0, 10);
export const sumarDias = (f, n) => aFecha(ms(f) + n * DAY);
