# REWIND — SPEC del proyecto

Dec 15, 2026 @axel

## Resumen

REWIND convierte cada salto fallido en una prueba. Describís cómo debería sentirse el juego, y un ciclo de IA ultrarrápido ajusta las mecánicas, repite tus mismas teclas y demuestra el arreglo con cientos de jugadores simulados.

- **Lema:** Play it. Break it. Fix it. Prove it.
- **Pitch en inglés:** REWIND turns every failed jump into a test. Describe how your game should feel, and an ultra-fast AI loop tunes the mechanics, replays your exact inputs and proves the fix with hundreds of simulated players.
- **Para quién:** devs indie, diseñadores de niveles y participantes de game jams que hacen platformers.
- **Problema:** ajustar cómo se siente un juego es prueba y error. Cambiás un número, volvés a jugar y no sabés si mejoró o si rompiste otra parte del nivel.
- **Concurso:** Fireworks Ultra-fast Buildathon · track Indie · Nexus Auto con solo pesas abiertas.
- **Plataforma:** web (TypeScript + Canvas 2D), para que el jurado lo pruebe con un link.

## Qué suma esta versión

Ocho mejoras convierten REWIND de "la IA cambia unos números" en una herramienta que razona, prueba y no rompe nada. Las cuatro primeras son el corazón de la demo.

