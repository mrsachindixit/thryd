# Contributing to `thryd`

Thank you for your interest in contributing to `thryd`!

## Prerequisites

- **Node.js >= 20**
- **pnpm 10+** (`corepack enable`)
- Optional: **Bun** (for building standalone OS binaries) and **VHS** (for regenerating `demo.gif`)

## Quick Dev Setup

```bash
git clone https://github.com/mrsachindixit/thryd.git
cd thryd
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run build
pnpm run test
```

## Architecture & Package Boundaries

`thryd` enforces strict one-way dependencies via `scripts/check-deps.mjs` (run in `pnpm run lint` and CI):

- **`@thryd/core`** — Pure domain model, turn grouper, watchlist matcher, search, git snapshots, redaction, Markdown/HTML export. **Zero terminal/UI imports.**
- **`@thryd/adapter-claude`**, **`@thryd/adapter-pi`**, **`@thryd/adapter-opencode`** — Backend parsers, session discovery, and subprocess/RPC/SSE bridges. Depend **only** on `@thryd/core`.
- **`@thryd/tui`** — Zero-dependency differential `ScreenBuffer` renderer and modal Vim/Mutt controller. Depends **only** on `@thryd/core`.
- **`pi-thryd`**, **`opencode-thryd`** — Native host extensions built on `@thryd/core`.
- **`thryd` (`packages/cli`)** — CLI entrypoint binding `@thryd/core`, `@thryd/tui`, and all adapters.

## Adding a New Backend Adapter

1. Create `packages/adapter-<name>` depending only on `@thryd/core`.
2. Implement a stateless/stateful parser translating raw backend events into the normalized `AgentEvent` union.
3. Add a fixture in `fixtures/<name>-session.jsonl` and unit tests verifying raw events -> `ThreadTurn[]` (never call a live LLM in tests).
4. Wire the bridge + session discovery into `packages/cli/src/cli.ts` and register the package boundary in `scripts/check-deps.mjs`.

## Local / Private Scratchpad

Put any personal notes, local transcripts, or temporary scripts in `.local/` (gitignored). Run `pnpm run check:hygiene` before pushing to verify no local paths or private files are present.
