# Puesta en marcha y validación con datos reales

## 1. Qué ocurre al abrir la PR (antes de fusionar)

El workflow `Agente contable` se ejecuta con el evento `pull_request` (solo si cambian `contable/**` o el propio workflow):

| Trabajo | Permisos | Secretos | Qué hace |
|---|---|---|---|
| `pruebas` | solo lectura | ninguno | `node --test contable/tests/*.test.mjs` (incluye aislamiento: solo cambian `contable/` y `contable.yml`) y `npm ci && npm test` (las 40 pruebas del agente bursátil). |
| `validacion-real` | solo lectura | opcional `SEC_USER_AGENT` | Descarga **datos reales** de 33 empresas (EE. UU. de varios sectores e IBEX; lista en `contable.yml`), genera los informes en una carpeta temporal, ejecuta `validar-real` y publica el resultado en el **resumen del trabajo** y como artefacto `validacion-real`. **Ya no es tolerante**: los errores de datos/cálculo (severidad *bloqueante*) hacen fallar el job; los fallos de descarga se avisan aparte como «no concluyente» (código 2) y los avisos y limitaciones conocidas se muestran sin bloquear (ver `PRUEBAS.md`). No escribe en ninguna rama y el narrador es el de reglas. |

El trabajo `datos` **no** se ejecuta en pull requests.

## 2. Procedimiento de validación de la primera descarga real

Se puede hacer en Actions (resumen de la PR) o en local (Node ≥ 22 con red): 

```
export SEC_USER_AGENT="Tu nombre tu-correo@ejemplo.com"     # la SEC lo pide
export CONTABLE_DIR=/tmp/contable-real
node contable/cli.js actualizar AAPL MSFT JNJ JPM NEE SAN.MC ITX.MC IBE.MC --forzar
node contable/cli.js cobertura
cp contable/referencias.ejemplo.json referencias.json      # rellenar a mano con cifras de la memoria anual
node contable/cli.js validar-real AAPL MSFT SAN.MC --ref=referencias.json --md=validacion.md
```

`validar-real` recalcula **a mano, con fórmulas independientes** (no reutiliza `calculos.js`) y a partir de los datos originales del informe: margen operativo y neto, crecimiento de ingresos, deuda neta (deuda − caja), ratio corriente, flujo libre (operativo − |capex|), conversión de caja y TTM de ingresos (suma de 4 trimestres contiguos). Además comprueba que los ingresos sean positivos, que el efectivo no sea negativo, que el balance cuadre (±5 %) y que **ninguna métrica ausente / no significativa / no aplicable tenga un valor** (ni cero). Muestra la tabla de cada concepto con estado, fuente, etiqueta XBRL o de Yahoo, fecha de presentación y de obtención.

### Qué revisar a ojo la primera vez (lo que más puede fallar)

1. **Ingresos**: S&P 500, etiqueta usada en la SEC (`Revenues` frente a `RevenueFromContractWithCustomerExcludingAssessedTax`); cifra y signo frente a la 10-K.
2. **Deuda**: comparar `deudaCorriente + deudaLargoPlazo` (SEC) con `TotalDebt` de Yahoo; las diferencias por arrendamientos son esperables y deben aparecer en «discrepancias».
3. **Efectivo**: ¿incluye inversiones a corto plazo? (`efectivoEInversiones`).
4. **Flujo de caja y CAPEX**: signo del CAPEX (Yahoo lo da negativo; se usa su valor absoluto) y flujo libre frente al de la empresa.
5. **TTM**: IBEX con Yahoo suele no tener 4 trimestres contiguos: debe salir «ausente», no una suma parcial.
6. **IBEX**: nombres de conceptos de Yahoo no confirmados (capex, corrientes, inventarios, clientes, acciones…). Los que no existan aparecerán en «Ausentes»; hay que decidir si se ajustan en `fuentes/yahoo.js`.
7. **Financieras (JPM, SAN.MC, BBVA.MC)**: EBITDA, deuda neta, circulante y FCF deben aparecer `no_aplica`.
8. **Trimestres derivados** (`trimestre-por-diferencia`): comprobar el Q4 de una empresa a mano (anual − 9 meses).

