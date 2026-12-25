# Agente contable

Segundo agente del proyecto: analiza las cuentas de las empresas del universo (S&P 500 e IBEX 35) y produce, para cada una, un **informe JSON** con datos originales, cálculos, evaluación por reglas y, opcionalmente, una interpretación de IA. **Está aislado del agente bursátil**: no importa ni es importado por ningún módulo existente, no escribe en sus ficheros y no influye en puntuaciones ni en compras/ventas. La integración está preparada pero desconectada (ver `INTEGRACION.md`).

## Capas

| Capa | Qué hace | Quién lo hace |
|---|---|---|
| Fuentes | SEC `companyfacts` (verificado, S&P 500) y Yahoo (proveedor, S&P 500 + IBEX 35) | `src/fuentes/` |. Si el balance de la SEC no cuadra y falta el patrimonio temporal, se lee la instancia XBRL del filing (`sec-instancia.js`): `companyfacts` no publica hechos con dimensión (caso BLK)
| Fusión | Une fuentes por periodo; la SEC prevalece, Yahoo rellena y contrasta (discrepancias >2 % registradas) | `src/fusion.js` |
| Cálculo | Márgenes, crecimiento, ROE/ROA/ROIC, deuda neta/EBITDA, conversión de caja, devengos, TTM, tendencias | `src/calculos.js` (código) |
| Anomalías | Solvencia, caja frente a beneficio, rentabilidad, contabilidad y calidad del dato | `src/anomalias.js` (código) |
| Informe | Contrato JSON validado | `src/informe.js` |
| Narrador | Texto cualitativo: reglas (siempre) o IA (opcional, intercambiable) | `src/narrador/` |

**Las cifras las calcula siempre el código. La IA nunca calcula ni modifica nada.**

## Estados de cada dato

Todo dato lleva `{v, estado, fuente, tag, presentado, obtenido, formula, confianza, supuesto}` según corresponda:

- `verificado`: cifra oficial (SEC), con etiqueta XBRL y fecha de presentación.
- `proveedor`: cifra de Yahoo, no contrastada con fuente oficial.
- `calculado`: resultado de una fórmula documentada en `calculos.formulas`; hereda la **menor** confianza de sus entradas.
- `estimado`: solo con un `supuesto` explícito (p. ej. tasa impositiva legal en el ROIC) y confianza baja.
- `ausente`: no hay dato (`v: null`). Nunca se sustituye por cero ni por una estimación sin marcar.
- `no_significativo`: la fórmula no tiene sentido con esos valores (p. ej. EBITDA ≤ 0).
- `no_aplica`: la métrica no es comparable en ese perfil sectorial (financiero, etc.).

El bloque `datos` solo admite cifras originales (más el trimestre obtenido por diferencia de acumulados publicados, marcado como tal); `calculos` y `evaluacion` salen del código; `interpretacion` es la única parte que puede venir de una IA y se guarda aparte.

## Narrador intercambiable

Interfaz común (`src/narrador/proveedores.js`): `{ id, modelo, disponible(), generar({sistema, usuario, maxTokens}) }`.

- `reglas` (por defecto, sin API).
- `claude`: API de Anthropic; modelo por `CONTABLE_MODELO` (por defecto `claude-haiku-5-5`, el más barato); clave solo en `ANTHROPIC_API_KEY`.
- `openai`: cualquier servidor compatible con OpenAI (incluidos modelos locales gratuitos): `CONTABLE_OPENAI_BASE`, `CONTABLE_OPENAI_MODELO`, `CONTABLE_OPENAI_KEY`.
- `CONTABLE_NARRADOR=auto|claude|openai|reglas` (por defecto `auto`: Claude si hay clave, después OpenAI-compatible si está configurado, si no, reglas).

**Guardia anti-cifras** (`guardia.js`): el modelo recibe una lista de hechos con id y debe escribir `{{id}}` donde quiera una cifra; el código la sustituye. Se rechaza todo el texto (y se usa el de reglas, registrando el motivo) si hay un dígito fuera de marcadores (salvo años de los periodos), un marcador desconocido, estructura incorrecta o lenguaje de recomendación de inversión. Coste acotado: un máximo de `CONTABLE_NARRAR_MAX` (10) narraciones por ejecución, y solo si cambian los cálculos (`hashCalculos`).

## Uso

```
node contable/cli.js actualizar [SIM...] [--forzar] [--max=N] [--minutos=N] [--estado=DIR] [--narrar]
node contable/cli.js recalcular          # sin red, desde los datos guardados
node contable/cli.js informe SIM | narrar SIM [--proveedor=reglas|claude|openai]
node contable/cli.js cobertura | validar
node --test contable/tests/*.test.mjs
```

Puesta en marcha y validación con datos reales: `PUESTA-EN-MARCHA.md`.

Datos en `contable/datos/` (o `CONTABLE_DIR`): `crudos/`, `informes/`, `indice.json`, `ultima-ejecucion.json`. En GitHub Actions (`.github/workflows/contable.yml`) se guardan en la rama `contable-datos`; la rama `estado` solo se lee.

## Secretos y variables (opcionales)

`SEC_USER_AGENT` (recomendado: identificación con contacto, la SEC la exige), `ANTHROPIC_API_KEY` (solo si se quiere narrador Claude). Variables: `CONTABLE_MODELO`, `CONTABLE_NARRAR_MAX`. No se escribe ninguna clave en disco ni en los informes.


## Calidad de los datos y validación (resumen)

Cada informe separa cuatro dimensiones (`calidadDatos.dimensiones`): **cobertura**, **fuente** (oficial verificado / proveedor / calculado / estimado / ausente), **consistencia** (identidad del balance, conciliación de deuda, referencias externas) y **actualidad**. El nivel global es el peor de las cuatro. Además cada informe lleva un indicador explícito `aptitudDecisionesInversion` (`apta` solo con fuente oficial verificada y sin dimensión baja; el IBEX 35, solo con Yahoo, es siempre `no_apta`). La actualidad mide el periodo más reciente según la frecuencia de publicación. Ver `PRUEBAS.md` (tipos de prueba y severidades) y `FUENTES-OFICIALES-IBEX.md`.


## Modo Shadow
Comparación experimental entre el análisis original del agente bursátil y la información contable. No influye en decisiones ni carteras. Ver [SHADOW.md](SHADOW.md) e [INTEGRACION.md](INTEGRACION.md).
