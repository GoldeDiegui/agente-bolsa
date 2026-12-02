# Protocolo del experimento 2027

Objetivo: comprobar la fiabilidad del agente operando un año completo con el sistema congelado, sin retocarlo según lo que vaya pasando.

## Calendario
- **Diciembre 2026**: mejoras y ensayos. Última calibración manual hacia el 28-30 dic (Actions → Backtest → Run workflow).
- **31 dic 2026**: congelación. A partir de esa fecha no se sube ningún fichero `.js`, `mandato.json`, `carteras.json`, `universe.json` ni `experimento.json`. La web muestra «Código congelado» con una huella de versión.
- **1 ene 2027**: reinicio de la cartera con las órdenes iniciales del usuario (el reinicio es estado, no código: no rompe la congelación).
- **Todo 2027**: el agente opera solo. Se mira, no se toca.
- **Evaluación**: a partir de 120 sesiones aparece un veredicto en la tarjeta «Experimento»; la conclusión seria llega con el año completo.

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
