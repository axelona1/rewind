# REWIND

> Play it. Break it. Fix it. Prove it.

REWIND is a web tool for tuning platformer game feel. Describe how a jump should feel, and a fast AI loop adjusts the mechanics, replays your exact inputs and proves the fix with hundreds of simulated players.

The project is currently at **P2: input recording and replay**. Ghost simulations and the Nexus fix loop are not implemented yet. See [`SPEC.md`](./SPEC.md) for the full product spec (in Spanish).

## Requirements

- Node.js 20 or newer
- npm

## Scripts

```bash
npm install      # install dependencies
npm run dev      # start Vite and open the playable 960x540 stage
npm run build    # type-check and build the production bundle into dist/
npm test         # run the Vitest suite once
npm run preview  # preview the production build locally
```

## Play

| Key | Action |
| --- | --- |
| `←` `→` | Run |
| `Z` | Jump (hold for full height, release early to cut it) |
| `X` | Dash (once per airtime, refreshed on landing) |
| `R` | Restart from the start (also exits a replay) |
| `P` | Replay the latest saved Run at normal speed |

Cross the late gap, long gap, low-ceiling corridor and dash gap to reach the goal. Falling into a pit freezes the run; press `R` to try again, or `P` to replay the last saved Run frame by frame with a `REPLAY` label and frame counter.

## Layout

```text
src/
  engine/   deterministic 60 Hz simulation, events, Run recorder/replay, hashing
            (no DOM, no Date.now, no Math.random)
  render/   stateless Canvas 2D drawing, debug overlay and replay badge
  ui/       DOM shell, panels, timeline, keyboard input, fixed-step loop, RunStore
  sim/      Web Worker placeholder for headless ghost runs
server/     small Node endpoints
api/        Vercel Functions entrypoints (re-export from server/)
```

### Engine notes

- `step(state, input, params)` advances exactly one 1/60 s frame and returns a new state. Input is a bitmask: left, right, jump, dash. `stepWithEvents(...)` returns the same next state plus the frame's event log.
- All 13 tunables live in `MECHANICS_PARAMS` with defaults, min/max ranges and units; `coyoteFrames` and `jumpBufferFrames` default to `0`.
- The level is a 32×18 tile grid (30 px tiles) with a start, a goal and four trigger zones: `late-gap`, `long-gap`, `low-ceiling`, `dash-gap`.
- `late-gap`: with defaults, pressing jump 1–3 frames after walking off the ledge fails; `coyoteFrames: 4` makes those late jumps succeed.
- `dash-gap`: a 210 px pit under a 1-tile ceiling. A full default dash covers 132 px; the gap needs almost all of it. Cutting the dash to 122 px or raising `gravityDown` to `0.92` makes it uncrossable even with frame-perfect jump variants.
- The render loop uses `requestAnimationFrame` only to paint; the simulation advances in whole fixed steps from an accumulator.

### Recording and replay

- Every live run records its per-frame input bitmask from spawn to death or goal as a `Run { id, levelId, params, inputs, events, result, deathSpotId? }`.
- Events: `left_ground(frame, x)`, `jump_pressed(frame)`, `jump_started(frame)`, `landed(frame)`, `dash_started(frame)`, `died(frame, cause, spotId)`, `reached_goal(frame)`.
- `simulateRun(run, params, level)` replays a Run headless with any params and returns `{ finalState, events, result, stateHash }`. `stateAtFrame(run, params, level, frame)` returns the exact state at a frame. `hashState(state)` hashes every state field with 64-bit FNV-1a.
- `RunStore` keeps the newest 10 Runs in memory and mirrors them to `localStorage` under `rewind.runs.v1`; storage access is guarded with `try/catch`.
- Replays run at normal 60 Hz speed with a `REPLAY` badge and `FRAME n / total` counter. `R` exits replay into a fresh live run.

## Status

- [x] P0 · Project scaffold and 960x540 canvas shell
- [x] P1 · Deterministic engine, level and playable Canvas 2D rendering
- [x] P2 · Recording, replay and determinism tests
- [ ] P3 · Death and timeline
- [ ] P4 · Ghosts and metrics
- [ ] P5 · Nexus API
- [ ] P6 · Full loop and before/after replay
- [ ] P7 · Regression and results
- [ ] P8 · Art and interface
- [ ] P9 · Demo hardening
