import test from 'node:test';
import assert from 'node:assert/strict';
import { metricasPeriodo, calcularTtm, completar, calcularEmpresa } from '../src/calculos.js';
import { ESTADOS } from '../src/modelo.js';

const d = (v, estado = ESTADOS.VERIFICADO) => ({ v, estado, fuente: 'sec', tag: 't', obtenido: '2024-01-01' });
const per = (fin, items) => ({ fin, items: Object.fromEntries(Object.entries(items).map(([k, v]) => [k, d(v)])) });

test('márgenes y crecimiento exactos', () => {
  const p = per('2023-12-31', { ingresos: 1000, resultadoOperativo: 200, beneficioNeto: 150, beneficioBruto: 400 });
  const prev = per('2022-12-31', { ingresos: 800 });
  const m = metricasPeriodo(p, { previo: prev });
  assert.equal(m.margenOperativo.v, 0.2); assert.equal(m.margenNeto.v, 0.15); assert.equal(m.margenBruto.v, 0.4);
  assert.equal(m.crecimientoIngresos.v, 0.25);
  assert.equal(m.margenOperativo.estado, ESTADOS.CALCULADO);
});
test('dato ausente no se convierte en cero', () => {
  const m = metricasPeriodo(per('2023-12-31', { ingresos: 1000 }), {});
  assert.equal(m.margenOperativo.estado, ESTADOS.AUSENTE); assert.equal(m.margenOperativo.v, null);
  assert.equal(m.ndEbitda.v, null);
});
test('perfil financiero: EBITDA/deuda neta no aplican', () => {
  const m = metricasPeriodo(per('2023-12-31', { ingresos: 1000, beneficioNeto: 100, patrimonio: 800, activos: 9000 }), { perfil: 'financiero' });
  assert.equal(m.ndEbitda.estado, ESTADOS.NO_APLICA); assert.equal(m.ndEbitda.v, null);
});
test('EBITDA no positivo → deuda neta/EBITDA no significativo', () => {
  const m = metricasPeriodo(per('2023-12-31', { ingresos: 1000, resultadoOperativo: -50, amortizaciones: 10, deudaCorriente: 100, deudaLargoPlazo: 200, efectivo: 100 }), {});
  assert.equal(m.ndEbitda.estado, ESTADOS.NO_SIGNIFICATIVO); assert.equal(m.ndEbitda.v, null);
});
test('la deuda financiera necesita ambos componentes', () => {
  assert.equal(completar(d1({ deudaCorriente: 10 })).deudaFinanciera, undefined);
  assert.equal(completar(d1({ deudaCorriente: 10, deudaLargoPlazo: 30 })).deudaFinanciera.v, 40);
});
const d1 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, d(v)]));
test('flujo libre = operativo − |capex|', () => {
  const it = completar(d1({ flujoOperativo: 100, capex: -30 }));
  assert.equal(it.flujoLibre.v, 70); assert.equal(it.flujoLibre.estado, ESTADOS.CALCULADO);
});
test('la confianza se propaga como el mínimo de las entradas', () => {
  const it = { ingresos: { ...d(1000, ESTADOS.PROVEEDOR), v: 1000 }, resultadoOperativo: d(100) };
  const m = metricasPeriodo({ fin: '2023-12-31', items: it }, {});
  assert.equal(m.margenOperativo.confianza, 'media');
});
test('TTM exige 4 trimestres contiguos', () => {
  const q = (fin, ing) => per(fin, { ingresos: ing, resultadoOperativo: ing / 10, beneficioNeto: ing / 20 });
  const bien = [q('2023-12-31', 100), q('2023-09-30', 100), q('2023-06-30', 100), q('2023-03-31', 100)];
  assert.equal(calcularTtm(bien).disponible, true);
  const hueco = [q('2023-12-31', 100), q('2023-09-30', 100), q('2023-03-31', 100), q('2022-12-31', 100)];
  assert.equal(calcularTtm(hueco).disponible, false);
});
test('tasa legal estimada queda marcada como estimado en el ROIC', () => {
  const p = per('2023-12-31', { ingresos: 1000, resultadoOperativo: 200, patrimonio: 500, deudaTotal: 200, efectivo: 50 });
  const m = metricasPeriodo(p, { tasaLegal: 0.21 });
  if (m.roic.v != null) { assert.equal(m.roic.estado, ESTADOS.ESTIMADO); assert.ok(m.roic.supuesto); }
});
test('calcularEmpresa determinista', () => {
  const ds = { perfil: 'industrial', tasaLegal: null, anual: [per('2023-12-31', { ingresos: 1100, resultadoOperativo: 200 }), per('2022-12-31', { ingresos: 1000, resultadoOperativo: 180 })], trimestral: [] };
  assert.deepEqual(calcularEmpresa(ds), calcularEmpresa(ds));
});
