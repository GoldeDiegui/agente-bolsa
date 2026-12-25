# Limitaciones del agente contable (actualizado el 18-dic-2026)

1. **Validación con datos reales acotada.** Se ha validado con 33 empresas (12 iniciales + 21 añadidas el 18-20-dic-2026; ver `PRUEBAS.md`) y se simula el trabajo diario con todo el universo en la PR. Pasar esa validación demuestra coherencia interna y contraste SEC/Yahoo, no que las cifras coincidan con la memoria anual: solo se han contrastado a mano unas pocas (Santander, BBVA, Microsoft, Apple y las cifras recalculadas de la lista de `PRUEBAS.md`).
2. **IBEX 35 solo con Yahoo** (proveedor, sin contrastar). Los informes llevan nivel de datos «bajo» salvo cobertura alta y se indica «sin fuente oficial». Yahoo suele dar 4-5 ejercicios y pocos trimestres; muchas empresas españolas publican semestralmente, por lo que el TTM de cuatro trimestres a menudo no estará disponible. Fuentes oficiales (ESEF/CNMV, filings.xbrl.org) quedan para una fase posterior; el contrato de datos ya admite una fuente nueva en `fuentes/` y `fusion.js`.
3. **S&P 500**: la SEC cubre empresas con formularios 10-K/10-Q/20-F/40-F y etiquetas `us-gaap`. Empresas con `ifrs-full` o etiquetas a medida tendrán datos parciales y se completarán con Yahoo.
4. **Deuda**: Yahoo incluye arrendamientos; la suma de etiquetas de la SEC, no. No se mezclan en un mismo periodo.
5. **Perfiles sectoriales**: financieras no tienen EBITDA, deuda neta, circulante, FCF ni ROIC (se marcan `no_aplica`); inmobiliarias y utilities usan umbrales más laxos. La clasificación sale del sector de `universe.json`.
6. **Impuestos**: si la tasa efectiva no es utilizable, el ROIC usa la tasa legal (21 % EE. UU., 25 % España) y se marca `estimado` con su supuesto.
7. **No se evalúa** (se declara en cada informe): opinión del auditor, cambios de criterio contable, dilución potencial (opciones, convertibles), operaciones extraordinarias no reflejadas en cifras.
8. **Reexpresiones**: se detectan por diferencias entre versiones presentadas en la SEC; en Yahoo no hay historial de versiones.
9. **Sesgos de definición**: «proveedor» no es «verificado»; las cifras pueden diferir de la memoria anual por definiciones del proveedor.
10. **Hueco en el detector del experimento**: `experimento.js` solo calcula hashes de los `*.js` de la raíz, no de subcarpetas; `contable/` queda fuera por construcción y esa propiedad **no se usa como atajo**: la integración futura sí modificará archivos hasheados y deberá hacerse con el congelado en cuenta.


## Limitaciones conocidas tras la corrección (diciembre 2026)

- **IBEX 35 solo con Yahoo**: ningún dato es oficial verificado; la calidad de fuente es `baja`. Propuesta técnica en `FUENTES-OFICIALES-IBEX.md` (ESEF/CNMV), no implementada.
- **Ratios bancarios** (CET1, morosidad, cobertura de dudosos, coste del riesgo, margen de intereses, loan-to-deposit, ROTE): no disponibles en las fuentes automáticas. Solo se calculan TBVPS (proveedor) y cost/income (solo con cifras oficiales SEC).
- **CAPEX de Yahoo** = inmovilizado + intangibles; el agente resta los intangibles de la misma fuente (comprobado con JNJ, ITX, IBE). Si el proveedor no informa intangibles, el CAPEX puede incluirlos. `PurchaseOfPPE` no sirve como base: en NEE es solo una parte.
- **Deuda SEC**: se suma `DebtCurrent` (o parte corriente + papel comercial) + largo plazo, sin arrendamientos. Las etiquetas «…AndCapitalLeaseObligations» (KO) incluyen arrendamientos financieros. La deuda se contrasta con el total de Yahoo como referencia: NEE difiere un 0,64 % (aviso, causa no identificada).
- **Definición de caja**: KO — Yahoo (15.806) incluye valores negociables que `CashCashEquivalentsAndShortTermInvestments` de la SEC (13.872) no incluye. El agente usa la SEC y lo declara.
- **FCF con fuentes mezcladas**: NEE (flujo operativo SEC, CAPEX Yahoo porque la SEC no tiene la etiqueta estándar); queda marcado como mezcla.
- **TEF**: Yahoo no devuelve flujo operativo ni CAPEX en la serie usada; FCF y conversión de caja ausentes. TTM de TEF/ITX no disponible (trimestres irregulares).
- Un dato «verificado» solo prueba que viene de la SEC tal como se presentó; no sustituye la lectura del informe anual.


