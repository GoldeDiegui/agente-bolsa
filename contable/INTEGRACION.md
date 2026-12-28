# Integración con el agente bursátil

## Estado actual: integración activa y fusionada en `main` (25-dic-2026)

El agente bursátil usa la información contable verificada para construir su análisis. Las decisiones siguen siendo exclusivamente suyas.

### Arquitectura y separación de responsabilidades

| Nivel | Qué es | Quién lo produce | Dónde vive |
|---|---|---|---|
| 1. Datos originales | SEC (verificado) y Yahoo (proveedor) | agente contable | `contable-datos/crudos/` |
| 2. Cálculos | ratios, TTM, tendencias, calidad | agente contable (código) | `contable-datos/informes/` |
| 3. Interpretaciones | **señales** (riesgo / fortaleza / revisión) con evidencia trazable | agente contable (`contable/integracion/`) | `contable-datos/integracion/<SIM>.json` |
| 4. Análisis y conclusiones | veredicto, puntuación, confianza, razones | agente bursátil (`analysis.js` vía `contable-puente.js`) | `estado/site/analyses.json` (campo `integracion`) |
| 5. Decisiones | órdenes, pesos, riesgo, carteras | agente bursátil (`rules.js`, `portfolio.js`) | sin cambios de estructura |

- El gestor (`gestor.yml`) **solo lee** la rama `contable-datos` (clon superficial sin credenciales de escritura). Sin la rama o con cualquier fallo, el análisis sale idéntico al original.
- `contable-puente.js` es el único módulo del agente bursátil que conoce las señales; solo lee JSON (no importa código de `contable/`) y solo `analysis.js` lo usa. `rules.js`, `portfolio.js` y `carteras.js` no lo conocen: el agente contable no puede modificar posiciones, órdenes, pesos ni capital.
- El análisis original **no se sobrescribe**: `analysis.integracion.original` guarda veredicto, puntuación y confianza sin contabilidad, y `integracion.integrado` los de después. Shadow compara siempre contra el original.

### Mecanismo de influencia (proporcional, acotado, reversible)

1. **Qué entra**: solo señales de informes *aptos* (fuente oficial verificada, calidad suficiente) y *vigentes*. La ausencia de informe, un informe no apto (todo el IBEX hoy), caducado u obsoleto (> `contable.diasMax` días) no aporta nada **y no penaliza**.
2. **Magnitud base** de cada señal = severidad que ya calculó el agente contable (alta 1, media 0,5); no hay pesos por métrica. Dos reglas sobre la misma realidad cuentan una vez.
3. **Factor de fiabilidad** (lo aplica el agente bursátil): confianza alta 1, media 0,6, baja 0 (se muestra, no puntúa); dato estimado ×0,3; calidad global alto 1, medio 0,75.
4. **Puntos** = magnitud × factor × (tope / 4). Tope total por lado (`contable.puntosMaxRiesgo` / `puntosMaxFortaleza`, 5 por defecto sobre 100) y **ninguna señal aislada supera el 25 % del tope**.
5. **Anomalías contables o de datos** → *revisión* (0 puntos): se muestran, no penalizan automáticamente. La evidencia no verificada en fuente oficial también queda en revisión.
6. **Confianza** (±`contable.confianzaMax`, 0,05): sube solo si ≥ 2 señales verificadas de confianza alta respaldan el sesgo del veredicto, con calidad alta y sin riesgos; baja si lo contradicen o si el margen neto del proveedor difiere > 5 pp del contable de la misma base (últimos 12 meses). Tener más datos no sube la confianza.
7. **Veredicto**: se recalcula con las mismas reglas sobre la puntuación integrada; «Sin datos suficientes» no se altera. Las razones contables (`fuente: 'contable'`) mejoran la tesis pero **no cuentan para abrir una compra** (`posReasons`).
8. **Carteras**: el análisis contable es común; las consecuencias varían por mandato: `prudente` (riesgo 7 / fortaleza 3 puntos) y `agresiva` (3,5 / 5) —hipótesis a evaluar, no resultados—; el resto, 5/5. La cartera **`sin-contable`** (`contable.activo: false`) es el control para medir en 2027 si la integración mejora resultados.
9. **Trazabilidad por decisión**: el motivo de la orden incluye la nota «contabilidad ±N pts (a→b)» cuando influyó, y el diario guarda `contable` (original, ajuste, señales usadas con puntos y verificación, revisiones).
10. **Interruptor y marcha atrás**: `contable.activo: false` en `mandato.json` (o borrar `contable-datos/integracion/`) devuelve el análisis idéntico al original sin tocar nada más. Los resultados históricos no se modifican.

Cada dato de una señal conserva: métrica, valor, unidad, moneda, periodo, fecha de publicación, fuente, fórmula, estado de verificación y confianza (`senales.js`, `evidencia[]`).

