// Puente entre el agente bursátil y el agente contable. Es el ÚNICO punto del agente bursátil que conoce la información contable.
//
// Responsabilidades separadas (ver contable/INTEGRACION.md):
//   1. datos originales  2. cálculos  3. interpretaciones (señales) → los produce el agente contable (rama «contable-datos», carpeta integracion/)
//   4. análisis y conclusiones → analysis.js, que llama a aplicarContable() de este módulo
//   5. decisiones → rules.js / portfolio.js: NO importan este módulo y el agente contable no puede tocarlas
//
// Garantías:
//  · Solo LEE ficheros JSON (no importa código del agente contable): sin la carpeta de señales, el agente bursátil funciona exactamente igual.
//  · Fail-open hacia «sin influencia»: cualquier problema (fichero ausente, ilegible, no válido, caducado, no apto) deja el análisis original intacto.
//    La ausencia de información NUNCA se interpreta como señal negativa.
//  · Influencia proporcional: cada señal pesa según su severidad (calculada por el agente contable), su confianza, su verificación en fuente oficial y la
//    calidad global de los datos; el total está acotado por el mandato (contable.puntosMax*, contable.confianzaMax). Ninguna señal aislada supera el 25 % del tope.
//  · Una anomalía contable o de datos genera REVISIÓN (0 puntos), nunca penalización automática.
//  · El análisis original se conserva siempre en `integracion.original` para poder compararlo con el integrado.
import fs from 'node:fs';
import path from 'node:path';

const DAY = 86400e3;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const CONF = { alta: 1, media: 0.6, baja: 0 };        // fiabilidad de la señal
const CALIDAD = { alto: 1, medio: 0.75 };              // calidad global del informe (cualquier otra → 0)
const nombreFichero = (s) => String(s).replace(/[^A-Za-z0-9.\-]/g, '_') + '.json';
const FRESCURA_DIAS = (p) => p.diasMax ?? 4;

export const carpetaSenales = () => (process.env.CONTABLE_DATOS_DIR ? path.join(process.env.CONTABLE_DATOS_DIR, 'integracion') : null);

const cache = new Map();
export function limpiarCache() { cache.clear(); }
// Lee y valida las señales de un valor. Devuelve { doc } o { motivo } (nunca lanza). Sin carpeta configurada devuelve null (el módulo contable no está).
export function leerSenales(simbolo, { ahora = Date.now(), dir = carpetaSenales() } = {}) {
  if (!dir) return null;
  const k = `${dir}|${simbolo}`, hit = cache.get(k);
  if (hit && ahora - hit.t < 60e3) return hit.r;
  let r;
  try {
    const f = path.join(dir, nombreFichero(simbolo));
    if (!fs.existsSync(f)) r = { motivo: 'sin informe contable para este valor' };
    else {
      const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (doc?.esquema !== 'senales-1' || doc.influyeEnDecisiones !== false || doc.simbolo !== simbolo) r = { motivo: 'señales con formato no reconocido: se ignoran' };
      else r = { doc };
    }
  } catch (e) { r = { motivo: `señales ilegibles: ${e.message}` }; }
  cache.set(k, { t: ahora, r });
  return r;
}

