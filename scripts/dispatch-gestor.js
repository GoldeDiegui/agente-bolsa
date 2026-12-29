#!/usr/bin/env node
/**
 * Disparador externo del gestor de cartera.
 *
 * Se ejecuta como Render Cron Job y solo solicita a GitHub Actions que lance
 * el workflow existente en modo trade. No calcula señales ni toca carteras.
 */
const API = 'https://api.github.com';
const DEFAULT_REPOSITORY = 'GoldeDiegui/agente-bolsa';
const DEFAULT_WORKFLOW = 'gestor.yml';
const DEFAULT_REF = 'main';

function madridSafeSlot(now = new Date()) {
  const day = now.getUTCDay();
  const hour = now.getUTCHours();
  const minute = now.getUTCMinutes();

  if (day === 0 || day === 6) {
    throw new Error('Día no programado: el disparador solo funciona de lunes a viernes.');
  }
  if (hour < 7 || hour > 21) {
    throw new Error(`Hora UTC fuera de la ventana configurada: ${hour}.`);
  }
  if (minute < 23) {
    throw new Error(`Ejecución demasiado temprana: minuto UTC ${minute}; se esperaba 23 o posterior.`);
  }

  return now.toISOString().slice(0, 13) + ':23Z';
}

async function main() {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) throw new Error('Falta la variable GITHUB_DISPATCH_TOKEN en el entorno de Render.');

  const repository = process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY;
  const workflow = process.env.GITHUB_WORKFLOW_FILE || DEFAULT_WORKFLOW;
  const ref = process.env.GITHUB_REF || DEFAULT_REF;
  const scheduledSlot = madridSafeSlot();

  const endpoint = `${API}/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'agente-bolsa-render-cron',
    },
    body: JSON.stringify({
      ref,
      inputs: {
        modo: 'trade',
        origen: 'render-cron',
        franja_utc: scheduledSlot,
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (response.status !== 204) {
    const details = (await response.text()).slice(0, 1000);
    throw new Error(`GitHub rechazó workflow_dispatch (HTTP ${response.status}). ${details}`);
  }

  console.log(JSON.stringify({
    ok: true,
    event: 'workflow_dispatch',
    repository,
    workflow,
    ref,
    modo: 'trade',
    origen: 'render-cron',
    franja_utc: scheduledSlot,
    dispatched_at_utc: new Date().toISOString(),
  }));
}

main().catch((error) => {
  // Nunca se imprime el token ni los encabezados de autenticación.
  console.error(`[gestor-dispatch] ${error instanceof Error ? error.message : 'Error desconocido'}`);
  process.exitCode = 1;
});
