# REWIND

> Play it. Break it. Fix it. Prove it.

REWIND is a web tool for tuning platformer game feel. You play a short deterministic level. When you die, you describe what felt wrong in plain language ("late jumps feel unfair, don't change jump height"). An ultra-fast AI loop on Fireworks Nexus Auto proposes patches with testable contracts, replays your exact inputs and hundreds of simulated ghost players, checks regressions against saved runs, and shows an honest before/after result.

## The problem

Tuning how a platformer feels is trial and error. You change a number, play again, and hope the jump feels better without breaking another gap. Worse, "floaty" and "unfair" are design words, not slider values. REWIND turns each failed jump into a test: it translates designer language into concrete mechanics and contracts, proves the fix with simulated players, and replays the exact same keys before and after so you can see what changed.

## Run locally

Requirements: Node.js 20 or newer and npm.

```bash
npm install
cp .env.example .env
# edit .env:
# FIREWORKS_API_KEY=...   (server-side only, never sent to the browser)
# DEMO_ACCESS_CODE=...    (required on every /api route)
npm run dev
```

Open the local URL Vite prints. To use the AI panel, open it with `?code=<your DEMO_ACCESS_CODE>` once, for example:

```text
http://localhost:5173/?code=your-access-code
```

The client reads the code once from the URL, keeps it in `sessionStorage`, removes it from the address bar and sends it in the `X-Demo-Access-Code` header. Without a valid code the game, timeline, ghosts and saved runs still work, and the AI panel shows: **AI fixes need the access code from the submission**.

### Demo presets

Use the **Demo** menu in the top bar for three one-click scenarios. Each loads a death recorded with scripted inputs through the real engine and fills in the design request; you still press **Submit request** and the AI loop runs for real.

| Preset | Recorded death | Request |
| --- | --- | --- |
| Late jump | `late-gap`, jump pressed 2 frames after leaving the ledge | late jumps feel unfair, don't change jump height |
| Floaty jump | `long-gap`, early jump release on the 150 px gap | the jump feels too floaty, keep the same height |
| Hard but fair | `dash-gap`, no dash across the 210 px pit | make this gap hard but fair: 60-70% success for average players |

If a Nexus call fails or takes more than 20 seconds (and the loop itself is capped at 30 seconds / 3 rounds, with a third refine round only when time allows), REWIND shows a clear error with a **Retry** button and never presents cached or fake results. If no candidate passes all contracts, the closest failed patch is shown and clearly marked **NO PASSING PATCH — CLOSEST FAILED**.

### Play controls

| Key | Action |
| --- | --- |
| `←` `→` | Run — or scrub one frame at a time while dead |
| `Z` | Jump (hold for full height, release early to cut it) |
| `X` | Dash (once per airtime, refreshed on landing) |
| `R` | Restart from the start |
| `P` | Replay the latest saved Run |

## Deploy on Vercel

The repository includes `vercel.json`, so the Vite frontend and the `/api/*` functions deploy together.

1. Import the repository into Vercel.
2. Set the environment variables in **Project Settings → Environment Variables** for Production (and Preview if desired):
   - `FIREWORKS_API_KEY` — Fireworks API key, server-side only.
   - `DEMO_ACCESS_CODE` — the code testers must pass as `?code=...`.
3. Deploy. The share link is `https://<your-deployment>/?code=<DEMO_ACCESS_CODE>`.

`vercel.json` uses the Vite framework preset (`npm run build`, output `dist/`) and gives the API functions a 30 second `maxDuration` (a single Nexus call can take up to 20 seconds). The Vercel functions in `api/` re-export the same Web-standard handlers used by the Vite dev middleware.

### API protection

- Every `/api/*` route (`/api/health`, `/api/diagnose`, `/api/propose`, `/api/refine`) requires the `X-Demo-Access-Code` header matching the server-only `DEMO_ACCESS_CODE`. Missing or invalid codes get `401` with the access message.
- Best-effort per-IP rate limit in the server handlers: at most **20 AI loops per IP per hour**. One loop is counted once across its diagnose/propose/refine calls via an `X-Loop-Id` header; requests without a loop id each count as one loop.
- Request bodies are capped at 32 KB and the design request text is capped at 500 characters.
- The Fireworks API key and the access code are never logged or returned to the browser.

## Architecture

