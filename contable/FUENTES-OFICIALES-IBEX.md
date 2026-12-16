# Fuentes oficiales para el IBEX 35: estudio y solución técnica propuesta

**Estado actual (verificado en la validación real):** las seis empresas del IBEX analizadas (SAN, BBVA, ITX, IBE, TEF, REP) usan **solo Yahoo Finance** (proveedor no oficial). Por diseño, esos datos tienen estado `proveedor` y **nunca** `verificado`: el contrato del informe (`validarInforme`) rechaza un dato con `fuente: 'yahoo'` y `estado: 'verificado'`, y hay una prueba que lo comprueba. La dimensión «fuente» de la calidad queda en `baja` mientras no haya fuente oficial.

## Orden de prioridad pedido y qué es realista

| Prioridad | Fuente | Qué aporta | Viabilidad |
|---|---|---|---|
| 1 | Informes financieros publicados por la propia compañía | Cifras oficiales completas (incluye ratios bancarios: CET1, morosidad, coste del riesgo…, y APM como EBITDA o deuda neta según la empresa) | Alta calidad, **baja automatización**: PDF/HTML distintos en cada empresa; extraerlos de forma fiable exige mantenimiento por empresa |
| 2 | CNMV (informe financiero anual y semestral registrados) | Fuente regulatoria única y estable donde cada emisor deposita su informe financiero anual | Buena como **localizador** del documento oficial; la CNMV sirve el informe, no una API de cifras |
| 3 | ESEF (Formato Electrónico Único Europeo) | Estados financieros consolidados IFRS etiquetados en **iXBRL** dentro del XHTML del informe anual, con la taxonomía ESEF (Reglamento Delegado UE 2019/815; ESMA describe que los consolidados IFRS van etiquetados con la taxonomía ESEF) | **La mejor vía técnica**: es estructurado, oficial y común a todas las empresas |
| 4 | Yahoo Finance | Cobertura inmediata y homogénea | Ya integrado, **siempre secundario y marcado como proveedor** |

## Diseño propuesto (por fases, sin dependencias de pago)

**Fase 1 — localizar.** Para cada empresa del IBEX, guardar en un fichero de configuración (`contable/fuentes/ibex-oficial.json`) el identificador del emisor (LEI/ISIN) y, cuando exista, la URL del paquete ESEF del último ejercicio. Los paquetes ESEF se pueden obtener (a) de la sección de información regulada de la CNMV y de la web de relación con inversores de cada empresa, y (b) de repositorios públicos de filings ESEF como `filings.xbrl.org` (XBRL International), que publica los informes ESEF con un índice consultable por país y entidad. **No he podido verificar desde este entorno** ni el contenido ni la estabilidad de esos accesos (el entorno solo alcanza una lista corta de dominios), así que la fase 1 debe comprobarse primero con una descarga real en GitHub Actions, igual que se hizo con SEC y Yahoo.

**Fase 2 — leer.** Un parser puro `normalizarEsef(htmlOZip)` que extrae los hechos iXBRL (`ix:nonFraction`) de los estados consolidados y los mapea a los conceptos canónicos con una tabla `ESEF_TAGS` (equivalente a `TAGS` de la SEC: `ifrs-full:Revenue`, `ifrs-full:ProfitLoss`, `ifrs-full:EquityAttributableToOwnersOfParent`, `ifrs-full:NoncontrollingInterests`, `ifrs-full:Assets`, `ifrs-full:Liabilities`, `ifrs-full:CurrentBorrowings`/`NoncurrentBorrowings`, `ifrs-full:CashAndCashEquivalents`, etc.). Cada dato saldría con `estado: 'verificado'`, `fuente: 'esef'`, etiqueta y fecha, igual que la SEC. Es el mismo patrón que `sec.js`, sin librerías de pago (basta un analizador XML/HTML).

**Fase 3 — fusionar.** `fusion.js` ya prioriza la fuente oficial y deja a Yahoo como contraste (`referenciasExternas`). Añadir `esef` como fuente oficial para el mercado IBEX no cambia el motor: solo hay que registrarla en `fuentes` con `tipo: 'oficial'`.

**Fase 4 — ratios bancarios.** CET1, morosidad, cobertura de dudosos, coste del riesgo, margen de intereses y loan-to-deposit **no están en los estados primarios ESEF** de forma homogénea (son informes de Pilar 3 / medidas alternativas de rendimiento). Hasta tener una fuente oficial estructurada, aparecen como `ausente` con el motivo «no disponible» (ya implementado en el perfil financiero). No se estiman.

## Reglas que el sistema ya cumple hoy

- Un dato solo de Yahoo es `proveedor` y la calidad de fuente no sube por tener muchos campos.
- La calidad global es el peor de cobertura, fuente, consistencia y actualidad.
- Cuando exista un dato oficial, el de Yahoo se conserva como referencia externa y la diferencia se documenta.

## Limitaciones de esta propuesta

- No se ha implementado la lectura de ESEF en esta fase (no era obligatorio y no se puede validar sin descarga real).
- Las definiciones de los APM (EBITDA, deuda neta) de cada compañía no son homogéneas: aunque haya dato oficial, el cálculo del agente seguirá usando una definición única y documentada, y las diferencias con el APM publicado se reportarán como referencia, no se ocultarán.
- Antes de fiarse de cualquier cifra ESEF hay que contrastar una muestra manualmente con el informe anual, como se hizo con Santander, BBVA, Microsoft y Apple.
