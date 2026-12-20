# Integración con el agente bursátil (NO aplicada)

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
