# Modo Shadow: integración experimental del agente contable con el agente bursátil

> **Estado: experimental.** La capa Shadow genera una segunda versión del análisis de cada valor, enriquecida con el informe contable, **solo para compararla con la original**. No interviene en las decisiones reales de las carteras. No hay ninguna ruta de código por la que un dato contable llegue a las compras, ventas, pesos o reglas de riesgo.

## Arquitectura (tres capas separadas)

```
 Agente bursátil (sin cambios)          Agente contable (contable/)             Capa Shadow (contable/shadow/)
 ───────────────────────────            ───────────────────────────             ────────────────────────────────
 analysis.js → site/analyses.json  ──►                                      ┌──► lee SOLO EN LECTURA el análisis original
 fundamentals.js → data/fundamentals.json ─►                                │    (rama `estado`: analyses.json, fundamentals.json)
 carteras / decisiones                  informes/<SIM>.json (SEC / Yahoo) ──┤──► lee el informe contable
                                        calidadDatos.aptitudDecisionesInversion  │
                                                                            └──► escribe SOLO contable-datos/shadow/<SIM>.json
                                                                                 (+ historial/ e indice.json)
                                                                                      │
                                                         public/index.html ◄── sección «Análisis contable complementario» (lectura de ese JSON)
```

- **A. Agente contable**: fuente de información financiera (sin recomendaciones). Sin cambios en esta fase salvo lo ya descrito en `README.md`.
- **B. Agente bursátil**: sin cambios. No importa nada de `contable/` (prueba automática).
- **C. Shadow**: función pura `construirShadow()` (sin red, sin IA, sin escritura) + `generarShadow()` (lectura del estado y escritura en `shadow/`).

**Decisión de diseño: ningún archivo `.js` ni JSON de configuración de la raíz se modifica.** `experimento.js` calcula la huella del experimento sobre esos archivos; tocarlos lo marcaría como contaminado. Por eso la comparación se hace *a posteriori*, leyendo lo que el agente bursátil ya ha publicado, y no dentro de su flujo. Consecuencia: el agente bursátil se comporta exactamente igual con o sin el módulo contable (se comprueba ejecutando sus 40 pruebas en una copia sin `contable/`).

## Qué contiene cada documento (`shadow/<SIM>.json`, esquema `shadow-1`)

| Bloque | Contenido |
|---|---|
| `modo`, `aviso`, `influyeEnDecisiones: false` | Marca de modo experimental; el contrato rechaza el documento si falta o cambia. |
| `original` | Copia sin modificar del análisis original (veredicto, puntuación, confianza, razones) + huella (`integridad.hashOriginal`). **No existe** veredicto ni puntuación «enriquecidos». |
| `contable` | Sección «Análisis contable complementario»: aptitud y calidad, métricas (con estado, periodo, fórmula y confianza), tendencias, fortalezas, debilidades, riesgos, métricas ausentes, limitaciones, discrepancias entre fuentes. |
| `comparacion` | Información adicional aportada · conclusiones confirmadas · cambiadas o matizadas · riesgos adicionales · posibles errores del original · incertidumbres · impacto potencial · confianza (aumenta / disminuye / se mantiene, con motivos). |

## Reglas de fiabilidad (fail-closed)

1. **Informe no apto o caducado** (IBEX/Yahoo, sin fuente oficial, calidad baja…): `metricas`, `fortalezas`, `debilidades` y `riesgos` van vacíos; las cifras solo aparecen en `referenciaNoVerificada`, etiquetadas «NO VERIFICADO», y la comparación queda vacía. Impacto: `sin_evidencia_verificada`; confianza: **se mantiene**.
2. **La confianza no sube por tener más datos.** Solo «aumenta» si el informe es apto, la calidad global es «alta» y hay ≥ 2 comprobaciones independientes que confirman al original sin contradicciones. «Disminuye» si hay una contradicción o un riesgo contable de severidad alta no recogido por el original.
3. **Un dato ausente no se sustituye**: aparece en `ausentes` con su motivo. No se calcula ninguna métrica nueva en esta capa: solo se citan las que ya calculó el agente contable, con las cifras formateadas por código.
4. **Los posibles errores del original no se corrigen**: se señalan (diferencia material con una cifra contable de confianza alta) y exigen revisión.
5. **Sin IA**: el narrador es por reglas; no se necesita ninguna clave. La IA no puede inventar cifras porque no interviene.

