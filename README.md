# REWIND

> Play it. Break it. Fix it. Prove it.

REWIND is a web tool for tuning platformer game feel. Describe how a jump should feel, and a fast AI loop adjusts the mechanics, replays your exact inputs and proves the fix with hundreds of simulated players.

The project is currently at **P5: Fireworks Nexus Auto API endpoints**. The full fix loop in the UI is not wired yet; the temporary Ghost debug panel has a working **Nexus check**. See [`SPEC.md`](./SPEC.md) for the full product spec (in Spanish).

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
| `←` `→` | Run — or scrub one frame at a time while dead |
| `Z` | Jump (hold for full height, release early to cut it) |
| `X` | Dash (once per airtime, refreshed on landing) |
| `R` | Restart from the start (also exits a replay) |
| `P` | Replay the latest saved Run at normal speed |

Cross the late gap, long gap, low-ceiling corridor and dash gap to reach the goal. Falling into a pit freezes the run on the death frame. Use the bottom timeline (click, drag, or `←` `→`) to inspect the last 3 seconds with a faint path trail, measured ledge/jump bracket, event markers, and the death Inspector. Press `R` to restart or `P` to replay the last saved Run.

The temporary **Ghost debug** panel at the top of the Inspector runs 300 seeded ghosts for a chosen spot and persona, shows success rate, timing window and measured milliseconds, and draws up to 30 translucent ghost trails on the canvas.

## Layout

```text
src/
  engine/   deterministic 60 Hz simulation, events, Run recorder/replay, hashing
            (no DOM, no Date.now, no Math.random)
  render/   stateless Canvas 2D drawing, overlays, path trail, ghost trails
  ui/       DOM shell, Inspector, scrub timeline, ghost debug, input loop, RunStore
  sim/      spot trials, seeded personas/PRNG, ghost runs, Web Worker pool + fallback
server/     Node API handlers, Fireworks client, zod schemas, prompts, dev middleware
api/        Vercel Functions entrypoints (re-export from server/)
vite.config.ts  mounts the same API handlers as middleware under /api for npm run dev
```

### Engine notes

- `step(state, input, params)` advances exactly one 1/60 s frame and returns a new state. Input is a bitmask: left, right, jump, dash. `stepWithEvents(...)` returns the same next state plus the frame's event log.
- All 13 tunables live in `MECHANICS_PARAMS` with defaults, min/max ranges and units; `coyoteFrames` and `jumpBufferFrames` default to `0`.
- The level is a 32×18 tile grid (30 px tiles) with a start, a goal and four trigger zones: `late-gap`, `long-gap`, `low-ceiling`, `dash-gap`.
- `late-gap`: with defaults, pressing jump 1–3 frames after walking off the ledge fails; `coyoteFrames: 4` makes those late jumps succeed.
- `long-gap`: a 150 px pit (cols 10–14) landing on a raised 60 px pillar; needs an almost full-height, well-timed jump (7-frame window).
- `low-ceiling`: a 150 px pit under a ceiling at y=210 that cuts the jump arc; the default jump passes only with a late full jump, while `jumpVelocity` about 10% higher hits the ceiling earlier and falls short.
- `dash-gap`: a 210 px pit under a 1-tile ceiling. A full default dash covers 132 px; the gap needs almost all of it. Cutting the dash to 122 px or raising `gravityDown` to `0.92` makes it uncrossable even with frame-perfect jump variants.
- The render loop uses `requestAnimationFrame` only to paint; the simulation advances in whole fixed steps from an accumulator.

### Recording and replay

- Every live run records its per-frame input bitmask from spawn to death or goal as a `Run { id, levelId, params, inputs, events, result, deathSpotId? }`.
- Events: `left_ground(frame, x)`, `jump_pressed(frame)`, `jump_started(frame)`, `landed(frame)`, `dash_started(frame)`, `died(frame, cause, spotId)`, `reached_goal(frame)`.
- `simulateRun(run, params, level)` replays a Run headless with any params and returns `{ finalState, events, result, stateHash }`. `stateAtFrame(run, params, level, frame)` returns the exact state at a frame. `hashState(state)` hashes every state field with 64-bit FNV-1a.
- `RunStore` keeps the newest 10 Runs in memory and mirrors them to `localStorage` under `rewind.runs.v1`; storage access is guarded with `try/catch`.
- Replays run at normal 60 Hz speed with a `REPLAY` badge and `FRAME n / total` counter. `R` exits replay into a fresh live run.

### Death review