Criterio sugerido para dar por buena la fase: 0 chequeos fallidos en las empresas con fuente SEC, cifras de referencia dentro de ±0,5 % (SEC) / ±1 % (Yahoo) en las empresas que compares a mano, y cobertura documentada para el resto.

## 3. Qué ocurrirá al fusionar la PR en `main`

- **No cambia nada** del gestor, carteras, reglas ni de `Comprobar`, `Gestor de cartera`, etc.
- Se activa el disparador programado de `Agente contable`: **cada día a las 04:17 UTC** (05:17 en invierno / 06:17 en verano, hora de Madrid). La primera ejecución programada será la **madrugada siguiente a la fusión**; antes se puede lanzar a mano en Actions → *Agente contable* → *Run workflow* (solo aparece en la lista una vez el fichero esté en `main`).
- Cada ejecución: pasan las pruebas → lee `estado` (solo lectura) y `contable-datos` → actualiza hasta 25 minutos por orden de prioridad (posiciones en cartera, «Atractiva», nunca descargadas, más antiguas; TTL SEC 7 días, Yahoo 5) → valida → guarda.
- **Resultados**: rama **`contable-datos`** (se crea en la primera ejecución; un único commit reescrito, como `estado`): `informes/<SIMBOLO>.json`, `crudos/`, `indice.json`, `ultima-ejecucion.json`. Con unos 540 valores y 25 minutos por pasada, la cobertura completa puede requerir más de una ejecución (se prioriza lo más importante primero).
- **Narrador por reglas** (sin IA) por defecto. Para usar Claude haría falta añadir el secreto `ANTHROPIC_API_KEY` **y** lanzar a mano con la opción `narrar`; los días programados no usan IA.
- Nada lee `contable-datos` todavía: el agente bursátil no está conectado.
- Cómo desactivarlo: deshabilitar el workflow en Actions o borrar `contable.yml`; no deja efectos en el resto del sistema.

## 4. Seguridad del workflow

- `permissions: {}` global; cada trabajo declara lo suyo: `pruebas` y `validacion-real` en solo lectura; solo `datos` tiene `contents: write`.
- `checkout` con `persist-credentials: false`: el token no queda en el repositorio. El token solo está en el entorno del paso que clona (lectura) y del último paso, que hace push a `refs/heads/contable-datos` y a ningún otro sitio. El paso que ejecuta el código del agente y recibe `SEC_USER_AGENT` / `ANTHROPIC_API_KEY` **no** tiene el token.
- Limitación inherente a GitHub: `contents: write` de `GITHUB_TOKEN` es a nivel de repositorio, no de rama. Por eso la garantía de que no se toca `main` es doble: el único `git push` del workflow tiene destino fijo `contable-datos`, y se recomienda activar **protección de rama en `main`** (exigir PR) para que ni este ni otro token pueda escribirla.
- Las entradas manuales se pasan por variables de entorno, no interpoladas en el script. Ningún paso imprime variables de entorno; Actions enmascara los secretos en los logs, y una prueba automática comprueba que ningún fichero generado contiene claves, cookies, crumb ni cabeceras de autenticación.


## 5. Cambios tras la primera validación real (diciembre 2026)

- Flujo libre = flujo operativo − CAPEX material, siempre calculado; el FCF de Yahoo queda como referencia externa con la causa documentada (JNJ: 385 M$ = compras de intangibles).
- Balance: identidad activos = pasivos + patrimonio **total** (atribuible + minoritarios), tolerancia 0,5 % solo por redondeo (NEE y IBE cuadran exacto).
- Deuda: se concilia con sus componentes; si no concilia es `inconsistente` y no alimenta deuda neta ni ratios. Con/sin arrendamientos por separado.
- Caja de la deuda neta: misma fuente que la deuda, con concepto, fuente, etiqueta y definición en `entradas`.
- Banca: indicadores industriales `no_aplica`; ratios bancarios solo con fuente fiable (el resto, «no disponible»).
- Calidad: cuatro dimensiones (cobertura, fuente, consistencia, actualidad); el nivel global es el peor. Yahoo nunca es «verificado».
- Publicación en `contable-datos`: el job `datos` ejecuta `validar` y `validar-real` y no publica si hay bloqueantes.