Comparación numérica: **solo se compara lo que tiene la misma base temporal**. El margen neto (proveedor, 12 meses) se compara con el margen neto TTM de la contabilidad: tolerancias 2 pp «coincide», 5 pp «matiza», más «discrepa». El margen operativo, el ROE y los crecimientos de ingresos y BPA del proveedor son **«no comparables»** (el proveedor publica el último trimestre o 12 meses, según la fuente; la contabilidad, el ejercicio cerrado): se muestran como contexto en las incertidumbres y nunca como discrepancia ni «posible error». La lectura cualitativa «Ingresos creciendo…» del original tampoco se trata como contradicción por la misma razón. Las tolerancias no están calibradas con histórico: son un punto de partida.

## Uso

```bash
# generar la comparación (lee estado en solo lectura; escribe en <CONTABLE_DIR>/shadow/)
CONTABLE_ESTADO=<carpeta con site/analyses.json y data/fundamentals.json> node contable/cli.js shadow [SIMBOLO ...]
node contable/cli.js validar-shadow          # contrato: modo experimental, original intacto, no apto sin cifras…
node contable/cli.js shadow-comparar AAPL    # resumen legible
```

En el workflow diario, el paso «Shadow» va después de las validaciones y **no bloquea** la publicación de los datos contables: si falla o produce documentos no válidos, se avisa y no se publica `shadow/` ese día. Destino de escritura: solo `contable-datos`. `shadow/indice.json` resume cuántas veces la información contable confirma, matiza, cuestiona o no aporta, que es la medida base para evaluar si merece la pena integrarla.

## Cómo evaluar si aporta valor (y qué NO demuestran las pruebas)

Las pruebas automáticas comprueban reglas y garantías de aislamiento con datos sintéticos; **no demuestran que la información contable mejore las tesis**. Eso solo puede medirse con el tiempo: comparar en `shadow/historial/` las tesis originales y enriquecidas con lo que ocurrió después (resultados trimestrales, caídas, recortes de dividendo), y revisar los `posiblesErroresOriginal` uno a uno. Criterios sugeridos para plantear el paso a integración directa: ver «Recomendación» en `INTEGRACION.md`.


## Lección con datos reales (22-dic-2026)

La primera ejecución sobre el universo marcó 285 de 384 informes aptos como «cuestiona» y 271 con «posibles errores»: era ruido por comparar periodos distintos (p. ej. CAT, crecimiento de ingresos 17,3 % del proveedor frente a 4,3 % del ejercicio cerrado). Se corrigió comparando solo márgenes con base TTM. Una segunda lectura (diagnóstico en la simulación) mostró que 38 «cuestiona» venían del margen operativo (Yahoo publica el último trimestre) y 38 de la lectura de ingresos; ambos pasan ahora a contexto. Los «cuestiona» restantes deben leerse como **señales a revisar**, no como errores: provienen sobre todo de riesgos contables de severidad alta (patrimonio negativo, apalancamiento, cobertura de intereses, dilución) que el original, con solo cuatro ratios, no contempla. La distribución definitiva figura en el último `RESUMEN-SHADOW` de la simulación.

## Ejemplos comparativos (simulación con datos reales del universo)

| Valor (sector) | Informe contable | Impacto potencial | Confianza | Lectura |
|---|---|---|---|---|
| NVDA (tecnología) | apto, calidad alta | refuerza | aumenta | 4 confirmaciones (márgenes neto y operativo TTM coinciden; lectura de ingresos y de deuda confirmadas). Riesgos adicionales: acumulación de inventarios (DIO 125 días) y margen operativo -2,0 pp. |
| CAT (industrial) | apto, calidad media | matiza | se mantiene | Márgenes coinciden, pero con calidad media no basta para subir la confianza. Aporta deuda neta/EBITDA 2,5x, cobertura 22,2x, ROIC 16 %. ROE y crecimientos: no comparables (periodos distintos). |
| JPM (financiero) | apto, calidad media | refuerza_debil | se mantiene | Las métricas industriales (EBITDA, deuda neta, inventarios) se declaran «no aplica»; la aportación es limitada. |
| SAN.MC (IBEX) | NO apto (sin fuente oficial) | sin_evidencia_verificada | se mantiene | Sin cifras en la comparación; solo una referencia etiquetada «NO VERIFICADO». |

Para ver cualquier caso completo: `node contable/cli.js shadow-comparar <SIMBOLO>`.
