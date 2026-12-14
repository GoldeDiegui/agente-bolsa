// Utilidades de red comunes a las fuentes: límite de ritmo y peticiones con reintentos. `fetchFn` es inyectable para las pruebas.
export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

export function limitador(porMinuto) {
  let siguiente = 0;
  return async () => {
    const ahora = Date.now();
    const inicio = Math.max(ahora, siguiente);
    siguiente = inicio + 60000 / porMinuto;
    if (inicio > ahora) await dormir(inicio - ahora);
  };
}

export async function pedir(url, { fetchFn = fetch, headers = {}, timeout = 60000, tipo = 'json', reintentos = 2, esperaBase = Number(process.env.CONTABLE_ESPERA_MS || 1500), cuerpo } = {}) {
  let ultimo;
  for (let intento = 0; intento <= reintentos; intento++) {
    try {
      const res = await fetchFn(url, { ...(cuerpo !== undefined ? { method: 'POST', body: JSON.stringify(cuerpo) } : {}), headers, signal: AbortSignal.timeout(timeout), redirect: tipo === 'crudo' ? 'manual' : 'follow' });
      if (tipo === 'crudo') return res;
      if (res.status === 404) { const e = new Error('HTTP 404'); e.status = 404; throw e; }
      if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
      return tipo === 'texto' ? await res.text() : await res.json();
    } catch (e) {
      ultimo = e;
      if (e.status === 404 || (e.status && e.status < 500 && e.status !== 429) || intento === reintentos) break;
      await dormir(esperaBase * (intento + 1) ** 2);
    }
  }
  throw ultimo;
}
