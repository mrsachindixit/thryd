# Architecture — `thryd`

## 1. Tech Stack Decisions (Phase 0)

- **Language & Monorepo:** TypeScript everywhere with `pnpm` workspaces and `tsc -b` project references. Pi extensions and OpenCode plugins require TS/JS, so sharing `@thryd/core` across the standalone TUI and both host extensions avoids duplicating turn grouping, watchlist matching, search, git helpers, and exporters.
- **Runtime & Packaging:**
  - **Node.js (>= 20)** as the primary npm runtime (`npx thryd-cli`, `npm i -g thryd-cli`) bundled via `esbuild` into `packages/cli/dist/thryd.bundle.cjs` for fast cold start.
  - **Standalone Binaries:** Compiled in CI via `bun build --compile` targeting Linux (`x64`), macOS (`arm64`), and Windows (`x64`).
- **TUI Renderer:** Custom zero-dependency 2D character-cell `ScreenBuffer` with line/cell differential updates wrapped in **CSI 2026 synchronized output** (`\x1b[?2026h` ... `\x1b[?2026l`).
  - Why not Ink/React? Ink re-renders Yoga trees and struggles with 1,000-turn / 50k-step sessions; `ScreenBuffer` + virtualized slice layout renders a 1,000-turn / 50,000-step session well under the 100 ms cold-start budget and produces deterministic plain-text snapshots (`toPlainText()`) for golden UI tests without needing a TTY.
- **Tooling:** `vitest` for unit + golden UI tests, `@biomejs/biome` for linting/formatting, `smol-toml` for `config.toml` parsing, and `scripts/check-deps.mjs` to enforce package boundaries in CI.

## 2. Package Dependency Boundaries

```text
@thryd/core          (0 UI deps; pure domain model, grouper, watchlist, search, git, export)
   ▲
   ├── @thryd/adapter-claude    (CLI stream-json + ~/.claude/projects/*.jsonl)
   ├── @thryd/adapter-pi        (pi --mode rpc JSONL + ~/.pi/agent/sessions)
   ├── @thryd/adapter-opencode  (opencode run --format json / server SSE)
   ├── @thryd/adapter-agy       (agy -p stream-json + ~/.gemini/antigravity-cli/brain)
   ├── @thryd/tui               (ScreenBuffer, layout, Vim modal controller)
   ├── pi-thryd                 (Native Pi extension)
   └── opencode-thryd           (Native OpenCode plugin)
          ▲
          └── thryd (@thryd/cli — binds core + tui + all adapters)
```

Enforced on every `pnpm run lint` and CI run via `scripts/check-deps.mjs`.

## 3. Event Flow & Adapter Contract

```text
Backend CLI (claude / pi / opencode / agy) or Transcript (.jsonl)
   │  raw NDJSON / SSE
   ▼
Adapter Parser (parseClaudeRecord / parsePiRecord / parseOpenCodeRecord / parseAgyRecord)
   │  normalized AgentEvent union
   ▼
TurnGrouper (@thryd/core)
   │  ThreadSession -> ThreadTurn[] -> StepNode[] (with nested subagent children)
   ▼
applyHighlights() + searchTurns() + buildQuickfixList()
   │
   ▼
ThrydApp (@thryd/tui) -> buildThreadLayout() -> ScreenBuffer.diffFrom() -> Terminal
```

### Normalization Rules
1. Only genuine user messages (`UserPrompt`) start a new `ThreadTurn`. Claude `tool_result` messages (`role: "user"`) attach to the matching `StepNode` via `stepID`.
2. Subagent / `Task` tool calls carry `parentToolUseId` / `parent_tool_use_id` -> mapped to `parentStepID` and nested under `StepNode.children`.
3. Unknown content blocks or tool names are classified as `StepKind = "other"` and never dropped or fatal.

## 4. Interactive Permission Protocol

Verified against `claude --version` (`2.1.339`):
- `ClaudeBridge` spawns:
  `claude -p --output-format stream-json --input-format stream-json --verbose --permission-prompt-tool stdio --include-partial-messages --forward-subagent-text`
- When Claude needs tool authorization, stdout emits:
  `{"type":"control_request","request_id":"...","request":{"subtype":"can_use_tool","tool_name":"...","input":{...}}}`
- `ThrydApp` enters `APPROVAL` mode and renders an inline approval card (`[y]` allow once, `[a]` allow for session, `[n]` deny, `[d]` inspect).
- The decision is written back to `stdin` as:
  `{"type":"control_response","response":{"subtype":"success","request_id":"...","response":{"behavior":"allow"|"deny", ...}}}`

## 5. Git Snapshot & Safe Undo Design

- Before and after each live turn inside a git repository, `createGitSnapshot()` snapshots the working tree (tracked + untracked) using a temporary `GIT_INDEX_FILE` (`add -A` -> `write-tree` -> `commit-tree` -> `update-ref refs/thryd/<session>/<turn>-before|after`).
- The user's real `.git/index`, `HEAD`, branches, and `refs/stash` are never touched.
- `u` runs `git apply --check --reverse` before applying; if later turns modified overlapping lines, it reports the conflict and refuses rather than corrupting the working tree.

## 6. Host Extension APIs & Gaps (`pi-thryd` & `opencode-thryd`)

| Capability | Standalone `thryd` | `pi-thryd` (`@mariozechner/pi-coding-agent`) | `opencode-thryd` (`@opencode-ai/plugin`) |
| --- | --- | --- | --- |
| Turn grouping & `[+]` summary | Full interactive tree | Via `/thryd` summary & notifications | Via `formatThreadSummary()` / hooks |
| Event hooks | Full stream | `session_start`, `before_agent_start`, `tool_call`, `tool_result`, `agent_end` | `event` (`chat.message`, `message.updated`, `session.idle`, `session.error`), `tool.execute.before`, `tool.execute.after` |
| Watchlist auto-pinning (`★`) | Full inline pinned rows | `/thryd-pins` & included in `/thryd` | `formatPinnedSummary()` & included in summary |
| Deep search | Incremental `/` `?` with auto-expand | `/thryd-search <query>` | `search(query)` API |
| Quickfix files & errors | `Ctrl+G` / `:copen` drawer | `/thryd-files` | `getQuickfixList()` API |
| Markdown / HTML export + `--redact` | `:w` & `--export --redact` | `/thryd-export <file> [--redact]` | `exportSession(format, redact)` API |
| Modal Vim keymap & drawers | Full (`j/k`, `d`/`u`, `:copen`, `\|`) | Host owns primary TUI keymap | Host owns primary TUI keymap |
| Git per-turn net diff / undo | Full | Not hooked in host UI | Not hooked in host UI |

## 7. Multi-Backend Session Discovery & Repo Hygiene

- **Session Discovery (Read-Only):** `packages/cli` aggregates sessions across `listClaudeSessions()` (`~/.claude/projects`), `listPiSessions()` (`~/.pi/agent/sessions`), `listOpenCodeSessions()` (local OpenCode sessions directory), and `listAgySessions()` (`~/.gemini/antigravity-cli/brain`), preserving each session's `backend` for `--resume` and `:sessions` switching.
- **Privacy & Hygiene Guard:** `scripts/check-hygiene.mjs` runs on every `pnpm run lint`, CI job, and `.githooks/pre-commit` hook to prevent local paths, credentials, private `.local/` files, or non-personal git identities from entering repository history.