## 6. Después de fusionar: qué revisar en la primera ejecución diaria y cómo revertir

**Qué ocurre exactamente al fusionar** (comprobado sobre `.github/workflows/contable.yml`):
- Se activa el disparador `schedule` (04:17 UTC) y `workflow_dispatch` en `main`. Las PR que toquen `contable/**` o el workflow siguen ejecutando solo pruebas, validación real y simulación (solo lectura, no publican).
- El único trabajo con escritura es `datos` (`contents: write`; `permissions: {}` global y `contents: read` en los demás). Hace `git clone` con token en un paso de solo lectura y un único `git push --force` con destino fijo `refs/heads/contable-datos`. El paso que ejecuta el código del agente no tiene el token. La rama `estado` solo se lee. Ningún paso escribe en `main` (activar protección de rama en `main` lo hace imposible también para otros tokens).
- Un error **bloqueante** hace fallar `validar` o `validar-real` (código ≠ 0) antes del paso de guardado (`set -e`): no se publica nada y `contable-datos` conserva la publicación anterior. Un error de descarga de alguna empresa no bloquea (se registra en `ultima-ejecucion.json`).
- Efecto sobre el agente bursátil: ninguno. Nada lee `contable-datos`, ni importa `contable/`.

**Lista de comprobación de la primera ejecución** (Actions → «Agente contable» → ejecución programada o lanzada a mano):
1. Los trabajos `Pruebas` y `Actualizar datos contables` en verde.
2. En el paso «Actualizar datos, ratios y anomalías»: la línea JSON de `actualizar` (`procesadas`, `errores`, `sinTiempo`); `todos los informes son válidos`; el `Resumen` de `validar-real` con **0 BLOQUEANTE(S)**. Con ~540 valores y 25 minutos la cobertura puede necesitar varios días: `sinTiempo > 0` es normal al principio.
3. La rama `contable-datos` existe, con un único commit «Datos contables <fecha> UTC», y contiene `informes/`, `indice.json` y `ultima-ejecucion.json`. El conteo de `cobertura` (log) debe mostrar S&P 500 con SEC y el IBEX en `bajo`.
4. `main` y `estado` sin commits nuevos de `contable-bot` (comprobar `git log origin/main` y `origin/estado`).
5. Abrir 3-4 informes (uno SEC, uno IBEX, un banco) y comprobar: IBEX con `aptitudDecisionesInversion.apta = false`; ningún dato de Yahoo «verificado».
6. Si falla por bloqueantes: leer las líneas `✗ BLOQUEANTE` del log (símbolo y chequeo). No se ha publicado nada. Corregir en una PR nueva (no ampliar tolerancias) o, si urge, excluir temporalmente la empresa.

**Cómo revertir la activación** (de menos a más drástico; ninguna deja efectos en el resto del sistema):
1. Actions → «Agente contable» → «Disable workflow» (detiene el disparador programado sin tocar código).
2. Borrar la rama `contable-datos` (solo contiene datos generados).
3. Revertir la fusión con una PR de revert (`git revert -m 1 <commit de fusión>`), que elimina `contable/` y el workflow.


## Qué ocurre con Shadow al fusionar
El trabajo `datos` ejecuta un paso adicional «Shadow» tras generar los informes: lee la rama `estado` (solo lectura), escribe en `contable-datos/shadow/` y, si `validar-shadow` falla, borra esa carpeta antes de guardar. No bloquea la actualización de datos contables. La web carga estos archivos de forma perezosa y los muestra como sección experimental plegada. No hay ninguna clave en el frontend.


## Estado tras la fusión (25-dic-2026)
Fusionado en `main` (PR #1, #2 y #3). Primera ejecución real del workflow «Agente contable» en `main`: 540 informes, 377 aptos (SEC), 540 documentos de señales y 542 de Shadow publicados en `contable-datos`; REE.MC sin datos de Yahoo (conocido). El gestor leyó la rama y publicó análisis con `integracion` en 376 valores aptos. Para forzar una actualización: Actions → «Agente contable» → Run workflow. Para apagar la influencia sin tocar código: `contable.activo: false` en `mandato.json` (la cartera `sin-contable` ya lo tiene).
