// Proveedores de IA intercambiables. Contrato común (cualquier modelo que lo cumpla sirve):
//   { id, nombre, modelo, disponible(): boolean, generar({ sistema, usuario, maxTokens }) → Promise<{ texto, modelo, uso: { entrada, salida } | null }> }
// Incluye Claude (API de Anthropic) y un adaptador «compatible con OpenAI» que también vale para modelos locales gratuitos (Ollama, LM Studio…).
// `fetchFn` es inyectable para las pruebas. Ninguna clave se escribe en disco ni en los informes.
import { pedir } from '../fuentes/red.js';

export function crearClaude({ apiKey = process.env.ANTHROPIC_API_KEY, modelo = process.env.CONTABLE_MODELO || 'claude-haiku-5-5', fetchFn = fetch } = {}) {
  return {
    id: 'claude', nombre: 'Claude (Anthropic)', modelo,
    disponible: () => Boolean(apiKey),
    async generar({ sistema, usuario, maxTokens = 900 }) {
      const r = await pedir('https://api.anthropic.com/v1/messages', {
        fetchFn, reintentos: 1, timeout: 60000,
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        cuerpo: { model: modelo, max_tokens: maxTokens, temperature: 0, system: sistema, messages: [{ role: 'user', content: usuario }] },
      });
      const texto = (r.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      return { texto, modelo: r.model ?? modelo, uso: r.usage ? { entrada: r.usage.input_tokens ?? null, salida: r.usage.output_tokens ?? null } : null };
    },
  };
}

export function crearCompatibleOpenAI({ base = process.env.CONTABLE_OPENAI_BASE || 'https://api.openai.com/v1', apiKey = process.env.CONTABLE_OPENAI_KEY, modelo = process.env.CONTABLE_OPENAI_MODELO, fetchFn = fetch } = {}) {
  return {
    id: 'openai', nombre: 'Compatible con OpenAI', modelo: modelo ?? null,
    disponible: () => Boolean(modelo) && (Boolean(apiKey) || /localhost|127\.0\.0\.1/.test(base)),
    async generar({ sistema, usuario, maxTokens = 900 }) {
      const r = await pedir(`${base.replace(/\/$/, '')}/chat/completions`, {
        fetchFn, reintentos: 1, timeout: 90000,
        headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), 'content-type': 'application/json' },
        cuerpo: { model: modelo, max_tokens: maxTokens, temperature: 0, messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] },
      });
      return { texto: r.choices?.[0]?.message?.content ?? '', modelo: r.model ?? modelo, uso: r.usage ? { entrada: r.usage.prompt_tokens ?? null, salida: r.usage.completion_tokens ?? null } : null };
    },
  };
}

// Elección: CONTABLE_NARRADOR = auto | claude | openai | reglas. «auto» usa Claude si hay clave, después un compatible con OpenAI si está configurado, y si no, reglas.
export function elegirProveedor(nombre = process.env.CONTABLE_NARRADOR || 'auto', opts = {}) {
  const claude = () => crearClaude(opts), oai = () => crearCompatibleOpenAI(opts);
  if (nombre === 'reglas') return null;
  if (nombre === 'claude') return claude();
  if (nombre === 'openai') return oai();
  const c = claude(); if (c.disponible()) return c;
  const o = oai(); if (o.disponible()) return o;
  return null;
}
