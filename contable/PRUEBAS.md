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


## Resultados actuales (18-dic-2026)

| Conjunto | Resultado |
|---|---|
| Pruebas del módulo contable (`node --test contable/tests/*.test.mjs`) | **125 / 125** (87 de la fase anterior + 38 nuevas de preintegración) |
| Pruebas del agente bursátil (`npm test`, copia limpia de la rama) | **40 / 40** |
| Ficheros modificados respecto a `main` fuera de `contable/**` | solo `.github/workflows/contable.yml` |
| Validación con datos reales | **33 empresas (las 27 anteriores + 6 señaladas por la simulación), 1 bloqueante abierto: BLK** (balance de BlackRock sin explicar; ver `LIMITACIONES.md`) |

**Muestra de validación real** (SEC + Yahoo para EE. UU.; Yahoo para España): inicial AAPL MSFT JNJ KO JPM NEE SAN.MC BBVA.MC ITX.MC IBE.MC TEF.MC REP.MC; ampliación NVDA (tecnología), CAT (industria, arrendamiento a terceros), PG y HD y WMT (consumo, arrendamientos, patrimonio negativo/minoritarios), PFE (salud, intangibles y deuda), XOM (energía, cambio de CIK), DUK (utilities), T (arrendamientos, minoritarios, deuda), BAC (banco), MET (seguros), SPG (inmobiliario, participaciones rescatables), CABK.MC, ACS.MC, IAG.MC (IBEX con Yahoo).

**Hallazgos de la ampliación**: dos falsos bloqueantes del propio validador (SPG, PFE) y cuatro errores reales del agente (MET ingresos parciales, SPG patrimonio temporal, AT&T patrimonio, CAT deuda), todos corregidos con prueba de no regresión y sin tocar tolerancias; ver `LIMITACIONES.md`. Antes de las correcciones, la validación real de las 27 empresas fallaba con 3 chequeos bloqueantes (SPG y PFE); ahora no hay ninguno y ninguna tolerancia se ha relajado.

## Job `simulacion-diaria` (solo en pull requests)

Reproduce, sin token de escritura y sin publicar, la secuencia del primer trabajo programado: descarga del universo completo sin datos previos, `validar`, `validar-real` y `cobertura`. Falla si `validar` o `validar-real` devolverían un código distinto de 0, que es exactamente lo que impediría publicar tras la fusión. Resultado actual: 540 empresas procesadas en ~14 min, `validar` correcto, **1 bloqueante (BLK)**; la primera simulación tenía 6, cinco de ellos corregidos (ver `LIMITACIONES.md`).

## Pruebas de preintegración (`preintegracion.test.mjs`)

- Actualidad: frecuencia trimestral/semestral/anual, 351-353 días con y sin trimestre reciente, retraso respecto del calendario, sin periodos.
- Aptitud: IBEX solo con Yahoo nunca apto (con cobertura total), SEC coherente apta, descuadre o margen imposible → no apta, manipulación del indicador rechazada por el contrato y por el validador (bloqueante), `ratios: null` y `getContableParaDecision` fail-closed (también con informe caducado o sin indicador).
- Hallazgos reales: SPG, PFE (caja derivada), CAT, MET, AT&T, plausibilidad de márgenes.