- Dying freezes the run on the death frame. The Timeline shows the last 3 seconds (up to 180 frames, one tick per frame) with icons and labels for `left ground`, `jump pressed`, `jump started`, `landed`, `dash`, and `died`.
- Click/drag the timeline or use `←` `→` while dead to scrub. The canvas redraws the exact `stateAtFrame` state with a faint path trail and a `DEATH REVIEW` badge.
- If jump was pressed after the last ledge departure, a bracket measures the gap as a fact: e.g. `jump pressed 2 frames after leaving the ledge`.
- The Inspector shows spot id, cause, and death frame, plus a “What should change?” box with quick chips (`too floaty`, `late jumps feel unfair`, `make this gap hard but fair`).
- `Save as test` stores the Run under `rewind.tests.v1` via `RunStore`; saved tests survive the last-10 Runs cap. Submitting a request stores it with the saved test and shows `AI fix coming soon` (no AI call yet).

### Ghost simulation and metrics

- `src/sim/trials.ts` defines one scripted trial per problem spot: start just before the spot, run right, and press jump (`late-gap`, `long-gap`, `low-ceiling`) or dash (`dash-gap`) at a frame offset from the spot's reference frame. Success means crossing the spot exit alive.
- `timingWindow(spotId, params)` sweeps offsets `-12..+12` and returns the successful offsets plus the width of the widest contiguous range. With defaults: `late-gap` `-12..0` (13 frames), `long-gap` `-6..0` (7 frames), `low-ceiling` `-1..0` (2 frames), `dash-gap` `-3..+3` (7 frames). `coyoteFrames: 4` widens `late-gap` to `-12..+4` (17 frames). `low-ceiling` fails every offset with `jumpVelocity: 12.1` (~10% higher), which is the regression guard for "don't change jump height".
- `src/sim/personas.ts` is the single persona config: novice N(+2, 4) with 25% early jump releases, average N(+1, 2), expert N(0, 0.7). All sampling uses the seeded `mulberry32` PRNG — no `Math.random`.
- `runGhosts(spotId, params, persona, n, seed)` returns `successRate`, `timingWindow`, `maxJumpHeight`, `timeToLand`, `deaths` by spot, and the `ghosts` list with trails. Same seed always gives identical metrics.
- `ghostsFromRun(run, params, persona, n, seed)` shifts jump press/release frames of a recorded Run by persona offsets and replays it headless (used later for regression and before/after comparisons).
- `runGhostBatch(requests, options)` runs N ghosts × K param candidates across a 2–4 worker pool (`src/sim/ghost.worker.ts`) and falls back to the main thread if workers are unavailable or fail. Specs are sampled on the main thread and merged by index, so metrics are identical regardless of worker scheduling.
- The Ghost debug panel uses a fixed seed (`20261216`) and 300 ghosts; in headless Chrome the full run takes about 130–170 ms including worker startup.

### Nexus Auto API

- Server-side key only: copy `.env.example` to `.env` and set `FIREWORKS_API_KEY`. The key is read from `.env` by Vite's dev middleware or from the Vercel environment; it is never sent to the browser, logged, or committed. `.env` stays in `.gitignore`.
- `npm run dev` serves `/api/health`, `/api/diagnose`, `/api/propose` and `/api/refine` through Vite middleware that calls the same handlers as the Vercel functions in `api/`.
- Upstream call: `POST https://api.fireworks.ai/inference/v1/chat/completions` with `model: "auto"` and a 20 s total timeout (including retries and fallbacks).
- JSON only: tries `response_format: { type: "json_object" }`; if the API rejects it, falls back to extracting the JSON object from text (including fenced blocks).
- Zod validation rejects out-of-range values, unknown params/metrics/ops, wrong patch counts, bad contracts and missing plain-language constraints (e.g. “don't change jump height” requires a `maxJumpHeight` contract). Values are never clamped. On invalid output the model is retried once with the validation error included; then the endpoint returns a clear 502.
- Endpoints (POST JSON): `/api/diagnose` → `{ diagnosis, feelTerms }`; `/api/propose` → `{ patches (exactly 3), contracts, patchNotes }`; `/api/refine` → same shape as propose. Every success also returns `{ servedModel, latencyMs, promptTokens, completionTokens }`.
- UI: the temporary Ghost debug panel has a **Nexus check** button that calls `/api/propose` with the late-gap sample and shows the 3 patches, contracts, served model, latency and tokens. Each call adds a row to the **Router trace** at the top of the Inspector (`step`, served model, latency in ms).
- Tests in `server/nexus.test.ts` use zod samples and mocked fetch only — no network calls.

## Status

- [x] P0 · Project scaffold and 960x540 canvas shell
- [x] P1 · Deterministic engine, level and playable Canvas 2D rendering
- [x] P2 · Recording, replay and determinism tests
- [x] P3 · Death screen, scrub timeline and saved tests
- [x] P4 · Headless ghost trials, personas, worker pool and debug panel
- [x] P5 · Fireworks Nexus Auto API, validation, Nexus check and Router trace
- [ ] P6 · Full loop and before/after replay
- [ ] P7 · Regression and results
- [ ] P8 · Art and interface
- [ ] P9 · Demo hardening
