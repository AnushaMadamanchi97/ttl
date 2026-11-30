# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

TTL ("Time To Learn") is a browser game that teaches networking and cybersecurity by letting learners build networks and watch animated packets move through them. Single-player, desktop web only.

## Commands

- `npm run dev` — start the Vite dev server
- `npm run build` — type-check (`tsc -b`) then production build
- `npm test` — run the full Vitest suite once
- `npm run lint` — ESLint
- `npm run format` — Prettier, writes in place

Single test file: `npx vitest run tests/engine/placeholder.test.ts`
Tests by name pattern: `npx vitest run -t "pattern"`
Watch mode: `npx vitest` (omit `run`)

## Architecture

- `src/engine/` — pure TypeScript network simulation. Must not import React, `src/ui`, or browser APIs, so it can run in Node (including under tests) with no DOM. This is enforced by `eslint.config.js`: a scoped block for `src/engine/**` adds `no-restricted-imports` (blocks `react`/`react-dom`) and `no-restricted-globals` (blocks `window`, `document`, and the rest of `globals.browser`).
- `src/ui/` — React components. Entry point is `src/ui/main.tsx`, mounted into the `#root` element in `index.html`.
- `src/levels/` — level definitions as JSON data files, not code.
- `tests/` — mirrors the `src/` layout (e.g. `tests/engine/` for engine tests).

## Project rules

- `src/engine` must never import from `src/ui`, React, or browser APIs — it must run in Node too. The ESLint guard above enforces this; don't weaken it to work around an import.
- Every engine feature needs tests that check real networking behavior (e.g. actual packet routing/delivery outcomes), not just type-level or trivial assertions.
- Levels are data (JSON) in `src/levels`, not code.
- Attacks exist only inside the simulation and are taught from the defender's side — frame security content as defensive/educational, never as offensive tooling a learner could repurpose.
- Don't add new dependencies without asking first.
- The user is learning: briefly explain non-obvious decisions when you make them.
