# Limitaciones de cobertura (versión 1)

1. **Sin validación con datos reales todavía.** Los analizadores de SEC y Yahoo se han escrito y probado con ejemplos sintéticos que imitan la forma de las APIs. La primera ejecución en GitHub Actions es la primera prueba real; hasta entonces, los nombres de concepto de Yahoo que el repositorio no usaba ya (capex, activos/pasivos corrientes, inventarios, clientes, acciones…) están **sin confirmar**.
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
