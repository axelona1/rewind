# REWIND — Progress Handoff

Read `SPEC.md` (Spanish, product spec) and `README.md` first. Stack: Vite 8 + TypeScript 7 + Canvas 2D + Vitest 5 + zod 4. No UI framework. Git repo is on `main`; last feature commit before this update: `a5bdd7f`.

## What is done

- **P0 — Scaffold:** Vite/TS/Vitest project, 960x540 canvas shell, `src/engine`, `src/render`, `src/ui`, `src/sim`, `server/`, `api/`, README stub, `.gitignore`.
- **P1 — Engine + playable level:** deterministic 60 Hz platformer (`src/engine`), 13 tunables in `MECHANICS_PARAMS`, 32x18 tile level, Canvas renderer, controls `← →`, `Z` jump, `X` dash, `R` restart, soft player glow + debug overlay.
- **P2 — Recording/replay:** `Run` recorder + event log, `simulateRun`, `stateAtFrame`, `hashState`, `RunStore` (last 10 Runs in memory + `localStorage` `rewind.runs.v1`), `P` replay with `REPLAY` badge + frame counter. Determinism tests pass.
- **P3 — Death review:** death freezes on the death frame; bottom timeline shows last 3 s (max 180 ticks) with event icons/labels; click/drag/arrow scrubbing redraws `stateAtFrame` + faint path trail; measured ledge/jump bracket; Inspector death stats, request box + chips, “Save as test” (persisted in `rewind.tests.v1`), submit stores request and shows “AI fix coming soon”.
- **P4 — Ghosts:** spot trials + `timingWindow`, seeded personas/PRNG, `runGhosts`, `ghostsFromRun`, 2–4 Web Worker pool + main-thread fallback, temporary Ghost debug panel (300 ghosts, seed `20261216`, up to 30 translucent trails).
- **Level fix:** `long-gap` and `low-ceiling` are now real gaps with limited windows; `late-gap` and `dash-gap` windows unchanged; whole level still completable.
- **P5 — Nexus API:** `/api/diagnose`, `/api/propose`, `/api/refine` via shared Web-standard handlers (Vite dev middleware + Vercel functions), zod validation, retry once with validation error, `response_format` fallback, 20 s timeout, router metadata. UI: **Nexus check** button in Ghost debug (late-gap sample) and **Router trace** at the top of the Inspector.
- **P6 — Fix loop + split replay:** Inspector submit runs diagnose → propose → simulate 3 patches with ghosts + local contracts → refine up to 3 rounds / 20 s (live counter with real simulations + elapsed) → pick passing patch → split BEFORE/AFTER replay of the exact recorded inputs with per-persona rates and timing windows → Accept / Revert / Try again. Router trace records diagnose, propose and refine calls.
- **P6 fixes from testing:**
  - **Honest AFTER label:** green "Cleared" only when the exact recorded inputs clear the spot with the patched params; otherwise amber "Still falls" with a line like "Your exact inputs still fall (jump pressed 15 frames late), but 74.0% of average ghosts now clear it." (canvas pane + split card).
  - **Smallest fix wins:** passing patches are ranked by change size (`patchChangeSize` = sum of |new − old| / (max − min) over changed params); average-persona success is only the tie-breaker. Change size is shown in the UI (status line + per candidate). `/api/propose` and `/api/refine` prompts now ask for the smallest change that satisfies the request and to avoid extreme values / trivially easy fixes.
- **P7 — Regression & results:**
  - Every saved test is replayed per candidate patch: average-persona ghosts on its spot trial + persona ghosts replaying the recorded Run + one exact-input replay. A drop > 5 points in either ghost rate fails the test with e.g. "breaks low-ceiling: 27.0% → 0.0%"; the patch is red in the UI and never selected. Run replays go through the same worker pool (`runRunGhostBatch`, `simulate-run` worker message).
  - **Regression section** lists every saved test with pass/fail for every candidate patch (all rounds), marking the selected one; failing patches show their red reason (broken tests + failed contracts) and change size.
  - **Per-persona results card** (before → after) + **timing-window bars** (one cell per offset −12..+12) in the split summary under the canvas, using the selected patch; split canvas shows the same data.
  - **Patch notes** in designer language + **diff table** (Param | Old | New) of changed params.
  - **Export JSON** button downloads `rewind-<spot>-<patch>.json` with accepted params, patch notes, contracts, regression results, per-persona metrics and loop stats (`src/ui/exportPatch.ts`).
  - **Router trace model chips:** one colored chip per distinct served model, shown when different steps were served by different models; row dots match the chip color.
