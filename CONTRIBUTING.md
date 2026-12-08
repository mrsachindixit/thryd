# Contributing to `thryd`

Thank you for your interest in contributing to `thryd`!

## Prerequisites

- **Node.js >= 20**
- **pnpm 10+** (`corepack enable`)
- Optional: **Bun** (for building standalone OS binaries) and **VHS** (for recording `demo.gif`)

## Quick Dev Setup

```bash
git clone https://github.com/mrsachindixit/thryd.git
cd thryd
pnpm install
pnpm run setup:git    # Configures local git hooks (.githooks/pre-commit) & line endings
pnpm run lint         # Biome + dependency boundary check + hygiene/privacy guard
pnpm run typecheck
pnpm run build
pnpm run test         # Unit, integration, perf & golden UI tests (zero live LLM calls)
```

## Architecture & Package Boundaries

`thryd` enforces strict one-way dependencies via `scripts/check-deps.mjs` (run in `pnpm run lint` and CI):

- **`@thryd/core`** — Pure domain model, turn grouper, watchlist matcher, search, git snapshots, redaction, Markdown/HTML export. **Zero terminal/UI imports.**
- **`@thryd/adapter-claude`**, **`@thryd/adapter-pi`**, **`@thryd/adapter-opencode`**, **`@thryd/adapter-agy`** — Backend parsers, read-only session discovery, and subprocess/RPC/SSE bridges. Depend **only** on `@thryd/core`.
- **`@thryd/tui`** — Zero-dependency differential `ScreenBuffer` renderer and modal Vim/`mutt` controller. Depends **only** on `@thryd/core`.
- **`pi-thryd`**, **`opencode-thryd`** — Native host extensions built on `@thryd/core`.
- **`thryd` (`packages/cli`)** — CLI entrypoint binding `@thryd/core`, `@thryd/tui`, and all adapters.

## Adding a New Backend Adapter

1. Create `packages/adapter-<name>` depending only on `@thryd/core`.
2. Implement a parser translating raw backend events into the normalized `AgentEvent` union.
3. Add a sanitized fixture in `fixtures/<name>-session.jsonl` and unit tests verifying raw events -> `ThreadTurn[]` (never call a live LLM in tests).
4. Wire the bridge + read-only session discovery into `packages/cli/src/cli.ts` and register the package boundary in `scripts/check-deps.mjs`.

## Local / Private Scratchpad & Pre-Commit Hygiene Guard

- Keep any personal notes, local transcripts, or temporary test outputs inside **`.local/`** (or `private/`, `tmp/`, `scratch/`) — all are strictly gitignored.
- Optionally add machine-specific usernames, paths, or private strings (one per line) to `.local/privacy-blocklist.txt` (gitignored).
- `scripts/check-hygiene.mjs` runs on every `pnpm run lint`, CI job, and `.githooks/pre-commit` hook to verify no local paths, private keys, tokens, `.local/` files, or misconfigured local Git identities enter commit history.
- Regenerate all TrueColor SVG screenshots anytime after TUI layout changes with `pnpm run screenshots`.
