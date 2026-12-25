// Narrador por reglas: sin IA. Recompone el texto que ya generó la evaluación determinista. Es el fallback y funciona sin ninguna API.
export function narrarPorReglas(informe) {
  const ev = informe.evaluacion, cal = informe.calidadDatos;
  const vigilar = ev.anomalias.slice(0, 6).map((a) => a.titulo);
  return {
    resumen: ev.resumen,
    fortalezas: ev.fortalezas.slice(0, 6).map((x) => x.texto),
    debilidades: ev.debilidades.slice(0, 6).map((x) => x.texto),
    vigilar: vigilar.length ? vigilar : ['Ninguna señal automática activa; las auditorías y cambios de criterio contable no se evalúan.'],
    limitaciones: cal.limitaciones.slice(0, 4),
  };
}
