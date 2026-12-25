# Qué demuestra cada tipo de prueba (y qué NO demuestra)

**Que los tests de código pasen NO significa que los datos financieros sean correctos.** Son cosas distintas y el workflow las separa.

| Tipo | Dónde | Qué comprueba | Qué NO comprueba | Si falla |
|---|---|---|---|---|
| **Estructurales** | `aislamiento.test.mjs`, `validarInforme` (contrato) | Aislamiento respecto al agente bursátil (solo cambian `contable/**` y su workflow), estados válidos, fórmulas documentadas, trazabilidad, ningún dato de Yahoo como «verificado», sin NaN | Que las cifras sean ciertas | Bloquea el job `pruebas` / la publicación |
| **Unitarias** | `calculos`, `fuentes`, `informe`, `narrador`, `actualizar` | Fórmulas, parsers SEC/Yahoo, fusión, anomalías, narrador, orden y TTL de la actualización, con datos sintéticos | Que las fuentes reales devuelvan lo que el parser espera | Bloquea |
| **No regresión** | `correcciones.test.mjs`, `preintegracion.test.mjs` y los 40 tests del agente bursátil (`npm test`) | Que no reaparezcan los fallos hallados con datos reales (JNJ FCF, NEE/IBE balance con minoritarios, ITX deuda, AAPL caja trazable, bancos `no_aplica`, calidad en cuatro dimensiones; MET ingresos, SPG patrimonio temporal, AT&T patrimonio atribuible, CAT deuda, actualidad por frecuencia, aptitud para decisiones de inversión) y que el agente bursátil siga igual | Que otros datos reales no tengan problemas nuevos | Bloquea |
| **Validación con datos reales** | job `validacion-real` (`cli validar-real`) | Descarga real (SEC/Yahoo), **recálculo manual independiente** de las cifras clave, identidad del balance, conciliación de deuda, trazabilidad de la caja, referencias externas, contrato del informe | Que la fuente (Yahoo) sea correcta: solo se comprueba coherencia interna y contraste SEC/Yahoo | Ver severidades |

## Severidades de la validación con datos reales

| Severidad | Significado | Efecto |
|---|---|---|
| **bloqueante** | El dato o el cálculo es incorrecto (recálculo que no coincide, balance descuadrado con patrimonio total informado, deuda inconsistente que alimenta ratios, `no_aplica` con valor, dato de Yahoo como verificado, contrato roto) | `validar-real` sale con código 1; el job falla; el job `datos` no publica en `contable-datos` |
| **aviso** | Conviene revisar pero no es un error de cálculo (mezcla de fuentes declarada, balance «no concluyente» por faltar minoritarios, referencia externa con causa no identificada) | Se muestra; no bloquea |
| **limitación conocida** | Carencia declarada que hoy no se puede resolver (sin fuente oficial para el IBEX, deuda no conciliable aislada correctamente, balance no verificable) | Se muestra; no bloquea. Es visible en el informe, no se oculta |

**Fallos de infraestructura** (descarga que falla, red) se distinguen de los de datos: `validar-real` sale con código 2 («no concluyente»: faltan informes) y el workflow lo anuncia como advertencia aparte, nunca como un resultado correcto.

## Qué hacer antes de fiarse de un dato

1. Que `validar-real` no tenga bloqueantes **y** que se lean los avisos y las limitaciones.
2. Mirar las cuatro dimensiones de calidad por separado: una cobertura alta con fuente `baja` significa «muchos datos, pocos verificados».
3. Contrastar a mano una muestra con el informe anual oficial (`referencias.ejemplo.json`).


## Resultados actuales (21-dic-2026)

| Conjunto | Resultado |
|---|---|
| Pruebas del módulo contable (`node --test contable/tests/*.test.mjs`) | **135 / 135** (sintéticas: 87 de la fase anterior + 38 de preintegración + 10 de BLK/contrato/validador) |
| Pruebas del agente bursátil (`npm test`, copia limpia de la rama) | **40 / 40** |
| Ficheros modificados respecto a `main` fuera de `contable/**` | solo `.github/workflows/contable.yml` |
| Validación con datos reales (33 empresas, Actions) | **0 bloqueantes**, 619 chequeos, 7 avisos, 14 limitaciones; 33/33 informes generados |
| Simulación del universo completo (540 empresas, Actions) | **0 bloqueantes**, 9.848 chequeos, 158 avisos, 180 limitaciones; `validar` = 0, `validar-real` = 0; 1 empresa sin datos (REE.MC) |

**Muestra de validación real** (SEC + Yahoo para EE. UU.; Yahoo para España): inicial AAPL MSFT JNJ KO JPM NEE SAN.MC BBVA.MC ITX.MC IBE.MC TEF.MC REP.MC; ampliación NVDA (tecnología), CAT (industria, arrendamiento a terceros), PG y HD y WMT (consumo, arrendamientos, patrimonio negativo/minoritarios), PFE (salud, intangibles y deuda), XOM (energía, cambio de CIK), DUK (utilities), T (arrendamientos, minoritarios, deuda), BAC (banco), MET (seguros), SPG (inmobiliario, participaciones rescatables), CABK.MC, ACS.MC, IAG.MC (IBEX con Yahoo).

