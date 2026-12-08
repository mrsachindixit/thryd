<div align="center">

# `thryd`

**Forum-Threaded Terminal UI for AI Coding Agents**

*Reddit / HN indentation · `mutt` / `vim` ergonomics · Works with Claude Code, Pi, OpenCode & Antigravity CLI (`agy`)*

[![License: MIT](https://img.shields.io/badge/License-MIT-a6e3a1?style=flat-square)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D20-89b4fa?style=flat-square)](./package.json)
[![Backends](https://img.shields.io/badge/Backends-Claude_·_Pi_·_OpenCode_·_agy-cba6f7?style=flat-square)](./docs/BACKENDS.md)
[![Zero Telemetry](https://img.shields.io/badge/Privacy-Zero_Credentials_·_Zero_Telemetry-f9e2af?style=flat-square)](./SECURITY.md)

[Visual User Guide](./docs/USER_GUIDE.md) · [Backends & Extensions](./docs/BACKENDS.md) · [Architecture](./ARCHITECTURE.md) · [Workspace & Privacy](./docs/WORKSPACE_AND_PRIVACY.md)

</div>

---

## Why `thryd`?

AI coding CLIs dump prompts, internal reasoning, file reads, edit diffs, and shell logs into one flat chronological wall of text. **`thryd` restructures every turn into a clean, collapsible forum thread:**

- **Your prompt** is the top-level post (`@you`).
- **All intermediate thinking, file reads, edits, and bash steps** collapse into a single `[+]` summary bar — while critical test runs, errors, and sensitive file edits stay **pinned above the fold with `★`**.
- **The agent's final response** sits cleanly right below (`@claude` / `@pi` / `@opencode` / `@agy`).
- **`thryd` is a front-end, not a replacement** — it drives your own installed `claude`, `pi`, `opencode`, or `agy` CLI so your tools, MCP servers, `CLAUDE.md` / `GEMINI.md`, auth, and sessions stay intact.

```text
┌─ thryd ─────────────────────────────────────── backend: claude · main* ─┐
│                                                                         │
│  @you · 2m ago                                                          │
│  Fix the 401 token refresh race condition in src/auth/session.ts        │
│  │                                                                      │
│  ├─▶ [+] 4 steps · 1 read · 1 edit · 1 bash (12.0s)      [Enter: open]  │
│  │   └── ★ Bash: npm test -- session.test.ts  ✓ exit 0      [PINNED]    │
│  │                                                                      │
│  └─▶ @claude · 1m ago                                                   │
│      Fixed the race condition by adding an in-flight `refreshPromise`   │
│      lock in `refreshAccessToken()`. All 14 auth tests pass.            │
│                                                                         │
│ ─────────────────────────────────────────────────────────────────────── │
│                                                                         │
│  @you · just now                                                        │
│  Add a unit test for two simultaneous expired requests                  │
│  │                                                                      │
│  ├─▼ [-] 4 steps · 1 read · 1 edit · 1 bash                             │
│  │   ├── Thinking: Need to mock fetch and trigger parallel calls...     │
│  │   ├── Read src/auth/session.test.ts (lines 1-95)                     │
│  │   ├── Edit src/auth/session.test.ts (+28 -2)                         │
│  │   └── ★ Bash: npm test -- session.test.ts  ✓ exit 0 (1.8s) [PINNED]  │
│  │                                                                      │
│  └─▶ @claude · just now                                                 │
│      Added `"deduplicates concurrent refresh calls"` and verified pass. │
│                                                                         │
├─────────────────────────────────────────────────────────────────────────┤
│ NORMAL │ Thread 2/2 │ 12.4k tok · $0.08 │ [j/k] move [Enter] fold [i]   │
└─────────────────────────────────────────────────────────────────────────┘
```

> **Record the animated demo GIF locally:** run `vhs demo.tape` (see [demo.tape](./demo.tape)).

---

## Install

```bash
# Run immediately with npx
npx thryd

# Or install globally
npm install -g thryd

# Native Pi Coding Agent extension
pi install npm:pi-thryd

# Native OpenCode plugin
npm install opencode-thryd
```

Prebuilt single-file executables for **Linux (`x64`)**, **macOS (`arm64`)**, and **Windows (`x64`)** are published on [GitHub Releases](https://github.com/mrsachindixit/thryd/releases) via [release.yml](./.github/workflows/release.yml).

---

## 30-Second Quickstart

```bash
# 1. Inspect an included offline transcript (zero tokens spent!)
thryd --view fixtures/sample-session.jsonl

# 2. Launch an interactive session (auto-detects claude, pi, opencode, or agy on PATH)
thryd

# 3. Pick a backend explicitly or start with an initial prompt
thryd --backend claude "Fix the 401 token refresh race condition"
thryd --backend pi
thryd --backend opencode
thryd --backend agy

# 4. Resume an existing session (read-only on native session files)
thryd --resume <session-id>

# 5. Export a shareable thread for PRs/issues with secret & path redaction
thryd --view fixtures/sample-session.jsonl --export thread.md --redact
thryd --view fixtures/sample-session.jsonl --export thread.html --redact
```

---

## Architecture at a Glance

One shared, zero-UI `@thryd/core` engine powers all three standalone backend adapters **and** both native host extensions:

```mermaid
flowchart LR
    C[Claude Code CLI] --> AC["@thryd/adapter-claude"]
    P[Pi CLI] --> AP["@thryd/adapter-pi"]
    O[OpenCode CLI / SSE] --> AO["@thryd/adapter-opencode"]
    A[Antigravity CLI agy] --> AA["@thryd/adapter-agy"]

    AC --> CORE["@thryd/core\n(ThreadTurn · Watchlist · Search · Git Undo · Export)"]
    AP --> CORE
    AO --> CORE
    AA --> CORE

    CORE --> TUI["thryd Standalone TUI\n(@thryd/tui · <100ms for 1k turns)"]
    CORE --> PI["pi-thryd\n(Native Pi Extension)"]
    CORE --> OC["opencode-thryd\n(Native OpenCode Plugin)"]
```

---

## Keybinding Cheat Sheet (`NORMAL` Mode)

| Key | Action |
| --- | --- |
| `j` / `k` / `↓` / `↑` | Move focus between posts, sub-threads, and steps (`{count}j` supported) |
| `J` / `K` / `]` / `[` | Jump to next / previous top-level turn |
| `Enter` / `Space` / `za` | Toggle sub-thread fold or open syntax-highlighted step diff/output drawer |
| `zM` / `zR` | Collapse all / expand all sub-threads |
| `gg` / `G` | Jump to first turn / latest turn (and resume follow mode) |
| `Ctrl+D` / `Ctrl+U` | Half-page down / up |
| `/` / `?` / `n` / `N` / `*` | Deep regex search across prompts, replies, thinking, and **collapsed** tool output |
| `m{a-z}` / `'{a-z}` | Set / jump to persistent Vim mark |
| `Ctrl+P` | Fuzzy turn picker (`Tab` switches to multi-backend sessions picker) |
| `Ctrl+G` / `:copen` | Quickfix drawer for touched files & failed commands (`o` opens in `$EDITOR`) |
| `d` / `u` | Per-turn net git diff / conflict-checked turn revert (never touches `git stash` or index) |
| `y` / `Y` | Yank focused reply/output (or full turn as Markdown) |
| `\| <cmd>` | Pipe focused reply or step output to any shell command (`\| jq .`, `\| grep`) |
| `i` / `a` | Enter `INSERT` mode (`Shift+Enter` newline, `Ctrl+X Ctrl+E` `$EDITOR`, `Esc` normal) |
| `:` | Command-line mode (`:w`, `:filter`, `:marks`, `:theme`, `:set keepopen`, `:gc`, `:q`) |
| `F1` / `:help` | Interactive keybinding cheat sheet overlay |
| `Ctrl+C` | Interrupt running turn (press twice within 1s to quit) |

Inside an inline **Permission Approval** card (`APPROVAL` mode): `[y]` allow once · `[a]` allow for session · `[n]` deny · `[d]` inspect full input.

---

## Watchlist Auto-Pinning (`~/.config/thryd/config.toml`)

Keep critical test suites, failures, sensitive edits (`migrations/`, `auth/`), and dangerous commands pinned with `★` right below collapsed `[+]` summary bars (with optional terminal bell / OSC 9 notifications). See [fixtures/config.toml](./fixtures/config.toml) and the [Visual User Guide](./docs/USER_GUIDE.md#5-watchlist-highlights--auto-pinning-configtoml).

---

## Backend & Extension Feature Matrix

| Feature | `claude` | `pi` | `opencode` | `agy` | `pi-thryd` | `opencode-thryd` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Collapsible forum threads & `[+]` badges | Yes | Yes | Yes | Yes | `/thryd` | `formatThreadSummary()` |
| Watchlist highlights & `★` auto-pinning | Yes | Yes | Yes | Yes | `/thryd-pins` | `formatPinnedSummary()` |
| Deep regex search across collapsed steps | Yes | Yes | Yes | Yes | `/thryd-search` | `search()` |
| Quickfix touched files & failed commands | Yes | Yes | Yes | Yes | `/thryd-files` | `getQuickfixList()` |
| Inline permission approval cards | `stream-json` | RPC confirm | Server SSE | Host mode/flags | Host native | Host native |
| Per-turn git snapshots, net diff & safe undo | Yes | Yes | Yes | Yes | — | — |
| Native session discovery & `--resume` | `~/.claude/projects` | `~/.pi/agent/sessions` | Local sessions dir | `~/.gemini/antigravity-cli/brain` | Host native | Host native |
| Markdown / HTML export + `--redact` | Yes | Yes | Yes | Yes | `/thryd-export` | `exportSession()` |

---

## Documentation

- **[Visual User Guide](./docs/USER_GUIDE.md)** — Before/after comparisons, screen anatomy, modal workflow diagram, watchlist recipes, git diff/undo flow, and themes.
- **[Backends & Extensions Guide](./docs/BACKENDS.md)** — Setup for Claude Code, Pi (`adapter-pi` + `pi-thryd`), and OpenCode (`adapter-opencode` + `opencode-thryd`).
- **[Workspace & Privacy Guide](./docs/WORKSPACE_AND_PRIVACY.md)** — Public vs. `.local/` private separation, automated hygiene checks, and release checklist.
- **[Architecture](./ARCHITECTURE.md)** — Tech stack decisions, dependency boundaries, wire protocols, and zero-dependency differential `ScreenBuffer` design.
- **[Security & Privacy Policy](./SECURITY.md)** — Zero-credential, zero-telemetry guarantees.

---

## Authentication & Provider Policy

`thryd` never reads, stores, proxies, or extracts credentials or OAuth tokens. It launches your own locally installed agent CLI (`claude`, `pi`, `opencode`, or `agy`), which authenticates using its own configuration. Please refer to each provider's terms of service regarding which account types may be used with third-party terminal front-ends.

---

## Development

```bash
pnpm install
pnpm run setup:git    # Locks local git identity + enables pre-commit privacy guard
pnpm run lint         # Biome + dependency boundaries + hygiene/privacy check
pnpm run typecheck
pnpm run build
pnpm run test
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for package boundaries and how to add a new backend adapter.
