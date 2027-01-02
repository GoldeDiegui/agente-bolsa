# Protocolo del experimento 2027

Objetivo: comprobar la fiabilidad del agente operando un año completo con el sistema congelado, sin retocarlo según lo que vaya pasando.

## Calendario
- **Diciembre 2026**: mejoras y ensayos. Última calibración manual hacia el 28-30 dic (Actions → Backtest → Run workflow).
- **31 dic 2026**: congelación. A partir de esa fecha no se sube ningún fichero `.js`, `mandato.json`, `carteras.json`, `universe.json` ni `experimento.json`. La web muestra «Código congelado» con una huella de versión.
- **1 ene 2027**: reinicio de la cartera con las órdenes iniciales del usuario (el reinicio es estado, no código: no rompe la congelación).
- **Todo 2027**: el agente opera solo. Se mira, no se toca.
- **Evaluación**: a partir de 120 sesiones aparece un veredicto en la tarjeta «Experimento»; la conclusión seria llega con el año completo.

## Cambio anterior al inicio (2-ene-2027, decidido por el usuario)
Antes de la primera operación del experimento se añadió una regla de partida: **las órdenes iniciales (NVDA, GOOGL y REP.MC, 5 % cada una) no se pueden vender durante 30 días naturales desde su compra**, en todas las carteras y tampoco por stop-loss. Por este cambio de código la fecha de congelación pasa del 31-dic-2026 al **3-ene-2027**. Los criterios de éxito no cambian. A partir del 3-ene rige la congelación.

## Qué cuenta como cambio (y contamina el experimento)
Cualquier cambio en los ficheros anteriores o en la calibración vigente. La web lo registra con fecha y fichero y marca el experimento como contaminado. Un fallo grave que obligue a corregir código se arregla, pero se anota: el experimento se reinicia o se interpreta por tramos (antes/después).
La calibración mensual de 2027 se calcula pero **no se aplica**: queda como «candidata» (`calibracion-candidata.json`) para decidir con calma en 2028.

## Criterios de éxito (fijados antes de empezar, en experimento.json)
1. Rentabilidad neta ≥ la de una referencia pasiva (75 % S&P 500 + 25 % IBEX 35, sin operar).
2. Caída máxima no peor que la del S&P 500.
3. Alfa frente al S&P 500 con t ≥ 2.
4. Al menos el 90 % de las posiciones con tesis completa.
5. Rotación anualizada ≤ 400 % y costes ≤ 3 % del capital.

Veredictos: *Superado* (todo se cumple), *Prometedor, no concluyente* (rinde más con menos caída pero sin significación), *Sin ventaja sobre la referencia*, *Mixto*, *Experimento contaminado*.

## Lectura honesta
Un año son pocos datos. Una ventaja real de varios puntos anuales rara vez se distingue del azar con 250 sesiones, así que «no concluyente» es el resultado más probable y no significa que falle. Que el agente gane o pierda en 2027 dice poco por sí solo; lo que se mide es también el proceso (tesis, rotación, costes) y la comparación con las carteras en paralelo.

## Cómo se reinicia la cartera (1 de enero)
Actions → «Reiniciar cartera» → Run workflow:
- confirmar: `REINICIAR`
- ordenes: `AAPL 10; SAN.MC 5%; MSFT 2,5%` (acciones, o % del capital inicial; vacío = el gestor decide solo)
- lanes: `si` para que las carteras paralelas partan de las mismas órdenes (recomendado, comparación limpia).

Qué hace: guarda una copia completa (rama copias, carpeta reinicios/AAAA-MM-DD-HHMM, no se borra), deja todas las carteras con el capital del mandato y programa las órdenes, que se ejecutan una vez en el primer ciclo con el mercado abierto de cada valor, antes de que el gestor decida. No toca el marcador de aciertos, la calibración ni el registro del experimento.
El 1 de enero de 2027 es viernes y festivo: las órdenes se ejecutarán el primer día hábil, el lunes 4 de enero. El reinicio puede lanzarse el 31-dic o el 1-ene.
Volver atrás: Actions → «Restaurar copia» → fecha = el nombre de la carpeta de reinicios.