**Hallazgos de la ampliación**: dos falsos bloqueantes del propio validador (SPG, PFE) y cuatro errores reales del agente (MET ingresos parciales, SPG patrimonio temporal, AT&T patrimonio, CAT deuda), todos corregidos con prueba de no regresión y sin tocar tolerancias; ver `LIMITACIONES.md`. Antes de las correcciones, la validación real de la ampliación fallaba con 3 chequeos bloqueantes (SPG y PFE); ahora no hay ninguno y ninguna tolerancia se ha relajado.

## Job `simulacion-diaria` (solo en pull requests)

Reproduce, sin token de escritura y sin publicar, la secuencia del primer trabajo programado: descarga del universo completo sin datos previos, `validar`, `validar-real` y `cobertura`. Falla si `validar` o `validar-real` devolverían un código distinto de 0, que es exactamente lo que impediría publicar tras la fusión. Resultado actual: 540 empresas procesadas en ~14 min, `validar` correcto, **1 bloqueante (BLK)**; la primera simulación tenía 6, cinco de ellos corregidos (ver `LIMITACIONES.md`).

## Pruebas de BLK (`blk-temporal.test.mjs`, sintéticas)

El XML es una instancia sintética con la estructura real de BLK (cifras reales del balance presentado). Cubren: el balance sin temporal sigue DESCUADRADO al 3,19 % (la tolerancia no se relaja); extracción solo de hechos de una dimensión y del instante pedido; la suma cierra el balance con trazabilidad; variante de dimensión del 10-K; sin peticiones si el balance ya cuadra o ya hay temporal; si el valor hallado no cierra la identidad no se usa; fallo de red o ausencia de hechos sin inventar nada; el contrato rechaza una suma que no coincida con sus componentes; `validar-real` trata un informe inválido como bloqueante (código 1) y un fallo de red como no concluyente (código 2).

**Qué NO demuestran:** que BLK cuadre en datos reales; eso lo demuestran la validación real y la simulación de arriba.

## Pruebas de preintegración (`preintegracion.test.mjs`)

- Actualidad: frecuencia trimestral/semestral/anual, 351-353 días con y sin trimestre reciente, retraso respecto del calendario, sin periodos.
- Aptitud: IBEX solo con Yahoo nunca apto (con cobertura total), SEC coherente apta, descuadre o margen imposible → no apta, manipulación del indicador rechazada por el contrato y por el validador (bloqueante), `ratios: null` y `getContableParaDecision` fail-closed (también con informe caducado o sin indicador).
- Hallazgos reales: SPG, PFE (caja derivada), CAT, MET, AT&T, plausibilidad de márgenes.


## Modo Shadow (22-dic-2026)

- Pruebas sintéticas: 157 del agente contable (22 de shadow y de interfaz) y 40 del agente bursátil, estas últimas ejecutadas en una copia SIN `contable/` ni `.github/` (el agente funciona igual sin el módulo).
- Simulación del universo (542 valores): shadow no modifica `site/analyses.json`, `data/fundamentals.json` ni `data/state.json` (hash antes y después), `validar-shadow` devuelve 0 y el diagnóstico `DIAGNOSTICO-CUESTIONA` detalla las causas.
- Las pruebas sintéticas demuestran las reglas y el aislamiento; **no** demuestran que lo contable mejore las tesis.


## Integración activa (25-dic-2026)

- **Agente bursátil (`tests/contable-integracion.test.mjs`, 12)**: sin carpeta de señales el análisis es idéntico y sin rastro; señales ilegibles/de otro valor/de formato extraño se ignoran; proporcionalidad (confianza, calidad, topes, 25 % por señal); revisión sin puntos; no apto/caducado/obsoleto/calidad insuficiente no influyen ni penalizan; contraste de cifras; reglas de confianza; carteras (control sin contabilidad, perfiles distintos); validación del mandato; separación de responsabilidades (el puente solo lee, solo `analysis.js` lo usa). No importan nada de `contable/`.
- **Agente contable (`senales.test.mjs`, 9)**: señales con evidencia completa, fail-closed, revisiones, contrato, ejecución que purga y falla en cerrado, lote vacío no es éxito, shadow parte del original (sin circularidad), contrato entre ambos agentes y aislamiento de imports.
- **Interfaz (`shadow-ui.test.mjs`)**: sección integrada (escape, estados sin influencia) y carrera entre fichas con la función real extraída de la página.
- **CI (`simulacion-diaria`)**: genera señales del universo, el agente bursátil analiza los 542 valores con y sin contabilidad (`integracion-universo.mjs`) y falla si algún valor sin informe apto cambia, si algún ajuste excede los topes, si `integracion.original` no coincide con el análisis sin contabilidad o si no se analiza ninguna empresa.