- **P8 — Showcase polish + pre-showcase checks (tag `showcase-v1` marks the commit before this):**
  - **Mock audit:** no mocked/fake API responses in app code paths. The only mocks are in `server/nexus.test.ts` (`fetchImpl` mocked in tests); browser code always calls real `/api/diagnose`, `/api/propose`, `/api/refine`, and Vite middleware/Vercel handlers always call the Fireworks Nexus endpoint with the server-side key.
  - **Live counter:** measures real wall time of the whole loop and splits it: `Round N · X simulations · total s` / `AI x.x s · simulation y.y s` (AI = time awaiting Nexus calls, simulation = remaining loop wall time; baseline is sequential after diagnose so the two partition wall time). Final result meta and export JSON (`loop.aiMs`, `loop.simMs`) include the same split.
  - **Dev toggle:** temporary Ghost debug panel is hidden by default behind a small `Dev` button in the top bar (`data-action="toggle-dev"`); toggling shows the panel and opens the details.
  - **Look/layout:** graphite background, electric cyan accents, coral BEFORE, mint AFTER, amber partial results, consistent spacing/type. Inspector pinned top block has Router trace + live counter, then diagnosis → patch → contracts → regression → results (actions/status). Game centered, timeline at the bottom.
  - **Game renderer:** night forest with layered parallax silhouettes/stars/fireflies, glowing spirit player with wispy tail, deterministic particles on jump and landing, soft coral/mint ghost trails.
  - **Split replay:** each half zooms a camera onto the death spot (with gentle follow so the spirit stays in frame) and draws up to 30 soft ghost trails per half (coral failures, mint successes) with legend; slide/fade opening transition + stage glow.
  - **Counter highlight:** short CSS pulse when each round ends.
  - Verified end-to-end with the real Nexus API in Chrome (late-gap death → diagnose → propose → 3,600 simulations → passing patch → split BEFORE/AFTER), at 1920x1080 and 1280x720 (no page scroll at either size; Inspector scrolls internally).
- **Tests:** `npm test` = 13 files, 69 tests passing. Server tests use mocked fetch only, no network.

## Architecture

- `src/engine/` — pure deterministic simulation, no DOM/time/random:
  - `step.ts`: `step(state, input, params, level)` → next state (1/60 s); `stepWithEvents(...)` also returns frame events + `lastSpotId`.
  - `state.ts`: `SimState`, `createInitialState(level)`.
  - `mechanics.ts`: `MECHANICS_PARAMS` (min/max/default/step/integer), `DEFAULT_MECHANICS_PARAMS`, `MECHANICS_PARAM_KEYS`.
  - `level.ts`: `LEVEL` tile grid, `spots` (id + trigger rect), `tileAt`, `rectsOverlap`, `getSpotForRect`.
  - `events.ts`, `input.ts`, `constants.ts`.
  - `run.ts`: `createRunRecorder`, `simulateRun(run, params, level)`, `stateAtFrame(run, params, level, frame)`, `hashState(state)`.
- `src/render/` — `canvas.ts` (`setupStageCanvas`, `renderGame(ctx, state, level, options)`; options: `replay`, `inspect`, `trail`, `ghosts`), `stage.ts` (`STAGE_WIDTH=960`, `STAGE_HEIGHT=540`).
- `src/ui/` — `app.ts` mounts everything; `game.ts` fixed-step accumulator loop, recording, replay, death review scrubbing, ghost overlay, split replay; `timeline.ts` scrub timeline; `panels.ts` Inspector + Router trace (model chips) + fix result (diagnosis, patch notes, diff table, contracts, regression per candidate, Accept/Revert/Try again/Export JSON); `fixLoop.ts` full loop controller; `fixTypes.ts` `FixOutcome` + `CandidateSummary`; `afterVerdict.ts` honest AFTER verdict (`buildAfterVerdict`, green/amber accent); `exportPatch.ts` JSON payload + browser download; `splitSummary.ts` BEFORE/AFTER cards with before → after persona rates, timing-window bars and AFTER verdict; `ghostDebug.ts` Ghost debug + Nexus check; `runStore.ts` runs/saved tests + localStorage; `deathReview.ts`, `buttons.ts`, `paramsStore.ts`.
- `src/sim/` — `trials.ts` (`createTrial`, `simulateTrialGhost`, `timingWindow`), `ghosts.ts` (`sampleGhostSpecs`, `sampleRunGhostSpecs`, `runGhosts`, `ghostsFromRun`, `simulateRunGhostSpec`, `replayExactRun`, `runMetricsFromGhosts`, `shiftRunInputs`; run replays stop once the target spot exit is crossed and grounded), `ghostPool.ts` (`runGhostBatch`, `runRunGhostBatch`, `runGhostsAsync`; shared 2–4 worker pool for spot and run ghosts), `ghost.worker.ts` (`simulate` + `simulate-run`), `evaluate.ts` (contracts, `patchChangeSize`, `selectBestEvaluation`), `regression.ts` (`summarizeRegression`, `REGRESSION_DROP_LIMIT = 0.05`), `personas.ts` (`PERSONAS`), `prng.ts` (`mulberry32`, `sampleNormal`), `types.ts`.
- `server/` — `schemas.ts` (zod inputs/outputs + `validateProposeOutput` + `detectRequestConstraints`), `fireworks.ts` (`requestNexusJson`, `extractJsonObject`, `getFireworksApiKey`), `prompts.ts`, `http.ts`, `diagnose.ts` / `propose.ts` / `refine.ts` (`createXHandler` + `POST`), `viteApi.ts`, `health.ts`.
- `api/` — Vercel entrypoints re-exporting `POST` from `server/*` (`maxDuration = 20` on the three Nexus routes) and `GET` for health.
- `vite.config.ts` — loads `.env` server-side and mounts `/api/*` middleware using the same handlers as Vercel.

