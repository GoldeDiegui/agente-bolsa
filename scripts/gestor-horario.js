#!/usr/bin/env node
/**
 * Controlador horario gratuito del gestor.
 *
 * El schedule diario solo arranca la cadena. A partir de ahí el propio workflow
 * usa GITHUB_TOKEN + workflow_dispatch para activar la siguiente franja.
 * Nunca lee ni escribe carteras, estrategias o señales.
 */
const API = 'https://api.github.com';
const WORKFLOW_GESTOR = 'gestor.yml';
const WORKFLOW_CONTROLADOR = 'gestor-horario.yml';
const REF = 'main';
const HORA_MS = 60 * 60 * 1000;
export const TOLERANCIA_RETRASO_MS = 15 * 60 * 1000;
const TOLERANCIA_ANTICIPACION_MS = 60 * 1000;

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

export function esFranjaTrade(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return false;
  const day = date.getUTCDay();
  const hour = date.getUTCHours();
  return day >= 1 && day <= 5 && hour >= 7 && hour <= 21 &&
    date.getUTCMinutes() === 23 && date.getUTCSeconds() === 0;
}

export function franjaDeEstaHora(now) {
  return new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(),
    now.getUTCHours(), 23, 0, 0,
  ));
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

function esperarHasta(date) {
  const ms = date.getTime() - Date.now();
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function activarWorkflow(token, repository, workflow, inputs) {
  const url = `${API}/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'agente-bolsa-github-scheduler',
    },
    body: JSON.stringify({ ref: REF, inputs }),
    signal: AbortSignal.timeout(20000),
  });
  if (response.status !== 204) {
    const details = (await response.text()).slice(0, 1000);
    throw new Error(`GitHub rechazó ${workflow} (HTTP ${response.status}). ${details}`);
  }
  console.log(JSON.stringify({
    ok: true,
    event: 'workflow_dispatch',
    workflow,
    inputs,
    dispatched_at_utc: new Date().toISOString(),
  }));
}

async function encadenar() {
  const token = process.env.GH_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY || 'GoldeDiegui/agente-bolsa';
  if (!token) throw new Error('Falta GITHUB_TOKEN; revisa permissions.actions: write.');

  const now = new Date();
  const day = now.getUTCDay();
  const hour = now.getUTCHours();
  if (day === 0 || day === 6 || hour < 7 || hour > 21) {
    console.log(JSON.stringify({
      ok: true,
      action: 'chain_stopped',
      reason: 'fuera de la ventana operativa UTC',
      now_utc: now.toISOString(),
    }));
    return;
  }

  let slot = process.env.INPUT_FRANJA_UTC
    ? parseFranjaUTC(process.env.INPUT_FRANJA_UTC)
    : franjaDeEstaHora(now);

  if (!esFranjaTrade(slot)) {
    console.log(JSON.stringify({
      ok: true,
      action: 'chain_stopped',
      reason: 'la franja prevista cae fuera de lunes-viernes, 07:23-21:23 UTC',
      slot_utc: slot.toISOString(),
    }));
    return;
  }

  // Si el controlador ha arrancado demasiado tarde, no dispara una pasada atrasada.
  if (now.getTime() - slot.getTime() > TOLERANCIA_RETRASO_MS) {
    slot = primeraFranjaFutura(now);
    if (!slot) {
      console.log(JSON.stringify({ ok: true, action: 'chain_stopped', reason: 'no queda otra franja hoy' }));
      return;
    }
    console.log(JSON.stringify({
      action: 'missed_slot_skipped',
      next_slot_utc: slot.toISOString(),
      now_utc: new Date().toISOString(),
    }));
    await esperarHasta(slot);
    await activarWorkflow(token, repository, WORKFLOW_CONTROLADOR, {
      franja_utc: slot.toISOString().replace('.000Z', 'Z'),
    });
    return;
  }

  if (now.getTime() < slot.getTime()) {
    if (slot.getTime() - now.getTime() > HORA_MS) {
      console.log(JSON.stringify({ ok: true, action: 'chain_stopped', reason: 'franja futura fuera de tolerancia' }));
      return;
    }
    await esperarHasta(slot);
  }

  const dispatchTime = new Date();
  if (!estaEnVentanaDeDespacho(slot, dispatchTime)) {
    const next = primeraFranjaFutura(dispatchTime);
    if (!next) {
      console.log(JSON.stringify({ ok: true, action: 'chain_stopped', reason: 'no queda otra franja hoy' }));
      return;
    }
    await esperarHasta(next);
    await activarWorkflow(token, repository, WORKFLOW_CONTROLADOR, {
      franja_utc: next.toISOString().replace('.000Z', 'Z'),
    });
    return;
  }

  await activarWorkflow(token, repository, WORKFLOW_GESTOR, {
    modo: 'trade',
    origen: 'github-chain',
    franja_utc: slot.toISOString().replace('.000Z', 'Z'),
  });

  const next = siguienteFranjaTrade(slot);
  if (!next) {
    console.log(JSON.stringify({
      ok: true,
      action: 'chain_stopped',
      reason: 'última franja del día completada',
      slot_utc: slot.toISOString(),
    }));
    return;
  }

  await esperarHasta(next);
  await activarWorkflow(token, repository, WORKFLOW_CONTROLADOR, {
    franja_utc: next.toISOString().replace('.000Z', 'Z'),
  });
}

if (process.argv[1] && process.argv[1].endsWith('/gestor-horario.js')) {
  encadenar().catch((error) => {
    console.error(`[gestor-horario] ${error instanceof Error ? error.message : 'Error desconocido'}`);
    process.exitCode = 1;
  });
}
