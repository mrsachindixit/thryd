<h1><img src="./docs/assets/thryd-wordmark.svg" alt="thryd — threaded TUI" height="58"></h1>

**AI coding agents dump everything in sequence, even when most of it is noise. Humans think in steps and stages — `thryd` folds agent sessions into a calm, collapsible forum thread where what matters stays visible.**

[![License: MIT](https://img.shields.io/badge/License-MIT-a6e3a1?style=flat-square)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D20-89b4fa?style=flat-square)](./package.json)
[![Backends](https://img.shields.io/badge/Works_with-Claude_Code_·_Pi_·_OpenCode_·_agy-cba6f7?style=flat-square)](./docs/BACKENDS.md)
[![Local Only](https://img.shields.io/badge/Privacy-Local_Only_·_Zero_Credentials-f9e2af?style=flat-square)](./SECURITY.md)

---

## 🎯 Why `thryd` exists

AI coding tools are verbose by nature. Ask for one small fix and your terminal fills with hundreds of lines of internal reasoning, file reads, intermediate edits, and command output in one flat chronological stream.

Not everything in that stream matters equally. **Humans think in steps, stages, and outcomes** — *"what did I ask, what crucial things happened along the way, did the tests pass, and what is the answer?"* Current coding CLIs offer no visual way to read an interaction that way, leaving developers to scroll, squint, and piece the story back together.

**`thryd` restructures every turn into a clean, collapsible forum thread:**

- **Your prompt** sits at the top as a clear top-level post (`@you`).
- **Intermediate thinking, file reads, edits, and shell commands** fold into a single `[+]` stage bar you can expand or collapse with one keypress.
- **Crucial steps stay above the fold (`★`)** — you define watchlist rules for the keywords, test suites, errors, migrations, or sensitive files that matter to *you*, and `thryd` highlights and pins them right under the collapsed bar.
- **The agent's final answer** sits cleanly underneath (`@claude` / `@pi` / `@opencode` / `@agy`).

The result is a **human-understandable, stage-by-stage view** of your AI coding session that is dramatically less taxing to read and review — without replacing your agent CLI, tools, MCP servers, or auth.

<p align="center">
  <img src="./docs/assets/hero-thread.svg" alt="thryd forum-threaded terminal UI showing a collapsed turn with pinned edit and failing test, plus an expanded turn in Catppuccin Mocha TrueColor" width="100%" />
</p>

---

## 🔌 Enabled for 4 Major Coding CLIs

`thryd` is a **front-end**, not a replacement. One shared core drives your own locally installed coding CLI — **Claude Code**, **Pi Coding Agent**, **OpenCode**, and **Antigravity CLI (`agy`)** — plus first-class native extensions (`pi-thryd` and `opencode-thryd`) if you prefer to stay inside Pi or OpenCode.

<p align="center">
  <img src="./docs/assets/backends-showcase.svg" alt="thryd running on Claude Code, Pi Coding Agent, OpenCode, and Antigravity CLI (agy)" width="100%" />
</p>

---

## ✨ What else you get (beyond folding)

Once an agent session is structured as turns and steps instead of flat scrollback, classic Unix / Vim / `mutt` power tools work naturally on top of it:

| | You want to… | In `thryd` | Instead of… |
| --- | --- | --- | --- |
| 📌 | Never miss a test failure, migration edit, or risky command | **Watchlist `★` pins** (`config.toml` + optional bell/OSC 9) | Scrolling past 300 lines of logs |
| 🔎 | Find a symbol, error, or command inside collapsed work | **`/` & `?` deep regex search** (auto-expands hits) | Losing tool output to scrollback |
| 🛡️ | Approve or inspect risky tool calls in headless runs | **Inline approval cards** (`[y]` `[a]` `[n]` `[d]`) | Blind auto-approve or broken prompts |
| 🔀 | See the net change of an entire turn — or safely undo it | **`d` net diff & `u` conflict-checked revert** (`refs/thryd/*`) | Reading 6 sequential edits or risking `git stash` |
| 📋 | Jump straight to every touched file or failed command | **`Ctrl+G` / `:copen` Quickfix drawer** (`o` opens `$EDITOR`) | Hunting filenames through chat history |
| 🧭 | Jump across turns, bookmarks, or past sessions | **`J`/`K`, `m{a-z}` marks, `Ctrl+P` picker** (`Tab` -> sessions) | Re-running commands to find old context |
| 🔧 | Reuse an answer or step output in your shell | **`y`/`Y` yank & `\| <cmd>` Unix pipe** (`\| jq`, `\| git apply`) | Mouse-selecting wrapped terminal lines |
| 📤 | Share a readable agent session in a PR, issue, or gist | **`:w` / `--export` Markdown & single-file HTML + `--redact`** | Pasting walls of raw terminal text |

<table>
<tr>
<td width="50%" align="center">
  <img src="./docs/assets/search-hit.svg" alt="Deep regex search auto-expanding collapsed tool output" width="100%" />
  <br /><sub><b>Deep <code>/</code> Regex Search</b> — searches prompts, replies, thinking &amp; collapsed steps, auto-expanding hits</sub>
</td>
<td width="50%" align="center">
  <img src="./docs/assets/approval-card.svg" alt="Inline permission approval card inside sub-thread" width="100%" />
  <br /><sub><b>Inline Permission Cards</b> — <code>[y]</code> allow once · <code>[a]</code> allow session · <code>[n]</code> deny · <code>[d]</code> inspect</sub>
</td>
</tr>
</table>

### Highlight the keywords & steps that matter to you (`~/.config/thryd/config.toml`)

```toml
[[highlights]]
name = "Test Suites"
match_tool = "Bash"
pattern = "(npm test|pytest|go test|cargo test|vitest)"
color = "green"
pin_when_collapsed = true

[[highlights]]
name = "Failures & Errors"
match_tool = "Bash"
match_output = true
pattern = "(FAIL|Error:|exit [1-9]|panic:)"
color = "red"
pin_when_collapsed = true
bell = true                  # Rings terminal bell / sends OSC 9 desktop alert

[[highlights]]
name = "Sensitive Files"
match_tool = "Edit|Write"
pattern = "(migrations/|auth/|schema\\.sql)"
color = "yellow"
pin_when_collapsed = true
```

See [fixtures/config.toml](./fixtures/config.toml) for the complete sample config (including `[redact]` patterns and `[keymap]` overrides).

---

## 🚀 How to enable it in your tool

### 1. Install `thryd` (or try zero-install via `npx`)

```bash
# Run immediately with npx
npx thryd

# Or install globally
npm install -g thryd
```

Prebuilt single-file binaries for **Linux (`x64`)**, **macOS (`arm64`)**, and **Windows (`x64`)** are built via [GitHub Releases](https://github.com/mrsachindixit/thryd/releases).

### 2. Try it offline first (zero tokens spent)

```bash
thryd --view fixtures/real-claude-session.jsonl
thryd --view fixtures/agy-session.jsonl
thryd --view fixtures/pi-session.jsonl
thryd --view fixtures/opencode-session.jsonl
```

### 3. Enable with your coding CLI

| Tool | Standalone TUI (`thryd`) | Native Extension / Plugin |
| --- | --- | --- |
| **Claude Code** | `thryd --backend claude` *(auto-discovers `~/.claude/projects`, supports `--resume <id>`)* | — *(uses official `claude -p --output-format stream-json`)* |
| **Pi Coding Agent** | `thryd --backend pi` *(uses `pi --mode rpc` + `~/.pi/agent/sessions`)* | `pi install npm:pi-thryd` *(adds `/thryd`, `/thryd-pins`, `/thryd-search`, `/thryd-files`, `/thryd-export`)* |
| **OpenCode** | `thryd --backend opencode` *(uses `opencode run --format json` / server SSE)* | `npm install opencode-thryd` *(register in `opencode.json`)* |
| **Antigravity CLI (`agy`)** | `thryd --backend agy` *(uses `agy -p --input-format stream-json --output-format stream-json` + read-only brain transcripts)* | — *(native `agy` CLI bridge)* |

Running `thryd` with no flags auto-detects installed CLIs on your `PATH` and remembers your last choice.

### Backend Feature Matrix

| Capability | `claude` | `pi` | `opencode` | `agy` | `pi-thryd` | `opencode-thryd` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Collapsible forum threads & `[+]` badges | Yes | Yes | Yes | Yes | `/thryd` | `formatThreadSummary()` |
| Watchlist highlights & `★` auto-pinning | Yes | Yes | Yes | Yes | `/thryd-pins` | `formatPinnedSummary()` |
| Deep regex search across collapsed steps | Yes | Yes | Yes | Yes | `/thryd-search` | `search()` |
| Quickfix touched files & failed commands | Yes | Yes | Yes | Yes | `/thryd-files` | `getQuickfixList()` |
| Inline permission approval cards | `stream-json` | RPC confirm | Server SSE | Host mode/flags | Host native | Host native |
| Per-turn git snapshots, net diff & safe undo | Yes | Yes | Yes | Yes | — | — |
| Native session discovery & `--resume` | `~/.claude/projects` | `~/.pi/agent/sessions` | Local sessions dir | `~/.gemini/antigravity-cli/brain` | Host native | Host native |
| Markdown / HTML export + `--redact` | Yes | Yes | Yes | Yes | `/thryd-export` | `exportSession()` |

<details>
<summary>⌨️ Keybinding Cheat Sheet (<code>NORMAL</code> mode)</summary>

| Key | Action |
| --- | --- |
| `j` / `k` / `↓` / `↑` | Move focus between posts, sub-threads, and steps (`{count}j` supported) |
| `J` / `K` / `]` / `[` | Jump to next / previous top-level turn |
| `Enter` / `Space` / `za` | Toggle sub-thread fold or open syntax-highlighted step diff/output drawer |
| `zM` / `zR` | Collapse all / expand all sub-threads |
| `gg` / `G` | Jump to first turn / latest turn (and resume follow mode) |
| `Ctrl+D` / `Ctrl+U` | Half-page down / up |
| `/` / `?` / `n` / `N` / `*` | Deep regex search across prompts, replies, thinking, and collapsed tool output |
| `m{a-z}` / `'{a-z}` | Set / jump to persistent Vim mark (`:marks` lists them) |
| `Ctrl+P` | Fuzzy turn picker (`Tab` switches to multi-backend sessions picker) |
| `Ctrl+G` / `:copen` | Quickfix drawer for touched files & failed commands (`o` opens in `$EDITOR`) |
| `d` / `u` | Per-turn net git diff / conflict-checked turn revert |
| `y` / `Y` | Yank focused reply/output (or full turn as Markdown) |
| `\| <cmd>` | Pipe focused reply or step output to a shell command |
| `i` / `a` | Enter `INSERT` mode (`Shift+Enter` newline, `Ctrl+X Ctrl+E` `$EDITOR`, `Esc` normal) |
| `:` | Command-line mode (`:w`, `:filter`, `:marks`, `:theme`, `:set keepopen`, `:gc`, `:q`) |
| `F1` / `:help` | Interactive keybinding help overlay |
| `Ctrl+C` | Interrupt running turn (press twice within 1s to quit) |

</details>

---

## 🏗️ Architecture & Philosophy

All four standalone adapters and both native extensions sit on top of one UI-agnostic **`@thryd/core`** package. Package boundaries are enforced automatically in lint & CI (`scripts/check-deps.mjs`).

```mermaid
flowchart LR
    C[Claude Code CLI] --> AC["@thryd/adapter-claude"]
    P[Pi CLI] --> AP["@thryd/adapter-pi"]
    O[OpenCode CLI / SSE] --> AO["@thryd/adapter-opencode"]
    A[Antigravity CLI agy] --> AA["@thryd/adapter-agy"]

    AC --> CORE["@thryd/core\n(Zero UI Deps · Grouper · Watchlist · Search · Git Undo · Export)"]
    AP --> CORE
    AO --> CORE
    AA --> CORE

    CORE --> TUI["thryd Standalone TUI\n(@thryd/tui · 24-bit ScreenBuffer · <100ms / 1k turns)"]
    CORE --> PI["pi-thryd\n(Native Pi Extension)"]
    CORE --> OC["opencode-thryd\n(Native OpenCode Plugin)"]
```

### Design Principles & Privacy

- **Zero credentials, zero telemetry:** `thryd` never reads, stores, proxies, or extracts API keys or OAuth tokens. It launches your locally installed CLI (`claude`, `pi`, `opencode`, or `agy`), which authenticates using its own configuration. Please refer to each provider's terms of service regarding which account types may be used with third-party front-ends.
- **Read-only on agent transcripts:** `thryd` never modifies `~/.claude/projects`, `~/.pi/agent/sessions`, or `~/.gemini/antigravity-cli/brain`.
- **Safe git snapshots:** Per-turn checkpoints use a temporary `GIT_INDEX_FILE` under private `refs/thryd/*` — your staging index, `HEAD`, branches, and `git stash` are never touched.
- **Zero-dependency differential TUI:** Custom 2D character-cell `ScreenBuffer` with CSI 2026 synchronized output renders a 1,000-turn / 50,000-step session in under 100 ms with zero flicker across Windows Terminal, macOS, Linux, and `tmux`.

---

## 📚 Documentation

| Guide | What's inside |
| --- | --- |
| [Visual User Guide](./docs/USER_GUIDE.md) | Before/after comparisons, screen anatomy, modal workflow diagram, watchlist recipes, git diff/undo, themes |
| [Backends & Extensions Guide](./docs/BACKENDS.md) | Deep-dive setup for Claude Code, Pi (`pi-thryd`), OpenCode (`opencode-thryd`), and `agy` |
| [Architecture](./ARCHITECTURE.md) | Tech stack decisions, dependency rules, wire protocols, permission handling |
| [Workspace & Privacy Guide](./docs/WORKSPACE_AND_PRIVACY.md) | Public vs. private/local workspace separation, hygiene guard, release checklist |
| [Security & Privacy Policy](./SECURITY.md) | Security guarantees and vulnerability reporting |

<details>
<summary>🛠️ Develop & regenerate visuals</summary>

```bash
pnpm install
pnpm run setup:git     # Locks local git identity + enables pre-commit hygiene guard
pnpm run lint          # Biome + dependency boundaries + hygiene/privacy scan
pnpm run typecheck
pnpm run build
pnpm run test          # 30 unit, integration, performance & golden UI tests (zero live LLM calls)
pnpm run screenshots   # Regenerates all docs/assets/*.svg directly from ThrydApp's ScreenBuffer
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for package boundaries and how to add a new backend adapter.

</details>

---

## 📜 License & Copyright

Copyright © 2026 **thryd** contributors.

Licensed under the **[MIT License](./LICENSE)** — use it, modify it, and ship it freely at home or at work. Improvements, new backend adapters, and bug reports are welcome via issues and pull requests.