## Estado tras la ampliación de la muestra (33 empresas, diciembre 2026)

**Protección técnica del IBEX 35 (y de cualquier empresa sin fuente oficial).** Cada informe lleva `calidadDatos.aptitudDecisionesInversion` (`apta` / `no_apta`, con motivos y aviso). Solo es `apta` con fuente oficial (SEC) presente, fuente de calidad `alta` y consistencia, actualidad y cobertura no bajas. El contrato (`validarInforme`) rechaza un informe sin fuente oficial marcado como apto, un dato que no sea de la SEC marcado como «verificado» y una aptitud que no coincida con la recalculada desde las dimensiones. `resumenCompacto` devuelve `ratios: null` si no es apto (las cifras van aparte en `ratiosSoloReferenciaNoVerificados`) y `getContableParaDecision` no devuelve ninguna cifra si el informe no es apto o está caducado. Los 9 valores del IBEX analizados salen `no_apta`.

**Actualidad.** Antes se medía solo el último ejercicio anual (≤400 días = «alta»), de modo que 351-353 días salían «alta» sin mirar los trimestres ni la frecuencia de la empresa. Ahora se toma el periodo más reciente (anual o trimestral), se detecta la frecuencia (trimestral/semestral/anual) por la separación entre periodos y se compara con ciclo + retraso de publicación (151 / 272 / 485 días). Un dato de más de 300 días nunca es «alta» y un último anual de más de 485 días rebaja el nivel. Las 33 empresas de la muestra salen «alta» porque todas tienen un trimestre de 47-82 días, no por el anual de 320-354 días. Una empresa con solo datos anuales de ~350 días saldría «media». Frecuencia semestral: no hay en la muestra empresas del IBEX con datos semestrales de Yahoo; está cubierta solo por pruebas sintéticas.

**Errores hallados con la muestra ampliada y corregidos** (ninguno lo detectaban las pruebas sintéticas):
- MET: la SEC devuelve a la vez «ingresos de contratos con clientes» (2.436 M$, una parte) y `Revenues` (77.084 M$). Se tomaba la primera y salían márgenes del 252 %. Ahora, entre esas dos etiquetas, gana la mayor, y un margen operativo >100 % hunde la consistencia (informe no apto). Efecto colateral: en WMT los ingresos pasan de 706.413 (ventas netas) a 713.163 M$ (ingresos totales con cuotas de socios).
- SPG: balance descuadrado 233 M$ = patrimonio temporal (participaciones rescatables); ahora forma parte de la identidad (tolerancia sin cambios, 0,5 %).
- T (AT&T): la SEC solo da el patrimonio total; el atribuible se deriva (total − minoritarios, 110.533 M$) y el ROE pasa de 17,9 % a 20,4 %.
- CAT: se sumaban dos veces los préstamos a corto plazo cuando el corriente venía de Yahoo (la conciliación lo detectó y dejó la deuda `inconsistente`; no llegó a falsear ratios).
- Dos falsos bloqueantes del validador (perfil inmobiliario sin ratio corriente; caja derivada de PFE no trazada contra los derivados): corregidos sin relajar ninguna tolerancia.