```text
src/
  engine/    Deterministic 60 Hz simulation (no DOM, no Date.now, no Math.random):
             fixed-step physics, 13 tunables with min/max ranges, 32x18 tile level,
             4 problem spots, input recording/replay, state hashing
  render/    Stateless Canvas 2D rendering: night forest, spirit player, ghost trails,
             split BEFORE/AFTER replay
  sim/       Headless ghost simulation in Web Workers (2–4 worker pool + fallback):
             seeded personas (novice/average/expert), scripted spot trials, timing
             windows, contracts, regression checks, seeded PRNG
  ui/        DOM shell: playtest loop, scrub timeline, Inspector, fix loop, Router trace,
             presets, About panel, access-code handling, export JSON
  presets/   Recorded preset Runs (scripted inputs through the real engine) as JSON
server/      Web-standard API handlers, Fireworks client, zod schemas/prompts,
             access-code check, best-effort rate limiter, dev middleware adapter
api/         Vercel Function entrypoints re-exporting the server handlers
vite.config.ts  Loads .env server-side and mounts the same /api handlers for dev
```

### Engine

`step(state, input, params, level)` advances exactly one 1/60 s frame and returns a new state. Inputs are bitmasks (left, right, jump, dash). Every live run records the per-frame input mask from spawn to death or goal as a `Run { id, levelId, params, inputs, events, result, deathSpotId? }`. Replays are deterministic and covered by tests.

The level has four problem spots: `late-gap`, `long-gap`, `low-ceiling`, and `dash-gap`. All 13 tunables live in `MECHANICS_PARAMS` with min/max ranges (`coyoteFrames` and `jumpBufferFrames` default to 0).

### Ghosts and evaluation

Ghosts replay a spot trial or a recorded Run with seeded timing offsets per persona: novice (late and imprecise), average, and expert (precise). 300 ghosts per persona/spot run in parallel Web Workers with deterministic seeded sampling, so the same seed always produces the same metrics. Local evaluation checks every contract (`maxJumpHeight`, `successRate`, `timingWindow`, `timeToLand`), ranks passing patches by smallest change, and replays every saved test as a regression guard (a drop over 5 points fails the patch).

### Server and Nexus

The browser only calls `/api/diagnose`, `/api/propose`, and `/api/refine`. The server validates requests with zod (ranges, unknown params, contract shapes, plain-language constraints such as preserving jump height), calls Fireworks, validates the model JSON, retries once with the validation error if needed, and returns the validated payload plus router metadata (`servedModel`, `latencyMs`, token counts). The API key lives only in the server environment.

## How Nexus is used

Inside REWIND, the server calls the OpenAI-compatible Fireworks endpoint `https://api.fireworks.ai/inference/v1/chat/completions` with `model: "auto"` (Nexus Auto, open-weight models only). Each fix loop uses three steps: diagnose the death, propose 3 patches + contracts, and refine failed candidates for up to 3 rounds. Every response reports the model that actually served it; the **Router trace** panel shows each step, served model and latency. Nothing is forced or mocked in the app path: what Nexus returns is what the panel shows.

REWIND itself was also built during the hackathon with OpenCode connected to Nexus Auto (open-weight models only).

## Testing

```bash
npm test          # Vitest suite: engine determinism, sim/evaluation, UI helpers, server handlers
npm run build     # tsc --noEmit && vite build
```

Server tests use mocked fetch only (no network). They cover zod validation, retries, timeout handling, access-code rejection on every `/api` route, the 20-loop rate limit, oversized bodies and request text length. The bundled preset JSON files are validated against deterministic engine replay in the test suite.

## AI assistance disclosure

Built during the Fireworks Ultra-fast Buildathon (Dec 14-20, 2026). Code generated with OpenCode on Nexus Auto (open-weight models). Planning and spec written with help from Claude.

## Status

- [x] P0 · Project scaffold and 960x540 canvas shell
- [x] P1 · Deterministic engine, level and playable Canvas 2D rendering
- [x] P2 · Recording, replay and determinism tests
- [x] P3 · Death screen, scrub timeline and saved tests
- [x] P4 · Headless ghost trials, personas, worker pool and debug panel
- [x] P5 · Fireworks Nexus Auto API, validation, Nexus check and Router trace
- [x] P6 · Full loop and before/after replay
- [x] P7 · Regression and results
- [x] P8 · Art and interface
- [x] P9 · Demo hardening: presets, honest errors/retry, access code, limits, About panel, README, Vercel config
