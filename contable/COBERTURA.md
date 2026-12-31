# Cobertura del agente contable

## Qué se cubre
Todas las empresas del universo del agente bursátil (`universe.json`) **excepto el IBEX 35**. Cada una tiene una entrada identificable en `cobertura/registro.json` (rama `contable-datos`), con informe legible en `cobertura/INFORME.md`.
Se genera con `node contable/cli.js cobertura-registro` y se valida con `validar-cobertura`.

## Exclusión del IBEX 35
- **Por qué:** no existe una fuente contable oficial automatizable y fiable (solo Yahoo Finance, proveedor no oficial).
- **Cómo:** `contable/src/universo.js` clasifica cada valor como `elegible`, `excluido` (IBEX 35) o `no_aplica` (referencias, p. ej. SPY). La exclusión se aplica por la etiqueta de mercado **y** por una lista de guarda de los 38 símbolos, de modo que cambiar la etiqueta o el ticker de mercado no libera a un valor. No se excluye por el sufijo `.MC`: las empresas españolas que no son del IBEX reciben el tratamiento ordinario.
- **Efecto:** no se descargan datos, no se generan informes, señales ni shadow, y se **purgan** los restos de ejecuciones anteriores (`purgarExcluidos`). En el registro figuran como `excluido`, no como error de cobertura. Defensa adicional en el puente (`contable-puente.js`, `MERCADOS_SIN_INFLUENCIA_CONTABLE`): aunque existiera un fichero de señales, no se aplica.
- **Prueba:** `contable/tests/cobertura.test.mjs`, `tests/cobertura-contable.test.mjs` (incluye la coincidencia entre ambas listas y que la lista de guarda cubre todo el IBEX del universo).

## Estados contables del registro
`verificado` (apto, vigente, fuente oficial verificada) · `no_apto` (hay fuente oficial pero no cumple los requisitos) · `caducado` (apto pero vencido) · `proveedor` (solo Yahoo: nunca oficial) · `ausente` (sin informe) · `no_aplica` (referencia) · `excluido` (IBEX 35).
Cada entrada guarda: fuente (oficial/proveedor), documento (formulario, número de registro y URL de EDGAR), fecha de publicación, periodo, fecha de extracción, moneda, calidad, cifras por estado (`verificado`, `proveedor`, `calculado`, `estimado`, `ausente`), cifras ausentes/estimadas y el motivo si no se integra.

## Cuatro coberturas distintas
| Cobertura | Significado |
|---|---|
| Administrativa | existe la ficha (100 % por construcción; **no** implica datos) |
| Documental | hay un documento oficial identificable (SEC: formulario + accession) |
| Verificable | cifras respaldadas por fuente oficial verificada |
| De integración | informe apto y vigente que puede influir en el análisis (con los límites del mandato) |

## Fuentes por mercado
- **S&P 500:** SEC EDGAR (companyfacts XBRL, 10-K/10-Q), complementada con Yahoo como proveedor no oficial. Caché por TTL (SEC 7 días, Yahoo 5), límite de peticiones (SEC y Yahoo), `SEC_USER_AGENT`.
- **España/Europa fuera del IBEX (ESEF/CNMV/IR):** **no hay conectores implementados** porque el universo actual no contiene empresas de ese tipo. Si se añadieran, quedarían como `proveedor` o `ausente` (nunca verificadas) hasta construir el conector oficial. No se inventa cobertura.

## Reglas que no se han tocado
Los requisitos de aptitud, vigencia (14 días desde la fuente más antigua), frescura de señales y los límites de influencia del mandato no se han relajado. La ausencia de datos nunca es una señal. Esta tarea no modifica carteras, posiciones, pesos ni parámetros de riesgo.

## Correcciones de datos de esta tarea
- Una caché de Yahoo del repositorio más antigua que su TTL ya no se reutiliza (arrastraba su fecha vieja y los informes caducaban).
- Respaldo del mapa ticker→CIK con `company_tickers_exchange.json` (AES, TECH, KVUE no figuraban).
- Fallo de normalización de la SEC (SYY) tratado como error de esa empresa, sin romper el resto.
