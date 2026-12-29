import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFranjaUTC,
  esFranjaTrade,
  franjaDeEstaHora,
  primeraFranjaFutura,
  siguienteFranjaTrade,
  estaEnVentanaDeDespacho,
  TOLERANCIA_RETRASO_MS,
} from '../scripts/gestor-horario.js';

test('parseFranjaUTC valida formato y fecha real', () => {
  assert.equal(parseFranjaUTC('2026-12-29T08:23:00Z').toISOString(), '2026-12-29T08:23:00.000Z');
  assert.throws(() => parseFranjaUTC('2026-12-29T08:00:00Z'));
  assert.throws(() => parseFranjaUTC('2026-02-30T08:23:00Z'));
});

test('solo son franjas válidas lunes-viernes de 07:23 a 21:23 UTC', () => {
  assert.equal(esFranjaTrade(new Date('2026-12-28T07:23:00Z')), true);
  assert.equal(esFranjaTrade(new Date('2026-12-28T21:23:00Z')), true);
  assert.equal(esFranjaTrade(new Date('2026-12-28T06:23:00Z')), false);
  assert.equal(esFranjaTrade(new Date('2026-12-28T22:23:00Z')), false);
  assert.equal(esFranjaTrade(new Date('2026-12-26T12:23:00Z')), false);
});

test('calcula la siguiente franja sin saltarse horas y se detiene al cierre', () => {
  const now = new Date('2026-12-29T08:01:00Z');
  assert.equal(franjaDeEstaHora(now).toISOString(), '2026-12-29T08:23:00.000Z');
  assert.equal(primeraFranjaFutura(now).toISOString(), '2026-12-29T08:23:00.000Z');
  assert.equal(siguienteFranjaTrade(new Date('2026-12-29T08:23:00Z')).toISOString(), '2026-12-29T09:23:00.000Z');
  assert.equal(siguienteFranjaTrade(new Date('2026-12-29T21:23:00Z')), null);
  assert.equal(primeraFranjaFutura(new Date('2026-12-29T21:30:00Z')), null);
});

test('rechaza disparos atrasados más de 15 minutos y acepta los cercanos a su franja', () => {
  const slot = new Date('2026-12-29T08:23:00Z');
  assert.equal(TOLERANCIA_RETRASO_MS, 15 * 60 * 1000);
  assert.equal(estaEnVentanaDeDespacho(slot, new Date('2026-12-29T08:22:30Z')), true);
  assert.equal(estaEnVentanaDeDespacho(slot, new Date('2026-12-29T08:38:00Z')), true);
  assert.equal(estaEnVentanaDeDespacho(slot, new Date('2026-12-29T08:38:01Z')), false);
});