**Limitaciones nuevas, no resueltas:**
- **XOM** cambió de registrante: el ticker apunta a un CIK nuevo sin ejercicios anuales en la SEC (`ultimo10K` vacío); los anuales proceden de Yahoo y el informe es `no_apta`. Habría que enlazar el CIK anterior.
- **CAT**: el FCF SEC (8.918 M$) supera en 1.465 M$ (16 %) al de Yahoo (7.453). Causa probable, no confirmada: el CAPEX de la SEC excluye los equipos cedidos en arrendamiento a terceros. Queda como aviso.
- **WMT**: la deuda financiera SEC (41.220 M$) es un 63 % inferior al total de Yahoo (67.095 M$). Yahoo incluye arrendamientos; la SEC informa 6.761 M$ de arrendamientos financieros y el resto no está conciliado. Aviso. WMT no tiene etiqueta de arrendamientos en el modelo.
- **PFE**: deuda SEC 1,29 % superior a Yahoo (causa no identificada) y caja SEC 10.325 frente a 13.596 M$ de Yahoo (definición de inversiones). Avisos.
- **SPG**: el ROE (132 %) y el margen neto (84 %) reflejan un beneficio con ganancias no recurrentes sobre un patrimonio pequeño; no son representativos y el agente no los marca todavía.
- **BAC / bancos**: los ingresos de la SEC y los de Yahoo difieren hasta un 9 % por la definición (ingresos netos de intereses o no).
- **Seguros** (MET): el cost/income no se calcula (sin etiqueta equivalente) y los ratios de solvencia no existen en la fuente.
- **Ratios bancarios** (CET1, ROTE, morosidad, cobertura de dudosos, coste del riesgo, margen de intereses, loan-to-deposit): siguen sin disponer de fuente automática.
- **TTM y FCF**: TEF no tiene flujo operativo ni CAPEX en Yahoo (FCF ausente); NEE mezcla fuentes en el FCF; el TTM del IBEX puede faltar si los trimestres no son contiguos.


## Simulación del trabajo diario con el universo completo (20-dic-2026)

La PR ejecuta, solo con permisos de lectura, la secuencia del primer trabajo programado con las **540 empresas** (primera ejecución, sin datos previos): se descargan y procesan las 540 en unos 14 minutos (1 error de descarga) y `validar` da «todos los informes son válidos». La primera simulación encontró **6 bloqueantes en 540 empresas (1,1 %)**, todos en la identidad del balance, que con el criterio de «un bloqueante impide publicar» habrían detenido la publicación diaria completa. Los seis están resueltos:

| Empresa | Causa confirmada | Corrección |
|---|---|---|
| A (Agilent) | la SEC da un patrimonio total de −226 M$ frente a un atribuible de 6.741 M$ (implicaría minoritarios negativos) | un total inferior al atribuible se descarta y se declara (`nota` en el balance) |
| EBAY | activos y pasivos SEC (balance reexpresado) con el patrimonio total de Yahoo (original) | la identidad solo es definitiva con todos los términos de la misma fuente; con fuentes mezcladas es «no concluyente» (aviso) |
| MCK, OMC | participaciones rescatables (943 y 363 M$) en etiquetas `RedeemableNoncontrollingInterestEquity…` no recogidas | etiquetas añadidas al patrimonio temporal |
| SBAC | el patrimonio total de Yahoo ya incluye lo rescatable; se sumaba otra vez el de la SEC | misma norma de una sola fuente |
| **BLK** | los 5.427 M$ de diferencia son **patrimonio temporal** (participaciones rescatables): 2.636 M$ (consolidated sponsored investment products) + 2.791 M$ (SubCo), publicados en el balance como hechos **con dimensión**, que la API `companyfacts` de la SEC no incluye. Demostrado con el balance presentado (pasivos 108.456 + temporal 5.427 + permanente 56.115 = activos 169.998) y con la instancia XBRL del filing (etiqueta `TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests`). No era cambio de CIK (2012383 en todos los periodos), ni etiqueta propia, ni mezcla de fuentes | si la identidad de la SEC no cuadra y falta el patrimonio temporal, se lee la instancia XBRL del filing y se suman los hechos dimensionales publicados; solo se acepta si con ellos el balance cuadra en la tolerancia general (0,5 %, sin cambios). Trazabilidad: etiqueta, dimensiones, accession, archivo, periodo y componentes |

Tras las correcciones, la simulación del universo completo da **0 bloqueantes en 540 informes** (9.848 chequeos, 158 avisos, 180 limitaciones conocidas; `validar` y `validar-real` con código 0) y la validación real de 33 empresas, **0 bloqueantes** (619 chequeos, 7 avisos, 14 limitaciones). No se ha implementado cuarentena ni lista de excepciones. **Límites de la corrección de BLK:** solo actúa cuando la identidad ya falla y la fuente es la SEC; depende de que el filing publique una instancia XBRL con hechos de una sola dimensión que partan el total; una empresa con patrimonio temporal con varias dimensiones o con etiqueta propia seguiría fallando de forma visible (bloqueante) en lugar de ajustarse. Las consultas al filing solo ocurren para balances que no cuadran (máx. 4 por empresa y descarga).