const num = (x, d = 1) => (Number.isFinite(x) ? x.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const sg = (x) => (x > 0 ? '+' : '') + num(x, 1);

// Aplica la información contable a un análisis ya calculado. Función pura.
//   base: { verdict, score (sin redondear), confidence, reasons[] }   decidir(score) → veredicto con las mismas reglas del original
//   lectura: resultado de leerSenales()   p: mandato.contable   prov: métricas del proveedor ({ netMargin } en %)
// Devuelve null si no hay nada que registrar (módulo ausente / desactivado): el análisis queda exactamente igual.
// Mercados EXCLUIDOS de la influencia contable (defensa en profundidad: el agente contable tampoco genera su información; ver contable/src/universo.js)
export const MERCADOS_SIN_INFLUENCIA_CONTABLE = Object.freeze(['IBEX 35']);
export function aplicarContable({ base, lectura, p, prov = null, decidir, ahora = Date.now(), mercado = null }) {
  if (!p?.activo || lectura == null) return null;
  const orig = { verdict: base.verdict, score: Math.round(base.score), confidence: +base.confidence.toFixed(2) };
  const sin = (estado, motivo, extra = {}) => ({ estado, motivo, original: orig, integrado: orig, ajuste: { puntos: 0, riesgo: 0, fortaleza: 0, confianza: 0 }, usadas: [], revisiones: [], contrastes: [], cambios: [], ...extra });
  const doc = lectura.doc;
  if (MERCADOS_SIN_INFLUENCIA_CONTABLE.includes(mercado) || MERCADOS_SIN_INFLUENCIA_CONTABLE.includes(doc?.mercado)) return sin('sin_informe', 'Mercado excluido de la influencia contable (IBEX 35): no se usa información contable.', { excluido: true });
  if (!doc) return sin('sin_informe', lectura.motivo);
  const info = { ejercicio: doc.ejercicio ?? null, calidad: doc.calidad ?? null, generadoEn: doc.generadoEn ?? null, vigenteHasta: doc.vigenteHasta ?? null, fuenteOficial: Boolean(doc.fuenteOficial), moneda: doc.moneda ?? null, limitaciones: (doc.limitaciones ?? []).slice(0, 4) };
  if (!doc.apto) return sin('no_apto', `Información contable no apta para decisiones (${(doc.motivosNoApto ?? []).slice(0, 2).join('; ') || 'sin fuente oficial verificada'}): no se usa y no penaliza.`, info);
  if (doc.vigenteHasta && Date.parse(doc.vigenteHasta + 'T23:59:59Z') < ahora) return sin('caducado', `El informe contable caducó el ${doc.vigenteHasta}: no se usa.`, info);
  const edad = (ahora - Date.parse(doc.generadoEn)) / DAY;
  if (!Number.isFinite(edad) || edad > FRESCURA_DIAS(p) || edad < -1) return sin('obsoleto', `Las señales contables tienen ${Number.isFinite(edad) ? num(edad, 1) + ' días' : 'fecha desconocida'}: se descartan por antigüedad.`, info);
  const Q = CALIDAD[doc.calidad] ?? 0;
  if (!Q) return sin('calidad_insuficiente', `Calidad contable «${doc.calidad ?? 'desconocida'}»: no se usa.`, info);

  const capR = p.puntosMaxRiesgo, capF = p.puntosMaxFortaleza;
  const usadas = [], revisiones = [], contrastes = [];
  let riesgo = 0, fortaleza = 0, nR = 0, nF = 0, altas = 0;
  for (const s of doc.senales ?? []) {
    if (s.tipo === 'revision') { revisiones.push({ id: s.id, texto: s.texto, motivo: s.motivoRevision, dimension: s.dimension, confianza: s.confianza }); continue; }
    const f = (CONF[s.confianza] ?? 0) * (s.estado === 'estimado' ? 0.3 : 1) * Q;
    const cap = s.tipo === 'riesgo' ? capR : capF;
    const pts = Math.min(s.unidades * f * (cap / 4), cap * 0.25); // ninguna señal aislada supera el 25 % del tope
    if (!(pts > 0)) { revisiones.push({ id: s.id, texto: s.texto, motivo: 'confianza baja: se muestra, no puntúa', dimension: s.dimension, confianza: s.confianza }); continue; }
    usadas.push({ id: s.id, tipo: s.tipo, dimension: s.dimension, severidad: s.severidad, texto: s.texto, confianza: s.confianza, verificacion: s.verificacion, estado: s.estado, factor: +f.toFixed(2), puntos: +(s.tipo === 'riesgo' ? -pts : pts).toFixed(2), evidencia: s.evidencia });
    if (s.tipo === 'riesgo') { riesgo += pts; nR++; if (s.severidad === 'alta' && s.confianza === 'alta') altas++; } else { fortaleza += pts; nF++; }
  }
  riesgo = Math.min(riesgo, capR); fortaleza = Math.min(fortaleza, capF);

  // contraste de cifras: solo el margen neto de los últimos 12 meses (misma base); el resto de métricas del proveedor no es comparable
  let discrepa = false;
  const ct = doc.contrastes?.margenNeto;
  if (ct && Number.isFinite(prov?.netMargin) && ct.confianza !== 'baja') {
    const dif = Math.abs(prov.netMargin - ct.valor * 100);
    const res = dif <= 2 ? 'coincide' : dif <= 5 ? 'matiza' : 'discrepa';
    contrastes.push({ metrica: 'Margen neto (últimos 12 meses)', proveedor: +prov.netMargin.toFixed(1), contable: +(ct.valor * 100).toFixed(1), diferenciaPp: +dif.toFixed(1), resultado: res, periodo: `${ct.desde}..${ct.hasta}`, fuente: ct.fuente });
    if (res === 'discrepa') { discrepa = true; revisiones.push({ id: 'cifra-proveedor', texto: `El margen neto del proveedor (${num(prov.netMargin)} %) difiere ${num(dif)} pp del contable (${num(ct.valor * 100)} %, mismo periodo): se revisa la cifra usada en la valoración; no se corrige sola.`, motivo: 'contraste de cifras', dimension: 'cifras', confianza: ct.confianza }); }
  }

  // confianza: sube solo si ≥2 señales verificadas respaldan el sesgo del veredicto con calidad alta y sin contradicción de alta confianza; baja si lo contradicen
  const v = base.verdict, sesgoPos = v === 'Atractiva', sesgoNeg = v === 'Evitar' || v === 'Cara' || v === 'Precaución';
  const altaPos = usadas.filter((u) => u.tipo === 'fortaleza' && u.confianza === 'alta').length, altaNeg = usadas.filter((u) => u.tipo === 'riesgo' && u.confianza === 'alta').length;
  let dConf = 0;
  if (sesgoPos) { if (altas >= 1 || nR >= 2 || discrepa) dConf = -p.confianzaMax; else if (altaPos >= 2 && nR === 0 && Q === 1) dConf = p.confianzaMax; }
  else if (sesgoNeg) { if (altaPos >= 2 && nR === 0) dConf = -p.confianzaMax; else if (altaNeg >= 2 && nF === 0 && Q === 1) dConf = p.confianzaMax; }
  else if (discrepa) dConf = -p.confianzaMax;

  const puntos = +(fortaleza - riesgo).toFixed(2);
  // Cambiar de veredicto (abrir compras, vender, recortar) exige ≥2 señales verificadas e independientes (dimensiones distintas) en esa dirección:
  // una métrica contable aislada nunca determina una operación. Si no las hay, el ajuste se acota para que el veredicto no cambie.
  const dims = (t) => new Set(usadas.filter((u) => u.tipo === t).map((u) => u.dimension)).size;
  const bruto = clamp(base.score + puntos, 0, 100);
  let efectivo = bruto, frenado = false;
  if (decidir(bruto) !== base.verdict && dims(puntos < 0 ? 'riesgo' : 'fortaleza') < 2) {
    frenado = true;
    for (let t = 0.9; t >= 0; t -= 0.1) { efectivo = clamp(base.score + puntos * t, 0, 100); if (decidir(efectivo) === base.verdict) break; }
    if (decidir(efectivo) !== base.verdict) efectivo = base.score;
  }
  const score2 = Math.round(efectivo);
  const conf2 = +clamp(base.confidence + dConf, 0, 1).toFixed(2);
  const verdict2 = decidir(efectivo);
  const integrado = { verdict: verdict2, score: score2, confidence: conf2 };
  const cambios = [];
  if (frenado) cambios.push('El veredicto no cambia: una sola señal contable independiente no basta para cambiarlo');
  if (verdict2 !== orig.verdict) cambios.push(`Veredicto: ${orig.verdict} → ${verdict2}`);
  if (score2 !== orig.score) cambios.push(`Puntuación: ${orig.score} → ${score2} (${sg(score2 - orig.score)})`);
  if (conf2 !== orig.confidence) cambios.push(`Confianza: ${orig.confidence} → ${conf2}`);
  for (const r of revisiones.filter((x) => x.dimension !== 'datos')) cambios.push(`Revisión: ${r.texto}`);
  const resumen = usadas.length || revisiones.length || contrastes.length ? null : 'La contabilidad verificada no aporta señales relevantes: el análisis no cambia.';
  return { estado: 'aplicado', motivo: resumen, ...info, original: orig, integrado, ajuste: { puntos, puntosAplicados: +(score2 - orig.score).toFixed(2), riesgo: +(-riesgo).toFixed(2), fortaleza: +fortaleza.toFixed(2), confianza: +dConf.toFixed(3) }, usadas, revisiones, contrastes, cambios };
}

// Razones que se añaden al análisis (marcadas como contables). Nunca cuentan como «razones positivas» para abrir una compra (ver rules.js).
export function razonesContables(i) {
  if (i?.estado !== 'aplicado') return [];
  const R = [];
  for (const u of i.usadas.filter((x) => x.tipo === 'fortaleza').slice(0, 2)) R.push({ type: 'pos', text: `Contabilidad (${i.ejercicio ?? 'último ejercicio'}, fuente oficial): ${u.texto}`, short: u.texto, fuente: 'contable' });
  for (const u of i.usadas.filter((x) => x.tipo === 'riesgo').slice(0, 3)) R.push({ type: 'neg', text: `Contabilidad (${i.ejercicio ?? 'último ejercicio'}, fuente oficial): ${u.texto}`, short: u.texto, fuente: 'contable' });
  for (const r of i.revisiones.filter((x) => x.dimension !== 'datos').slice(0, 2)) R.push({ type: 'info', text: `Contabilidad, a revisar: ${r.texto}`, short: r.texto, fuente: 'contable' });
  return R;
}
