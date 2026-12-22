# Integración con el agente bursátil

## Estado actual: modo Shadow (experimental), sin influencia en decisiones

El agente contable sigue **sin estar conectado a las decisiones**. Lo único activo es la capa Shadow (`SHADOW.md`): lee el análisis original publicado por el agente bursátil, genera una comparación con el informe contable y la guarda en `contable-datos/shadow/`; la ficha del valor puede mostrarla en una sección colapsada «Análisis contable complementario (experimental)». No se ha modificado ningún `.js` ni JSON de configuración de la raíz (la huella del experimento no cambia).

### Cuándo tendría sentido pasar de Shadow a integración directa
Solo si se cumplen **todas** estas condiciones, evaluadas con `shadow/indice.json` e `historial/` tras al menos un ciclo completo del experimento (2027) y decididas por el usuario:
1. **Fiabilidad de datos**: ≥ 3 meses de ejecuciones diarias sin bloqueantes; cobertura de informes aptos suficiente en el universo que se invierte (hoy el IBEX no es apto: sin fuente oficial no habría información para esos valores); ratios bancarios resueltos si se invierte en financieras.
2. **Valor demostrado**: los «posibles errores del original» revisados a mano resultan ser errores reales con frecuencia apreciable, y/o las señales «cuestiona» preceden de forma medible a malos resultados (o las «refuerza» a buenos) con una muestra suficiente y frente a un grupo de control, no por anécdotas.
3. **Estabilidad del contrato**: sin cambios de esquema ni de umbrales durante el periodo de evaluación; los umbrales y tolerancias se fijan antes de mirar los resultados.
4. **Reversibilidad**: la integración entra detrás de un interruptor (apagado por defecto), con la primera fase limitada a *vetar o rebajar* (nunca a elegir ni a aumentar posiciones) y con pruebas de no regresión con el módulo ausente.
5. **Fecha**: no antes del cierre del experimento (31-dic-2027 según el protocolo) o con un nuevo experimento declarado, para no contaminar el actual.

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