1. **Palabras de diseñador, no números.** Escribís "el salto se siente flotante" o "saltar tarde es injusto". La IA traduce esa sensación a mecánicas concretas, como la gravedad al caer. Un slider no entiende "flotante".
2. **Cada arreglo trae su prueba.** Tu condición ("sin aumentar la altura del salto") se convierte en un contrato verificable. Todo parche que no cumple sus contratos se descarta solo.
3. **Ciclo cerrado ultrarrápido.** La IA propone 3 parches, los fantasmas los prueban, la IA lee los resultados y corrige. Varias rondas en segundos, con contador visible: más velocidad, más rondas, mejor arreglo.
4. **Cada muerte guardada es un test de regresión.** Cada parche nuevo se prueba contra todas las partidas guardadas. Si arreglar un salto rompe el dash de otro tramo, REWIND lo detecta y la IA corrige.
5. **Fantasmas con perfiles de jugador.** Novato (aprieta tarde e impreciso), promedio y experto (preciso). El resultado se ve por perfil, así se nota si el juego quedó justo o solo fácil.
6. **Objetivos de dificultad.** "Que este salto sea difícil pero justo: entre 60 % y 70 % de éxito para el jugador promedio". El ciclo apunta a una franja, no a maximizar el éxito.
7. **Ventana de tiempo en frames.** La métrica que entiende cualquier dev: cuántos frames tiene el jugador para apretar saltar y llegar. Se muestra como una barra antes y después.
8. **Exportar a tu motor.** JSON con los parámetros, notas del parche y, si sobra tiempo, constantes listas para Unity (C#) o Godot.

Toda cifra que muestre la app sale de simulaciones reales y se presenta como resultado de jugadores sintéticos, nunca como datos de personas.

## Flujo principal de la demo

Un parche solo llega a la repetición antes/después si cumple sus contratos y pasa la regresión. Si no, Nexus lo refina, hasta 3 rondas.

Flujo (texto del diagrama del ciclo):

1. Jugás: se graba cada tecla.
2. Morís: el juego se congela.
3. Describís el problema en palabras de diseño.
4. Nexus propone 3 parches + contratos.
5. Simulación: fantasmas + regresión prueban cada parche.
6. ¿Algún parche cumple todos los contratos y la regresión?
   - No: Nexus refina con los resultados y se vuelve al paso 5 (máximo 3 rondas o 20 segundos).
   - Sí: repetición antes/después con las mismas teclas.
7. Aceptás el parche y lo exportás.

Las simulaciones corren en tu navegador y solo los pasos 4 y 6 esperan a Nexus; por eso cada ronda tarda segundos.

**Escenario principal:** morís en `late-gap` por apretar saltar 2 frames tarde y pedís "late jumps feel unfair, don't change jump height". El objetivo: un parche con coyote time, el contrato de altura en verde y el salto logrado en la repetición.

## Prioridades

El camino dorado tiene que funcionar completo el jueves 17 a la noche. Todo lo demás se suma solo si eso ya anda.

**Imprescindible (jueves 17):**

- Motor de platformer determinista con un nivel y 4 puntos problemáticos.
- Grabar y repetir las teclas frame a frame.
- Congelar al morir, con línea de tiempo de los últimos 3 segundos.
- Pedido en lenguaje natural → diagnóstico, 3 parches y contratos (Nexus).
- Fantasmas sin render en Web Workers, con variación de timing.
- Ciclo de hasta 3 rondas con contador visible.
- Repetición antes y después en pantalla dividida, con las mismas teclas.
- Aceptar o revertir el parche.
- Panel Router trace: paso, modelo que respondió y latencia.

**Importante (viernes 18):**

- Regresión contra todas las partidas guardadas.
- Perfiles de fantasma: novato, promedio y experto.
- Ventana de tiempo en frames.
- Notas del parche y exportar JSON.

**Si sobra tiempo:**

- Mapa de calor de muertes antes y después.
- Exportar constantes para Unity o Godot.
- Retomar el control desde cualquier frame de la repetición.
- Pedidos por voz.
- Link para que amigos jueguen el nivel y sus partidas reales se sumen como tests.

**Fuera de alcance esta semana:** plugin de Unity o Unreal, editor de niveles, código arbitrario escrito por la IA y multijugador.

## Arquitectura técnica

Todo lo que se repite cientos de veces corre en el navegador; el servidor solo protege la key y valida lo que devuelve Nexus.

Arquitectura (texto del diagrama):

- Navegador (simulación local): Interfaz (timeline, panel IA, router trace) · Motor determinista 60 Hz que graba cada tecla · Fantasmas en Web Workers con 3 perfiles de jugador · Evaluador de contratos + regresión que elige el mejor parche.
- Servidor (función de Vercel): /api/diagnose (qué salió mal) · /api/propose (3 parches + contratos) · /api/refine (corrige por ronda) · Validación con zod + rangos. La key de Fireworks solo vive acá.
- Fireworks Nexus Auto: model "auto", solo pesas abiertas; cada respuesta indica qué modelo respondió.
- Navegador → Servidor: pedido + resumen de la partida. Servidor → Navegador: parches + modelo.
- Servidor → Nexus: prompt + esquema JSON. Nexus → Servidor: JSON + modelo.

Los fantasmas no llaman a la IA: corren en Web Workers, así cada ronda solo espera una respuesta de Nexus.

**Parámetros que la IA puede cambiar** (cada uno con mínimo y máximo, definidos en P1):

| Parámetro | Qué controla |
| --- | --- |
| gravityUp | Gravedad mientras sube |
| gravityDown | Gravedad al caer: lo que hace un salto flotante o pesado |
| jumpVelocity | Fuerza del salto, define la altura |
| jumpCut | Cuánto se corta el salto al soltar el botón |
| apexHangFrames | Tiempo suspendido en el punto más alto |
| coyoteFrames | Frames para saltar después de dejar la plataforma |
| jumpBufferFrames | Frames que se recuerda un salto apretado antes de tocar el suelo |
| airControl | Control del movimiento en el aire |
| runAccel / runFriction | Arranque y frenado al correr |
| maxFallSpeed | Velocidad máxima de caída |
| dashDistance / dashFrames | Alcance y duración del dash |

**Contratos:** la IA los escribe en este formato y la app los verifica localmente. Los valores son de ejemplo.

```json
[
  {"metric": "maxJumpHeight", "op": "within", "value": 180, "tolerance": 5},
  {"metric": "successRate", "spotId": "late-gap", "persona": "average", "op": ">=", "value": 0.8},
  {"metric": "successRate", "spotId": "dash-gap", "op": "maxDrop", "value": 0.05}
]
```

**Stack:** Vite + TypeScript + Canvas 2D, Web Workers, zod, Vitest y Vercel. Nada de Unity esta semana: el jurado tiene que poder probarlo con un link.

## Uso de Nexus y pruebas para el jurado

Nexus aparece dos veces: construye REWIND y trabaja dentro de REWIND. Las dos tienen que quedar a la vista y ser verificables.

**Para construir:**

- Todo el código lo escribe tu agente conectado a Nexus Auto, en la categoría de solo pesas abiertas.
- Recomendado: OpenCode, sin ninguna suscripción de Claude o ChatGPT conectada. Así Nexus no puede mandar turnos a modelos cerrados.
- Después de la primera sesión, revisá el dashboard: no debe aparecer ningún modelo `claude-*` ni `gpt-*`. Si aparece, avisá a un CM.

**Dentro del producto:**

- El servidor llama a `https://api.fireworks.ai/inference/v1/chat/completions` con `model: "auto"` ([documentación](https://docs.fireworks.ai/nexus/apis-and-sdks)). La key queda en el servidor.
- Cada arreglo usa tres pasos: diagnosticar, proponer y refinar (uno por ronda).
- La respuesta trae en `model` el modelo que respondió. El panel Router trace lo muestra junto a la latencia medida.
- Mostrar lo que pase de verdad: no hay que forzar que Nexus elija modelos distintos en la demo.

**Pruebas para la entrega ([reglas](https://ultra-fast-buildathon.fireworks.ai/waiver)):**

- Captura de los dashboards de Analytics y Savings de Nexus, con datos sensibles tapados, mostrando modelos usados y consumo.
- Nota corta sobre cómo usaste Nexus.
- Declaración de ayuda: este SPEC se escribió con ayuda de Claude; el código lo generó tu agente vía Nexus.
- Ninguna key ni prompt privado en capturas, repo o video.

## Plan día por día (hora Argentina)

El camino dorado queda listo el jueves 17; viernes y sábado son para pulir y grabar. Cada día, del 15 al 19, sale un desafío booster a las 14:00 y se manda antes de las 20:00.

**Martes 15 (todavía sin acceso a Nexus)**

- [ ] Pedir por mensaje privado a un CM que revisen la inscripción
- [ ] Mandar el desafío booster de hoy antes de las 20:00
- [ ] Invitar amigos reales (5 registrados = Ultra-fast desde el día 0)
- [ ] Crear el repo vacío en GitHub y la cuenta de Vercel
- [ ] Instalar OpenCode, listo para conectar a Nexus
- [ ] Ensayar el pitch del showcase

**Cuando llegue el acceso**

- [ ] Conectar OpenCode a Nexus y revisar que el dashboard solo muestre modelos abiertos
- [ ] Prompts P0, P1 y P2: proyecto, motor y prueba de determinismo

**Miércoles 16**

- [ ] Builder Demo Showcase (12:00 o 23:00, según la encuesta)
- [ ] 13:00: office hours técnicas
- [ ] Prompts P3, P4 y P5: muerte con línea de tiempo, fantasmas y API de Nexus
- [ ] 23:00: early demos

**Jueves 17**

- [ ] Prompt P6: ciclo completo y repetición antes/después
- [ ] Camino dorado publicado en Vercel

**Viernes 18**

- [ ] Prompt P7: regresión, perfiles y ventana en frames
- [ ] Crear el borrador de entrega en HackerSquad
- [ ] Prompt P8: arte e interfaz
- [ ] Congelar funciones a la noche
- [ ] 00:00 (viernes a sábado): walkthrough de la entrega

**Sábado 19**

- [ ] Prompt P9: robustez de la demo
- [ ] README en inglés y declaración de ayuda
- [ ] Captura del dashboard de Nexus
- [ ] Grabar el video

**Domingo 20**

- [ ] 15:00: office hours de entrega
- [ ] Editar el video y entregar antes de las 20:00 (el cierre oficial es el lunes 21 a las 04:59)

## Prompts para el agente de código

Pegá un prompt por vez y pasá al siguiente solo cuando se cumpla su criterio de aceptación. Están en inglés porque los modelos abiertos programan mejor así y el repo lo va a leer un jurado en inglés.

Antes de P0, exportá este documento en Markdown y guardalo en el repo como `SPEC.md`, así el agente lo puede leer.

**P0 · Proyecto**

```text
You are building REWIND, a web tool for tuning platformer game feel. Read SPEC.md first.
Create a Vite + TypeScript project (no UI framework) with this layout:
- src/engine: deterministic simulation, no DOM access
- src/render: Canvas 2D drawing
- src/ui: panels, timeline, buttons
- src/sim: Web Worker for headless ghost runs
- server/: small Node endpoints, deployable as Vercel functions
Add npm scripts: dev, build, test (Vitest). Add a README stub.
Acceptance: `npm run dev` shows a 960x540 canvas and `npm test` runs one passing test.
```

**P1 · Motor determinista**

```text
Implement a deterministic 2D platformer engine in src/engine.
- Fixed timestep 60 Hz: step(state, input, params) returns the next state.
- No Date.now, no Math.random, nothing that depends on frame rate.
- Input per frame is a bitmask: left, right, jump, dash.
- Player: run, variable-height jump (releasing jump cuts it), gravity up and down, max fall speed, dash, AABB tile collisions.
- Every tunable value lives in a MechanicsParams object with defaults and min/max ranges (see the table in SPEC.md).
- coyoteFrames and jumpBufferFrames exist with default 0, so the AI can turn them on later.
- One level as a tile grid with a start, a goal and 4 named problem spots: late-gap, long-gap, low-ceiling, dash-gap. Each spot has an id and a trigger zone.
- Draw it with simple shapes in src/render, with a soft glow on the player.
Acceptance: I can play with arrow keys, Z to jump and X to dash, and reach the goal.
```

**P2 · Grabar, repetir y probar el determinismo**

```text
Add input recording and replay.
- Record the input bitmask of every frame from spawn to death or goal. Save it as a Run {levelId, params, inputs, events}.
- Replay a Run headless (no drawing) and on screen.
- Emit an event log while simulating: left_ground(frame, x), jump_pressed(frame), jump_started(frame), landed(frame), died(frame, cause, spotId), reached_goal(frame).
- Add a Vitest test that replays the same Run 10 times and asserts that the final state hash and the event log are identical every time.
Acceptance: the determinism test passes and an on-screen replay matches the original run.
```

**P3 · Muerte y línea de tiempo**

```text
When the player dies:
- Freeze the game and show a timeline of the last 3 seconds at the bottom, scrubbable frame by frame.
- Mark events on the timeline: left ground, jump pressed, died.
- Show a text box "What should change?" with quick chips: "too floaty", "late jumps feel unfair", "make this gap hard but fair".
- Save the Run in a side panel list of saved runs (they become regression tests later).
Acceptance: after a death I can scrub the last 3 seconds and see where I pressed jump relative to leaving the ledge.
```

**P4 · Fantasmas y métricas**

```text
Build headless ghost simulation in src/sim using Web Workers.
- A ghost replays a recorded Run with the timing of each jump press and release shifted by an offset from a seeded PRNG.
- Personas: novice (late and imprecise), average, expert (precise). Each persona is a seeded offset distribution, defined in one config file.
- simulate(run, params, persona, n) returns: successRate for the target spot, timing window in frames (the range of press offsets that succeed), maxJumpHeight, timeToLand, deaths by spotId.
- Run N ghosts x K param candidates in parallel workers.
- Draw ghosts as translucent silhouettes with trails: simulate all, draw at most 30.
Acceptance: 300 ghost runs finish in about 1 second on my laptop, and the same seed always gives the same metrics.
```

**P5 · API de Nexus**

```text
Create server endpoints that call Fireworks Nexus Auto through the OpenAI-compatible API:
base URL https://api.fireworks.ai/inference/v1, model "auto", key from env FIREWORKS_API_KEY. Never send the key to the browser.
1. POST /api/diagnose: input = user request + compact event summary of the failed run + current params. Output JSON {diagnosis, feelTerms[]}.
2. POST /api/propose: input = diagnosis + params schema with ranges + user request. Output JSON {patches: exactly 3 x {name, changes {param: value}, rationale}, contracts: [{metric, spotId?, persona?, op, value, tolerance?}]}.
3. POST /api/refine: input = previous patches + their simulation results + failed contracts. Output: same shape as propose.
Ask the model for JSON only. Validate every response with zod and reject values outside the param ranges. On invalid output retry once, then return a clear error.
Return with every response: servedModel (from response.model), latencyMs and token counts.
Acceptance: /api/propose with a sample request returns 3 valid patches and the served model name.
```

**P6 · Ciclo completo y antes/después**

```text
Wire the full fix loop in the UI:
1. After a death the user types a request -> /api/diagnose -> /api/propose.
2. Simulate the 3 patches with ghosts for every persona and evaluate the contracts locally.
3. If no patch passes every contract, send the results to /api/refine. Stop after 3 rounds or 20 seconds.
4. Show a live counter, e.g. "Round 2 · 900 simulations · 6.4 s", using real measured values.
5. Pick the best passing patch and open a split screen: BEFORE (old params) and AFTER (new params) replaying the exact same recorded inputs side by side.
6. Buttons: Accept (the params become current), Revert, Try again.
7. Router trace panel: for each call show the step, served model and latency.
Acceptance: dying at late-gap and typing "late jumps feel unfair, don't change jump height" ends in a split replay where AFTER succeeds and the jump-height contract shows green.
```

**P7 · Regresión y resultados**

```text
Add regression testing and richer results:
- Every saved Run is a regression test. When evaluating a patch, also replay all saved Runs and their ghosts, and flag any spot whose success rate drops more than 5 points.
- A patch that causes a regression fails automatically and shows in red with the reason, e.g. "breaks dash-gap: 84% -> 41%".
- Results card per persona: success rate before -> after.
- Timing window bar in frames, before and after.
- Patch notes in designer language plus a diff of the changed params.
- Export button: JSON with params and patch notes.
Acceptance: a patch that raises gravity too much is rejected because it breaks the dash-gap regression test.
```

**P8 · Arte e interfaz**

```text
Polish the look so it feels like a commercial tool. Only touch src/render and src/ui, never the simulation.
- UI: graphite background, electric cyan accents, coral for BEFORE, mint for AFTER.
- Game: night forest with simple layered parallax shapes, a small glowing spirit as the player, particles on jump and landing, ghost trails.
- Layout: game in the center, timeline at the bottom, AI panel on the right, router trace and counters at the top.
- Smooth transition when the split screen opens.
Acceptance: it looks clean at 1920x1080 and at 1280x720.
```

**P9 · Demo a prueba de fallas**

```text
Make the demo reliable:
- Add 3 preset scenarios (late jump, floaty jump, hard-but-fair gap). Each loads a recorded death and a request with one click.
- If Nexus fails or takes more than 20 seconds, show a clear error and a retry button. Never show fake results.
- Add an About panel: how it works, how Nexus is used, disclosure of AI assistance.
- Write README.md in English: what it is, how to run it, architecture, how Nexus is used, AI assistance disclosure.
Acceptance: each preset works 10 times in a row without errors.
```

## Guion del video (2 minutos)

El video cubre las cuatro partes que pide la guía de entrega: problema, cómo lo construiste, demo real y función favorita de Nexus. Grabalo con tu voz y usá solo cifras medidas en la app.

| Tiempo | En pantalla | Narración (inglés) |
| --- | --- | --- |
| 0:00–0:08 | El espíritu falla un salto, cae y el juego se congela | "I just died. Was it me, or the game?" |
| 0:08–0:20 | Vos hablando sobre el juego | "Tuning game feel is trial and error. You change a number, play again, and hope you didn't break another part of the level." |
| 0:20–0:35 | REWIND completo y el diagrama del ciclo | "REWIND turns every failed jump into a test. I built it this week with OpenCode on Fireworks Nexus Auto, using only open-weight models." |
| 0:35–0:50 | Escribís "late jumps feel unfair, don't change jump height"; aparece el diagnóstico | "It tells me what went wrong: I pressed jump two frames after leaving the ledge." |
| 0:50–1:05 | Contador de rondas, fantasmas, router trace | "Three patches, hundreds of simulated players, several rounds, in seconds. Ultra-fast is what makes this loop interactive." |
| 1:05–1:20 | Pantalla dividida antes/después con las mismas teclas | "Same inputs. Before, I fall. After, I make it. Jump height: unchanged." |
| 1:20–1:35 | Un parche en rojo por romper el dash; la IA lo corrige | "One patch broke the dash gap. REWIND caught it, and the next round fixed it." |
| 1:35–1:48 | Resultados por perfil, ventana en frames, exportar | "Novices get a fairer jump, experts keep the challenge. Export, and it's in my game." |
| 1:48–2:00 | Vos a cámara | "My favorite feature about Fireworks Nexus is…" + un ejemplo real de tu build |

Para el cierre, elegí la función que de verdad usaste más. Un candidato: Auto routing, porque cada paso del ciclo va al modelo que Nexus elige y el panel muestra cuál respondió.

## Pitch para el Builder Demo Showcase

En el showcase alcanza con presentar la idea y lo que tengas, aunque esté verde: todo el que muestra su build entra al sorteo. Son unos 40 segundos en inglés.

> Hi! I'm \[tu nombre\] from Argentina, building solo in the Indie track with open-weight models only.
>
> I make platformers, and tuning how a jump feels is endless trial and error. You change a number, play again, and hope you didn't break another part of the level.
>
> I'm building REWIND. When you die, you just say what felt wrong, like "late jumps feel unfair". An ultra-fast loop on Nexus Auto proposes fixes, tests them with hundreds of simulated players, and replays your exact inputs before and after. You see the fix works, and that nothing else broke.
>
> Play it. Break it. Fix it. Prove it. Thanks!

**Qué mostrar:** si ya tenés el motor, una muerte congelada con la línea de tiempo. Si todavía no tenés acceso a Nexus, el diagrama del ciclo de este documento.

## Riesgos y planes B

El riesgo más grande es el tiempo: el acceso a Nexus todavía no llegó y el determinismo tiene que andar el primer día.

| Riesgo | Señal temprana | Plan B |
| --- | --- | --- |
| El acceso a Nexus se demora | Miércoles a la mañana sigue "en revisión" | Pagar Pro (USD 8) con el mismo email, después de confirmarlo con un CM |
| El determinismo falla | El test de P2 no da igual 10 veces | Simplificar la física: valores enteros, sin dash, sin plataformas móviles |
| La IA responde lento | Una ronda tarda más de 8 s | 2 parches en vez de 3, menos rondas, progreso visible; los fantasmas siguen siendo locales |
| JSON inválido | Fallan las validaciones de P5 | Un reintento, esquema más simple y un ejemplo en el prompt |
| Se cuelan modelos cerrados | Aparece `claude-*` o `gpt-*` en el dashboard | Usar OpenCode sin suscripciones y avisar a un CM |
| El arte se come el tiempo | El viernes a la tarde no está terminado | Formas simples con brillo: el arte no suma si la demo falla |
| "La IA solo cambia números" | Comentarios así en el showcase | Mostrar más el diagnóstico, los contratos y la regresión que los parámetros |

## Checklist de entrega

Todo esto tiene que estar listo antes del domingo 20 a las 20:00, en [HackerSquad](https://hackersquad.io).

- [ ] Proyecto publicado en un link que funcione (Vercel)
- [ ] Instrucciones para probar la demo, con los presets
- [ ] Repo en GitHub con README en inglés (no es obligatorio, pero suma)
- [ ] Video con las cuatro partes y la frase "My favorite feature about Fireworks Nexus is…"
- [ ] Captura del dashboard de Nexus con datos sensibles tapados
- [ ] Nota corta sobre cómo usaste Nexus
- [ ] Declaración de ayuda de IA y de componentes previos
- [ ] Revisión final: ninguna key ni prompt privado en capturas, repo o video