## Conventions / rules

- **Determinism:** never use `Date.now`, `Math.random`, `performance.now`, DOM or RAF inside `src/engine` or pure `src/sim` logic. Simulation advances in whole 60 Hz steps from an accumulator; units are px/frame.
- **PRNG:** all ghost sampling uses seeded `mulberry32` (`src/sim/prng.ts`). Specs are sampled on the main thread and merged by index, so worker count/scheduling never changes metrics.
- **Params:** every tunable lives in `MECHANICS_PARAMS`; values must stay inside min/max and integer params must stay integer. Do not clamp silently in API validation.
- **Nexus key:** lives only in local `.env` (`FIREWORKS_API_KEY`) or Vercel env. `.env` is gitignored; `.env.example` is tracked with an empty value. **Never print, log, return or commit the key.** Client bundle must not reference `FIREWORKS_API_KEY`.
- **API local/prod:** `npm run dev` serves `/api/diagnose|propose|refine` through Vite middleware; Vercel runs the same handlers from `api/*.ts`. Upstream: `https://api.fireworks.ai/inference/v1/chat/completions`, `model: "auto"`, total 20 s deadline (covers retry/fallback).
- **JSON validation:** try `response_format: {type:"json_object"}`, fallback to extracting JSON from text. Zod rejects bad shapes/unknown params/metrics/ops/out-of-range; one retry includes the validation error, then clear 502. Plain-language constraints such as “don't change jump height” require a `maxJumpHeight` contract. Success responses add `{servedModel, latencyMs, promptTokens, completionTokens}`.
- **Commands:** `npm install`; `npm run dev`; `npm test`; `npm run build`; `npm run preview`. Vite 8 currently prints a harmless warning about extensionless imports in config/server.

## Level and timing windows (default params)

Grid 32x18, tile 30 px. Start `(36, 360)`; floor top y=390; goal `{x:930,y:414,w:18,h:66}` on cols 30–31 (top y=480).

- **late-gap** — cols 3–5, pit x=90..180 (90 px); trigger x=90..180. Window **-12..0 (13 frames)**; `coyoteFrames: 4` → **-12..+4 (17 frames)**. Reference = leaving ledge.
- **long-gap** — cols 10–14, pit x=300..450 (150 px), lands on raised pillar col 15 (top y=330); trigger x=300..450. Window **-6..0 (7 frames)**; needs full-height held jump (119.5 px); early release falls short. Reference = reaching x=300.
- **low-ceiling** — cols 16–20, pit x=480..630 (150 px) under ceiling bottom y=210 (cols 16–21 rows 0–6; col 22 ceiling bottom y=330); lands on cols 21–22 (top y=390); trigger x=480..630. Window **-1..0 (2 frames)**; default arc is cut to 90 px; `jumpVelocity: 12.1` (~+10%) → **0 frames**. Reference = leaving pillar ledge x=480.
- **dash-gap** — cols 23–29, pit x=690..900 (210 px) under 1-tile ceiling bottom y=360; landing cols 30–31 (top y=480); trigger x=690..900. Approach floor cols 21–22; trial starts at x=662, y=360; reference = leaving ledge + 12. Window **-3..+3 (7 frames)**; default dash = 132 px / 12 frames; `dashDistance: 120` or `gravityDown: 0.92` → **0 frames**.
- Playthrough bot lives in `src/engine/engine.test.ts` (`runScriptedPlaythrough`) and `src/engine/run.test.ts` (`recordGoalRun`). Keep these, trial tests and `canCrossDashGap` in sync if geometry changes.

## Known issues / open TODOs

- **P9 not started:** presets, robust error/retry UI, About/disclosure, full English README, Vercel deploy.
- Real Nexus output can vary in patch names/contracts; validation/retry handles bad shapes. `refine` can take ~10 s (still within 20 s). Local Nexus check needs the key in `.env`.
- Fix loop verified end-to-end in the browser with mocked `/api/diagnose` + `/api/propose` earlier, and again after P8 against the live Nexus API (late-gap death → diagnose/propose → split replay); saved low-ceiling test → jumpVelocity 12.1 candidate red ("breaks low-ceiling: 27.0% → 0.0%") and not selected; smallest passing patch selected over a higher-success larger one; amber AFTER when exact inputs still fall; export download contains params/notes/contracts/metrics/loop timing split.
- Router trace shows model chips only when ≥ 2 distinct served models were seen (`error` responses are not counted as models).
- The submitted death run is auto-saved as a test, so it also appears in the Regression section alongside earlier saved tests (its spot trial rates mirror the main metrics; its ghost replay uses the recorded inputs).
- Inspector body scrolls internally at 1280x720; Router trace + counter stay pinned at the top. Saved runs/tests and the Regression section are below the fold.
- `low-ceiling` window is intentionally very tight (2 frames); `dash-gap` trial phase is sensitive to the exact approach-floor start (x=662) and col 22 ceiling — retune tests if those tiles change.
- External Playwright verification scripts live outside the repo (temp), not in `npm test`.