### Funcionamiento diario (automático)
1. `contable.yml` (04:17 UTC, y a mano con *Run workflow*): descarga SEC/Yahoo, calcula ratios, tendencias y anomalías, genera informes, **señales** y **Shadow**, valida todo y publica en la rama `contable-datos` (`informes/`, `integracion/`, `shadow/`). Si algo no valida, esa parte no se publica (los errores bloqueantes impiden publicar).
2. `gestor.yml` (cada hora en horario de mercado, minuto 17; y en cada ejecución de datos): clona `contable-datos` en solo lectura, `analysis.js` aplica las señales vigentes (≤ `contable.diasMax` días) y publica `site/analyses.json` con `integracion` (original e integrado). Las carteras (incluida `sin-contable`) deciden con su mandato.
3. Web: la ficha muestra el análisis contable integrado (desde `analyses.json`) y la comparación detallada Shadow (desde `contable-datos`, con aviso si se calculó con otro original).
4. Registro histórico: `integracion.original` en cada análisis, `contable` en el diario de cada operación, `so`/`vo` (puntuación y veredicto originales) en el cuaderno semanal `scorecard`, e historial de 60 comparaciones por valor en `contable-datos/shadow/historial/`.

### Qué NO está resuelto (ver `LIMITACIONES.md`)
No hay evidencia previa de que la integración mejore los resultados; el mecanismo es una hipótesis razonada y acotada. Los umbrales y topes no están calibrados con histórico. El IBEX 35 queda sin influencia contable (solo Yahoo). Los ratios de bancos y aseguradoras no aplican (se declara «no aplica»).

### Condiciones que se recomendaban antes de integrar (el usuario decidió expresamente integrar antes de cumplirlas, el 25-dic-2026, para empezar a acumular datos reales; los parámetros se calibrarán con ellos)
Eran: (1) fiabilidad de datos ≥ 3 meses, (2) valor demostrado en Shadow, (3) contrato estable, (4) interruptor y primera fase limitada a rebajar, (5) fecha no anterior al cierre del experimento. Estado: (1)-(3) y (5) **no se cumplen**; (4) se cumple parcialmente (hay interruptor y topes, pero la influencia también puede sumar). Mitigación: topes bajos, cartera de control y trazabilidad para poder evaluar y revertir.

### Documento histórico: parche que se previó antes de la fase Shadow (NO aplicado)

Estado: el agente contable está desconectado. Nada de esto se ha tocado. **Condiciones antes de conectar**: (1) la primera ejecución real en Actions valida los analizadores; (2) las pruebas de no regresión de abajo pasan; (3) el usuario decide cuándo, **después** de entender que cualquier cambio en `.js` de la raíz o `mandato.json` afecta al hash del experimento de 2027.

## Parche previsto (solo lectura, sin cambiar pesos ni reglas)

1. `server.js` / `site`: exponer `contable/datos/informes/<SIM>.json` (o `getContable(simbolo)` de `contable/src/consulta.js`) en la ficha de cada valor, como bloque informativo «Análisis contable».
2. `agent.js` (contexto del modelo): añadir `resumenCompacto` (`getResumenContable`) al texto que ve el agente al revisar un valor. Solo informativo.
3. `rules.js` (chat): respuestas sobre «cómo están las cuentas de X» leyendo el informe.
4. `analysis.js`: **sin cambios en `analyze()` ni en `mandato.json`**. Un posible componente «calidad contable» solo se estudiará con el agente ya funcionando y fiabilidad validada, y como experimento aparte.

## Plan de no regresión

1. Antes del parche: `FUNDAMENTALS_FILE=… DATA_FILE=… node contable/herramientas/instantanea-regresion.mjs volcar antes.json` con los datos reales de la rama `estado`.
2. Aplicar el parche. Repetir con `despues.json`.
3. `comparar antes.json despues.json` debe decir «Sin diferencias» (mismo `score`, `verdict`, componentes y `redFlags` de los 542 valores).
4. `npm test` (40 pruebas existentes) en verde y `node --test contable/tests/*.test.mjs` en verde.
5. Una pasada `node cycle.js datos` en una copia con `NO_SIMULATION=1`: carteras e historiales byte a byte iguales (comparar `state.json`).
6. Si el cambio se hace antes del 31-dic-2026, recalibrar y revisar `experimento.json`/hashes; si después, queda registrado como cambio en el experimento.


> Al integrar, usar `resumenCompacto().dimensiones` y no solo `nivelDatos`: «muchos datos» (cobertura) no es «datos fiables» (fuente/consistencia). El IBEX 35 seguirá con calidad de fuente `baja` hasta integrar fuentes oficiales.


## Contrato de consumo (aptitud para decisiones de inversión)

Ningún consumidor debe usar cifras de un informe sin comprobar su aptitud. El camino seguro es `getContableParaDecision(simbolo)` (`src/consulta.js`): devuelve `{ apto: true, resumen }` solo si el informe es `apta` **y** vigente; en cualquier otro caso `{ apto: false, motivos }` sin cifras. Con `getResumenContable` / `resumenCompacto`, un informe no apto devuelve `ratios: null` (las cifras quedan en `ratiosSoloReferenciaNoVerificados`, solo informativas) y `aptoDecisionesInversion: false`, `informacionContableVerificada: false`, `motivosNoApto` y `aviso`. Los informes sin ese indicador (antiguos o manipulados) se tratan como no aptos.

Hoy son aptas las empresas con fuente SEC y calidad suficiente; **ninguna empresa del IBEX 35 lo es** (solo Yahoo). Una integración futura debe tratar `no_apta` como «sin información contable verificada», no como «sin problemas».

Estado: NO conectado. Esta PR no modifica el agente bursátil, `mandato.json`, `analysis.js`, `agent.js`, `rules.js`, pesos, carteras ni historiales.
