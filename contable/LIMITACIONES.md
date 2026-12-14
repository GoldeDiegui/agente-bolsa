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
