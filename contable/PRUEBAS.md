# Qué demuestra cada tipo de prueba (y qué NO demuestra)

**Que los tests de código pasen NO significa que los datos financieros sean correctos.** Son cosas distintas y el workflow las separa.

| Tipo | Dónde | Qué comprueba | Qué NO comprueba | Si falla |
|---|---|---|---|---|
| **Estructurales** | `aislamiento.test.mjs`, `validarInforme` (contrato) | Aislamiento respecto al agente bursátil (solo cambian `contable/**` y su workflow), estados válidos, fórmulas documentadas, trazabilidad, ningún dato de Yahoo como «verificado», sin NaN | Que las cifras sean ciertas | Bloquea el job `pruebas` / la publicación |
| **Unitarias** | `calculos`, `fuentes`, `informe`, `narrador`, `actualizar` | Fórmulas, parsers SEC/Yahoo, fusión, anomalías, narrador, orden y TTL de la actualización, con datos sintéticos | Que las fuentes reales devuelvan lo que el parser espera | Bloquea |
| **No regresión** | `correcciones.test.mjs` y los 40 tests del agente bursátil (`npm test`) | Que no reaparezcan los fallos hallados con datos reales (JNJ FCF, NEE/IBE balance con minoritarios, ITX deuda, AAPL caja trazable, bancos `no_aplica`, calidad en cuatro dimensiones) y que el agente bursátil siga igual | Que otros datos reales no tengan problemas nuevos | Bloquea |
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
