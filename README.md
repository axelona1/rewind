# REWIND

> Play it. Break it. Fix it. Prove it.

REWIND is a web tool for tuning platformer game feel. Describe how a jump should feel, and a fast AI loop adjusts the mechanics, replays your exact inputs and proves the fix with hundreds of simulated players.

This repository is at **P0: project scaffold**. The game engine, recording, ghost simulations and Nexus endpoints are not implemented yet. See [`SPEC.md`](./SPEC.md) for the full product spec (in Spanish).

## Requirements

- Node.js 20 or newer
- npm

## Scripts

```bash
npm install      # install dependencies
npm run dev      # start Vite dev server and open the 960x540 stage canvas
npm run build    # type-check and build the production bundle into dist/
npm test         # run the Vitest suite once
npm run preview  # preview the production build locally
```

## Layout

```text
src/
  engine/   deterministic simulation (no DOM access)
  render/   Canvas 2D drawing
  ui/       panels, timeline, buttons
  sim/      Web Worker for headless ghost runs
server/     small Node endpoints
api/        Vercel Functions entrypoints (re-export from server/)
```

`server/health.ts` is the first endpoint. It is exposed as a Vercel Function at `/api/health` via `api/health.ts`.

## Status

- [x] P0 · Project scaffold and 960x540 canvas shell
- [ ] P1 · Deterministic engine
- [ ] P2 · Recording, replay and determinism test
- [ ] P3 · Death and timeline
- [ ] P4 · Ghosts and metrics
- [ ] P5 · Nexus API
- [ ] P6 · Full loop and before/after replay
- [ ] P7 · Regression and results
- [ ] P8 · Art and interface
- [ ] P9 · Demo hardening