**Hallazgo de control corregido durante este trabajo:** un informe rechazado por el contrato de datos (`informe no válido`) se trataba en `validar-real` como «fallo de descarga» (código 2, no concluyente), de modo que una validación podía salir en verde sin el informe de la empresa. Ahora es un bloqueante (código 1).

Otras limitaciones vistas en la simulación: 1 empresa sin datos (REE.MC: Yahoo no tiene cuentas; infraestructura/disponibilidad, no de datos), 158 avisos (diferencias de deuda y FCF frente a Yahoo con causa no identificada, mezclas de fuentes declaradas) y 180 limitaciones conocidas. 72 empresas del S&P 500 con SEC salen de calidad «baja» y 4 solo con Yahoo; ver el detalle en el informe de la simulación.


## Limitaciones del modo Shadow

- **Base temporal distinta:** el proveedor publica el último trimestre o 12 meses; la contabilidad, el ejercicio cerrado. Solo el margen neto (TTM) es comparable; ROE, margen operativo y crecimientos son contexto.
- Las tolerancias (2 / 5 pp) no están calibradas con histórico.
- Solo hay unas pocas reglas cualitativas (`RECLAMOS`) que leen por expresión regular el texto de las razones del original: un cambio de redacción en el agente bursátil las inutiliza sin avisar (se vería como menos confirmaciones).
- El original usa pocos ratios (sin flujo de caja ni deuda neta), así que la mayoría de riesgos contables cuentan como «adicionales»: un «cuestiona» es una señal a revisar, no un error del original.
- IBEX 35 no es apto (datos solo de Yahoo): sin cifras en la comparación.
- No hay todavía evidencia de que la información contable mejore las tesis: solo puede medirse con tiempo y resultados reales.
- La capa lee la rama `estado` y escribe solo en `contable-datos/shadow/`; si el agente bursátil cambia el formato de `analyses.json`, shadow deja de comparar (fail-closed).


## Limitaciones de la integración activa

- **Sin validación previa del efecto**: la influencia (±5 puntos, ±0,05 de confianza) es una hipótesis acotada; la cartera `sin-contable` permitirá medirla en 2027. Los perfiles de la prudente y la agresiva (7/3 y 3,5/5) son hipótesis, no resultados.
- **Cambio de código a última hora**: el experimento 2027 se congela el 31-dic-2026; la integración cambia `analysis.js`, `rules.js`, `journal.js`, `mandato.js` y `carteras.json` y por tanto la huella del experimento. Disponer de pocos días de pruebas con datos reales aumenta el riesgo.
- **Dependencia de la rama `contable-datos`**: se crea al fusionar el workflow; hasta entonces (y si falla la actualización diaria durante más de `contable.diasMax` días) el análisis es el original. Es un fallo seguro, pero la cartera de control y las demás serían idénticas en esos periodos, lo que diluye la comparación.
- **IBEX 35 sin influencia** (sin fuente oficial); bancos/aseguradoras con pocos ratios aplicables.
- **Periodos**: solo el margen neto de 12 meses es comparable con el proveedor; ROE, margen operativo y crecimientos del proveedor no se contrastan.
- **Reglas de severidad** (alta/media) y fiabilidad (1/0,6/0) son criterios simples sin calibrar; una señal de baja confianza solo informa.
- **Carteras ya abiertas**: sus posiciones no se modifican retroactivamente; solo cambian las decisiones futuras. La cartera de control `sin-contable` nace con capital inicial propio, no con el historial de las demás.
- Los textos de las señales y razones son de reglas (sin IA); la IA no interviene en ninguna cifra.
- **Sincronización Shadow / análisis integrado**: Shadow se genera una vez al día; el análisis integrado, en cada ciclo. Si el original cambió entre ambos, la ficha lo avisa («se calculó con un análisis anterior»); no hay contradicción silenciosa, pero la comparación detallada puede ir hasta 24 h por detrás.
- **Verificado solo en CI y en una ejecución real del gestor en modo datos**: la interfaz se ha probado con una réplica de las funciones de la página, no en un navegador.
