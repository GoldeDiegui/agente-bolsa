// Capa interpretativa. Recibe un informe YA calculado y devuelve un objeto `interpretacion`; NUNCA modifica el informe ni sus cifras.
// Flujo: hechos con id → el modelo escribe JSON con marcadores {{id}} → la guardia valida → el código sustituye los marcadores.
// Cualquier fallo (sin clave, red, JSON malo, cifra inventada) acaba en el narrador por reglas, con el motivo registrado.
import { extraerHechos, aniosPermitidos } from './hechos.js';
import { validarTexto, renderizar, parsearRespuesta } from './guardia.js';
import { narrarPorReglas } from './reglas.js';
import { elegirProveedor } from './proveedores.js';

export const SISTEMA = `Eres un analista contable que explica resultados YA calculados por código. Reglas estrictas:
- No inventes ni calcules cifras. Para citar un dato escribe su marcador, por ejemplo {{margenOperativo}}; el sistema lo sustituirá por el valor real.
- Fuera de los marcadores no escribas ningún dígito (los años de los periodos del informe sí pueden aparecer).
- Usa solo los hechos y señales que se te dan. Si algo no está, no lo menciones.
- No des recomendaciones de inversión (nada de comprar, vender, infravalorada…); describe la situación contable.
- Responde SOLO con un JSON: {"resumen": string, "fortalezas": string[], "debilidades": string[], "vigilar": string[]} (máximo 5 elementos por lista, frases cortas, en español).`;

export function construirPrompt(informe, hechos) {
  const senales = informe.evaluacion.anomalias.map((a) => `- [${a.severidad}] ${a.titulo}`).join('\n') || '- (ninguna)';
  const fort = informe.evaluacion.fortalezas.map((x) => `- ${x.id}`).join('\n') || '- (ninguna)';
  const deb = informe.evaluacion.debilidades.map((x) => `- ${x.id}`).join('\n') || '- (ninguna)';
  return `Empresa: ${informe.empresa.nombre} (${informe.empresa.simbolo}), perfil ${informe.empresa.perfil}, calidad de datos ${informe.calidadDatos.nivel}.
HECHOS citables (id: descripción):
${hechos.map((h) => `${h.id}: ${h.etiqueta}`).join('\n')}

Fortalezas detectadas por reglas:\n${fort}\nDebilidades detectadas por reglas:\n${deb}\nSeñales a revisar:\n${senales}

Escribe el JSON pedido.`;
}

const base = (informe, extra) => ({ hashCalculos: informe.hashCalculos, generadoEn: new Date().toISOString(), ...extra });

export async function narrar(informe, { proveedor = elegirProveedor(), maxTokens = 900 } = {}) {
  const reglas = (aviso, validacion = null) => base(informe, { origen: 'reglas', proveedor: 'reglas', modelo: null, uso: null, validacion, texto: narrarPorReglas(informe), aviso });
  if (!proveedor || !proveedor.disponible()) return reglas('Sin proveedor de IA disponible: informe redactado por reglas.');
  const hechos = extraerHechos(informe);
  let r;
  try { r = await proveedor.generar({ sistema: SISTEMA, usuario: construirPrompt(informe, hechos), maxTokens }); }
  catch (e) { return reglas(`Falló el proveedor ${proveedor.id}: ${e.message}. Se usa el narrador por reglas.`); }
  const obj = parsearRespuesta(r.texto);
  const val = validarTexto(obj, hechos, aniosPermitidos(informe));
  if (!val.ok) return reglas(`La respuesta de ${proveedor.id} fue rechazada por la guardia anti-cifras. Se usa el narrador por reglas.`, { ok: false, motivos: val.motivos });
  return base(informe, { origen: 'ia', proveedor: proveedor.id, modelo: r.modelo ?? proveedor.modelo, uso: r.uso ?? null, validacion: { ok: true, motivos: [] }, texto: renderizar(obj, hechos), aviso: 'Texto generado por IA a partir de cifras ya calculadas; las cifras se insertaron por código.' });
}
