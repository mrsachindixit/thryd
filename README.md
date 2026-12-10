<h1><img src="./docs/assets/thryd-wordmark.svg" alt="thryd" height="56"></h1>

**AI coding tools dump everything in sequence, even when most of it is noise. Humans think in steps, stages, and outcomes — `thryd` folds agent sessions into a clean, collapsible conversation view where what matters stays visible.**

[![License: MIT](https://img.shields.io/badge/License-MIT-a6e3a1?style=flat-square)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D20-89b4fa?style=flat-square)](./package.json)
[![Backends](https://img.shields.io/badge/Works_with-Claude_Code_·_Pi_·_OpenCode_·_agy-cba6f7?style=flat-square)](./docs/GUIDE.md#4-per-cli-deep-dive--setup)
[![Local Only](https://img.shields.io/badge/Privacy-Local_Only_·_Zero_Credentials-f9e2af?style=flat-square)](./SECURITY.md)

---

## 🎯 What `thryd` solves

AI coding CLIs are verbose by nature. Ask for a targeted fix and your terminal fills with hundreds of lines of internal reasoning, file reads, intermediate edits, and command output in one flat chronological stream.

Not everything in that stream matters equally. **Humans think in steps and stages** — *"what did I ask, what critical actions happened along the way, did the tests pass, and what is the final answer?"* Current coding CLIs offer no visual way to read a session that way, leaving developers to scroll, hunt, and reconstruct context by hand.

**`thryd` restructures every turn into a clean, collapsible conversation thread:**

- **Your prompt (`@you`)** sits at the top as a clear starting point.
- **Intermediate thinking, file reads, edits, and shell commands** collapse into a single `[+]` stage bar you can expand or fold with one keypress.
- **The agent's final answer** (`@claude` / `@pi` / `@opencode` / `@agy`) sits directly underneath — readable at a glance, far less cognitively taxing to follow.

`thryd` is a **front-end**, not a replacement: it drives your locally installed agent CLI without replacing your tools, MCP servers, `CLAUDE.md` / `GEMINI.md`, or authentication.

**Custom Watchlist Highlights & Actionable Pins:** Define regex rules in `config.toml` (or live via **`★ Highlights`**) for the commands, test suites, errors, or sensitive file paths (`migrations/`, `auth/`) that matter to *you*. Matching steps are **color-coded**, **pinned above the fold with `★`**, and **directly actionable** — `Enter` opens the diff/stdout drawer, `p` quick-peeks the touched file, `]h`/`[h` jumps between hits, `auto_expand = true` opens errors automatically, `y` yanks, `|` pipes, and `bell = true` triggers an OSC 9 notification.

**Beyond Folding — Decision History, Post-Session Coaching & Guardrails:** As a session grows, `thryd` stays useful locally without spending extra LLM tokens:
- **Design Journey (`Journey` / `Alt+J`):** Distills key goals, pivots, blockers, and verified outcomes into a 2-way timeline — with 1-key **Context Handoff (`h`)** to reset bloated context and **PR Description export (`p` / `--export-pr`)**.
- **Session Insights (`Insights` / `Alt+I`):** Deterministic post-session feedback flagging edit/retry loops, token spikes (`⚠ 48k tok`), repetitive approvals (1-key **`[a]`** to save a safe rule), **model-tier & task-scoping coaching**, and positive reinforcement when your pacing is clean.
- **Human-Friendly Preferences (`Alt+P` / `:prefs`):** Plain-English permission categories (*Read-only*, *Tests*, *Builds*, *Edits*, *Sensitive*, *Destructive*) toggled between **`Auto-Allow` · `Ask Me` · `Block`** (saved straight to `config.toml`), so you skip approval fatigue without going YOLO.

<p align="center">
  <img src="./docs/assets/hero-thread.svg" alt="thryd collapsible conversation view showing a collapsed turn with pinned edit and failing test, plus an expanded turn in Catppuccin Mocha TrueColor" width="100%" />
</p>

---

## 🔌 How You Run It (Install Once, Drive Any of 4 Coding CLIs)

**The mental model is simple:** you install **`thryd` once**, and then launch **`thryd`** *instead of* running `claude`, `pi`, `opencode`, or `agy` directly. Pass `--backend <cli>` (or omit it to auto-detect) and `thryd` spawns your already-installed coding CLI underneath:

```bash
# 1. Install thryd once (or run without installing via `npx thryd-cli`)
npm install -g thryd-cli

# 2. Launch thryd with the coding CLI you already use underneath
thryd                        # auto-detects claude / pi / opencode / agy on PATH
thryd --backend claude       # drives your installed Claude Code CLI
thryd --backend pi           # drives your installed Pi Coding Agent CLI
thryd --backend opencode     # drives your installed OpenCode CLI
thryd --backend agy          # drives your installed Antigravity CLI (agy)

# 3. Or keep typing in your native CLI and watch live read-only in a 2nd pane
thryd --watch                # auto-tails your latest active CLI session live
```

- **Optional Native Extensions (Pi & OpenCode — Beta):** If you prefer staying inside Pi or OpenCode's own TUI instead of launching `thryd`, you can install **`pi-thryd`** (`pi install npm:pi-thryd`) or **`opencode-thryd`** (`npm install opencode-thryd`) directly into those tools.
- **One Shared Core (`@thryd/core`):** All four standalone adapters and both native extensions share the exact same turn grouping, watchlist rules, deep search index, quickfix builder, and redacted exporters.
- **Why Claude Code (and `agy`) use standalone `thryd`:** Pi and OpenCode expose native TypeScript plugin APIs inside their own TUIs, whereas Claude Code and `agy` do not expose a TUI rendering plugin API — so `thryd` drives them via their official bidirectional `stream-json` modes (and reads their native transcripts read-only). **Claude Code** additionally exposes the richest headless control protocol today, giving `thryd` full inline bidirectional permission approval cards (`control_request` / `control_response`) and nested subagent (`Task` tool) step trees.

<p align="center">
  <img src="./docs/assets/backends-showcase.svg" alt="thryd running on Claude Code, Pi Coding Agent, OpenCode, and Antigravity CLI (agy)" width="100%" />
</p>

---

## ✨ Power Features (Beyond the Conversation View)

Once an interaction is modeled as structured turns and stages instead of flat scrollback, classic keyboard-first developer tools become possible across every session:

| Feature | How to Use It (Menu / Mouse / Keys) | Why It Matters |
| --- | --- | --- |
| **Clickable IDE Menu Bar, Live Session Resume & CLI Switcher** | Top bar (`Sessions (N) │ Journey │ Insights │ Search │ ★ Highlights │ Commands▾ │ Mode▾ │ Tools▾ │ View▾ │ Help │ Quit`) — click or **`Alt+S/J/I/L/C/M/P/T/V/H/Q`**; **`View▾ -> Switch CLI`** switches installed backends in-place | Everyday IDE ergonomics in the terminal: start a `+ New session` or resume past sessions for your active CLI live in one window (read-only from native CLI transcripts), open **Design Journey** or **Session Insights** in 1 click, switch installed CLIs via `View▾`, run native commands (`/usage`, `/compact`), switch permission modes (`Ask` / `Auto-Edit` / `Plan`) or **Preferences** (`Alt+P`), and manage custom highlights. |
| **Custom Watchlist Highlights & Live Rule Manager** | Click **`★ Highlights`** (`Alt+L`) to add/delete rules live inside `thryd` (saved straight to `config.toml`), or edit `[[highlights]]` directly; `]h` / `[h`, `Enter`/click, `y`, `\|` on any `★` row | Instead of scrolling past 300 lines of logs to spot a failing test or a migration edit, critical steps stay color-coded and pinned right below `[+]`, failure rules can auto-expand their turn, and you can add new rules on the fly in seconds. |
| **Deep Regex Search & Cross-Session Global Search** | Click **`Search`** (`Ctrl+F` or `/`), `?`, `n`/`N`, `*`, `:filter <pattern>`; **`Ctrl+Shift+F` / `Alt+G`** (`:gsearch`) searches across **all** local Claude, OpenCode, Pi & `agy` transcripts | Search spans every prompt, reply, thinking block, diff, and collapsed stdout (auto-expanding hits cleanly) — and Global Search finds past solutions across all your local sessions in milliseconds and opens them on `Enter`. |
| **Visual Scrollbar, Expanding Prompt Box, `@file` Autocomplete, Collapsible Replies & Copy/Paste** | Auto-expanding multi-line wrapped prompt box (`@file` workspace path autocomplete, `Shift+Enter`, `Ctrl+V` paste & preserved `Draft:` preview), **`Tab`** switches focus between Chat & Prompt (`Ctrl+↑`/`↓` jumps turns), clickable `▲ █ ▼` scrollbar, click `[−]`/`[+]` (or `←`/`→`) to fold both tool stages AND long `@agent` responses, live click-and-drag auto-copy, safe explicit exit (`Quit`, `Alt+Q`, `/q`, `/exit`, `Ctrl+D`, `:q`); optional Vim accelerators (`j`/`k`, `l`/`h`, `zM`/`zR`, `gg`/`G`) | Works intuitively on day one like a modern CLI/IDE (no horizontal prompt clipping, `@file` mentions, no accidental single-key exits, instant drag-to-copy) — while power users still get full home-row Vim navigation across 1,000-turn sessions. |
| **Human-Friendly Preferences & Inline Permission Approvals** | **`Alt+P`** / `Mode▾ -> Preferences` (`:prefs`) to toggle 6 plain-English categories (`Auto-Allow` / `Ask Me` / `Block`) + `[o]` raw `config.toml` (`[[permissions]]`); inline `APPROVAL` card (`[y]` once · `[a]` session · `[n]` deny · `[d]` inspect) | Ends approval fatigue without going YOLO (`--dangerously-skip-permissions`): auto-allow local tests & read-only commands, auto-block destructive commands, keep `Ask Me` on sensitive paths, and retain full raw regex control. |
| **Dedicated Design Journey, Context Handoff & PR Builder** | Click **`Journey`** (`Alt+J` / `:journey`), `a` notes, **`h` Context Handoff** (reset bloated context into a fresh session), **`p` Copy PR** / `--export-pr`, `e` export Markdown, configurable `[journey].pivot_keywords` | After a 30-turn session, `git diff` only shows *what* changed and asking the LLM to recap smooths over its own drift. `thryd` gives a local-first, non-LLM decision timeline — ready to hand off to a fresh session or paste into a PR. |
| **Session Insights, Loop Alerts & Model-Tier Coach** | Click **`Insights`** (`Alt+I` / `:insights`) + live `⚠` loop toasts & per-turn token outlier badges (`⚠ 48k tok`) | Zero-token, evidence-backed post-session retro: flags edit/command loops, context spikes, repeated manual approvals (with 1-key **`[a]`** to save exact safe rules to `config.toml`), mid-session prompt pivots, **model-tier & task-scoping suggestions** (lighter models for small clean edits, Plan mode or stronger models for broad struggles), and praises well-scoped sessions. |
| **End-of-Session Net Audit, Per-Turn Git Diff & Per-File Safe Undo** | **`r`** (`:audit` / `Tools▾ -> Session Net Audit`) for all modified files (+ per-file diff `d`, Quick-Peek `p`, single-file undo `u`); `d` / `u` on any turn; `:gc` | Review every file created or changed across a whole session in one audit view, inspect per-file or per-turn net diffs, and safely revert either a single file or a whole turn (conflict-checked via `git apply --check --reverse`, never touching `.git/index` or `git stash`). |
| **Quick-Peek File Viewer & Quickfix Drawer** | **`p`** on any step/turn (`v` in Quickfix/Journey, `:peek`), `Ctrl+G` / `:copen` (`o` -> `$EDITOR`, `d` -> diff, `Esc` closes) | Peek at any file the agent created or modified in a clean read-only numbered overlay without turning `thryd` into a heavy IDE clone — plus a Vim-style index of every touched file and failed command. |
| **Live Sidecar Watch Mode (`--watch`)** | `thryd --watch` (auto-tails latest active `claude`/`opencode`/`pi`/`agy` session) or `thryd --watch path/to/session.jsonl` | Prefer running your native coding CLI directly in Pane 1? Tail its live transcript in Pane 2 with zero subprocess wrapping — keeping collapsible stages, `★` watchlist bells, loop alerts, and live Design Journey. |
| **Persistent Marks & Multi-Backend Picker** | `m{a-z}` (set bookmark), `'{a-z}` (jump), `:marks`, `Ctrl+P` (fuzzy turn picker; `Tab` switches to sessions across all 4 CLIs) | Instead of losing track of important turns in marathon debugging sessions, bookmark key moments persistently and jump between turns or past sessions from Claude, Pi, OpenCode, and `agy`. |
| **Yank & Unix Pipe** | `y` (copy reply/code/command via OSC 52 + native clipboard), `Y` (copy full turn as Markdown), `\| <cmd>` (pipe to `jq`, `git apply`, `grep`, etc.) | Instead of mouse-selecting wrapped terminal lines, copy clean text or pipe any agent reply or tool stdout straight into standard Unix tools and inspect the result in a drawer. |
| **Shareable Exports & Secret Redaction** | `:w thread.md`, `:w thread.html`, or CLI `--view <file> --export <out> --redact` (`[redact]` regex patterns in `config.toml`) | Instead of pasting walls of raw terminal logs into PRs or issues, export collapsible GitHub-Flavored Markdown (`<details>`) or a self-contained HTML page with external paths and API keys scrubbed. |
| **7 Built-In IDE Themes, Compaction Dividers & Explicit Update Check** | Click **`View▾`** (auto-saved to `config.toml`) or `:theme catppuccin-mocha \| vscode-dark \| tokyo-night \| dracula \| nord \| high-contrast \| ansi-16`; automatic `── ✂ context compacted ──` timeline dividers; explicit **`Tools▾ -> Check for updates`** (`thryd --check-update`, zero background calls) | High-contrast palettes across modern TrueColor terminals and 16-color/ASCII SSH fallback, clear visual markers whenever context compacts, and optional on-demand update checking without ever phoning home in the background. |

<table>
<tr>
<td width="50%" align="center">
  <img src="./docs/assets/search-hit.svg" alt="Deep regex search auto-expanding collapsed tool output" width="100%" />
  <br /><sub><b>Deep <code>Ctrl+F</code> / <code>/</code> Regex Search</b> — searches prompts, replies, thinking &amp; collapsed steps, auto-expanding hits</sub>
</td>
<td width="50%" align="center">
  <img src="./docs/assets/approval-card.svg" alt="Inline permission approval card inside active stage" width="100%" />
  <br /><sub><b>Inline Permission Cards</b> — <code>[y]</code> allow once · <code>[a]</code> allow session · <code>[n]</code> deny · <code>[d]</code> inspect</sub>
</td>
</tr>
<tr>
<td colspan="2" align="center">
  <img src="./docs/assets/design-journey.svg" alt="Design Journey timeline distilling goals, pivots, blockers, and verified outcomes" width="88%" />
  <br /><sub><b>Dedicated Design Journey View (<code>Journey</code> / <code>Alt+J</code>)</b> — full-screen un-spun timeline with configurable <code>[journey].pivot_keywords</code>, 1-line notes, Context Handoff (<code>h</code>), and PR Markdown export (<code>p</code>)</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
  <img src="./docs/assets/session-insights.svg" alt="Session Insights view showing local zero-token context alerts and one-key watchlist rule apply" width="100%" />
  <br /><sub><b>Session Insights (<code>Insights</code> / <code>Alt+I</code>)</b> — local 0-token retro for loops, context spikes, model-tier coaching &amp; 1-key <code>[a]</code> rule saving</sub>
</td>
<td width="50%" align="center">
  <img src="./docs/assets/preferences-view.svg" alt="Human-Friendly Preferences view with 6 plain-English permission categories" width="100%" />
  <br /><sub><b>Human-Friendly Preferences (<code>Alt+P</code> / <code>:prefs</code>)</b> — toggle 6 plain-English categories (<code>Auto-Allow</code> · <code>Ask Me</code> · <code>Block</code>) + clickable <code>config.toml</code> editor</sub>
</td>
</tr>
</table>

### Sample Configuration (`~/.config/thryd/config.toml`)

```toml
[ui]
auto_collapse = true
theme = "catppuccin-mocha"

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
auto_expand = true           # Automatically expands the turn when an error occurs
bell = true                  # Rings terminal bell / sends OSC 9 desktop notification

[[highlights]]
name = "Sensitive Files"
match_tool = "Edit|Write"
pattern = "(migrations/|auth/|schema\\.sql)"
color = "yellow"
pin_when_collapsed = true

# Human-friendly permission policies (also toggleable visually via Alt+P / :prefs)
# Priority: deny > ask > allow · chained shell commands never auto-allow
[[permissions]]
category = "readonly"
action = "allow"

[[permissions]]
category = "tests"
action = "allow"

[[permissions]]
category = "sensitive"
action = "ask"

[[permissions]]
category = "destructive"
action = "deny"
```

See [fixtures/config.toml](./fixtures/config.toml) for the complete sample config (including `[journey].pivot_keywords`, `[redact]` patterns, and `[keymap]` overrides).

### Keyboard & Menu Reference (`NORMAL` & `INSERT` Modes)

*(Everything below is also 1 click away from the **Top Menu Bar**: `Sessions │ Journey │ Insights │ Search │ ★ Highlights │ Commands▾ │ Mode▾ │ Tools▾ │ View▾ │ Help │ Quit` — or via **`Alt+S/J/I/L/C/M/P/T/V/H/Q`**, with `←`/`→` arrow cycling.)*

| Keys | Action | Keys | Action |
| --- | --- | --- | --- |
| `Alt+J` / `Alt+I` / `Alt+P` | `Design Journey` / `Session Insights` / `Preferences` | `Quit` / `Alt+Q` / `/q` / `/exit` / `Ctrl+D` / `:q` | Safe explicit exit (plus `q` in read-only `--view`) |
| `Alt+S` / `L` / `C` / `M` | `Sessions` / `★ Highlights` / `Commands▾` / `Mode▾` | `p` / `Ctrl+G` (`:copen`) | Quick-Peek modified file / Quickfix drawer (`o` -> `$EDITOR`) |
| `Ctrl+F` · `Alt+G` (`Ctrl+Shift+F`) | Deep regex search (current session) · Global search (all sessions) | `Ctrl+V` / Right-Click | Paste into prompt · Right-Click or `y` copies focused text |
| `↑` / `↓` · `PageUp`/`Dn` · `j`/`k` | Move & scroll (plus clickable `▲ █ ▼` right scrollbar) | `r` / `d` / `u` | Session Net Audit (per-file undo) / turn net diff / safe turn undo |
| `→` / `←` · `Enter` · Click `[−]` | Expand / collapse tool stages AND `@agent` replies | `Ctrl+P` (`Tab`) | Fuzzy turn picker (`Tab` -> multi-backend sessions) |
| `]h` / `[h` · `zM` / `zR` | Jump next/prev `★` highlight · collapse/expand all | `y` / `Y` / `\| <cmd>` | Copy reply or Markdown / pipe output to shell command |
| `:filter <re>` · `:pr` / `:handoff` | Filter turns · copy PR description / fresh context handoff | `Tab` / `i` / click prompt | Toggle focus cleanly between Chat & Prompt (`Ctrl+↑`/`↓` jumps turns) |

---

## 👀 Quick Preview (3 Seconds · Zero Clone · Zero Tokens)

Want to feel how `thryd` works before connecting any live coding CLI or spending tokens? Launch the built-in interactive demo straight from any directory:

```bash
# Instant interactive demo (click Journey / Insights, or press Alt+P Preferences & p Quick-Peek)
npx thryd-cli --demo

# Preview the other 3 backend transcript shapes (try --demo agy -> Insights for model-tier coaching)
npx thryd-cli --demo agy
npx thryd-cli --demo pi
npx thryd-cli --demo opencode

# Export the demo transcript, Design Journey, or ready-to-paste PR description with redaction
npx thryd-cli --demo --export thread.html --redact
npx thryd-cli --demo --export-journey journey.md --redact
npx thryd-cli --demo --export-pr pr.md --redact

# Inspect any local transcript read-only, or tail an active CLI live in a second pane
npx thryd-cli --view path/to/session.jsonl
npx thryd-cli --watch
```

*(If running from a local clone of this repo, substitute `node packages/cli/dist/thryd.bundle.cjs` for `npx thryd-cli` after `pnpm run build`.)*

---

## 🚀 Install & Run with Your Coding CLI

**Step 1 — Install `thryd` once** (requires Node.js >= 20, or grab a standalone binary from [GitHub Releases](https://github.com/mrsachindixit/thryd/releases)):

```bash
npm install -g thryd-cli    # global install (installs the `thryd` command; or run via `npx thryd-cli`)
```

**Step 2 — Launch `thryd` with `--backend` to drive your existing CLI underneath:**

| Coding CLI You Already Have | Run `thryd` Around It | Optional Native Extension (Stay in Host TUI) |
| --- | --- | --- |
| **Auto-detect** | `thryd` *(checks `PATH` for `claude`, `pi`, `opencode`, `agy` and remembers your choice)* | — |
| **Claude Code** | `thryd --backend claude` *(supports `--permission-mode acceptEdits\|plan\|auto`, `--model`, `-- <claude flags>`)* | Standalone only *(uses `claude -p --output-format stream-json --permission-prompt-tool stdio`)* |
| **Pi Coding Agent** | `thryd --backend pi` *(drives `pi --mode rpc`)* | `pi install npm:pi-thryd` (`/thryd`, `/thryd-pins`, `/thryd-search`, `/thryd-files`, `/thryd-export`) |
| **OpenCode** | `thryd --backend opencode` *(drives `opencode run --format json` / SSE)* | `npm install opencode-thryd` *(register in `opencode.json`)* |
| **Antigravity CLI (`agy`)** | `thryd --backend agy` *(drives `agy --input-format=stream-json --output-format=stream-json`)* | Standalone only *(uses `agy` streaming JSON + read-only brain transcripts)* |

### What about `/slash` commands?

Inside `thryd`, `/` in `NORMAL` mode starts deep regex search; in `INSERT` mode (`▸`), typing **`/` pops up a live autocomplete menu** (`↑`/`↓`, `Tab`, `Enter`) — also browsable anytime via **`Commands▾`** on the top bar:

- **Native CLI commands & custom skills** (`/help`, `/usage`, `/compact`, `/clear`, `/review`, `/cost`, `.claude/commands/*`, `.opencode/commands/*`, `.agents/skills/*`) pass **straight through** to your coding CLI without collision.
- **`thryd` UI & session controls** use the **`/thryd-*`** prefix (`/thryd-help`, `/thryd-highlights`, `/thryd-mode`, `/thryd-theme`, `/thryd-sessions`, `/thryd-export`, `/thryd-filter`, `/thryd-files`, `/thryd-marks`, `/thryd-gc`) — plus `/q` / `/exit` or `:` commands — and run locally without spending tokens.
- **Seamless Native CLI hand-off for host setup dialogs** (`/plugin`, `/mcp`, `/login`, `/config`, `/permissions`, `/hooks`): `thryd` suspends its screen, hands your terminal straight to the native CLI (also available anytime via **`Tools▾ -> Open native <cli>`**), and restores your collapsible conversation the moment you exit back. *(With native `pi-thryd` or `opencode-thryd`, you stay inside the host TUI directly.)*

### Where Capabilities Differ (Standalone vs. Native Extensions)

All four CLIs get the full collapsible conversation TUI, watchlist `★` pins, deep `/` search, quickfix drawer, per-turn git diff/undo, and redacted Markdown/HTML export when run via standalone `thryd`. Here is how the protocols and native host extensions differ:

| Difference | Standalone (`claude`) | Standalone (`pi`) | Standalone (`opencode`) | Standalone (`agy`) | `pi-thryd` (Native) | `opencode-thryd` (Native) |
| --- | --- | --- | --- | --- | --- | --- |
| **Wire protocol** | `stream-json` (bidir) | `pi --mode rpc` | `run --format json` / SSE | `stream-json` (bidir) | Pi Extension API | OpenCode Plugin hooks |
| **Permission approvals** | Inline `APPROVAL` card | Inline RPC confirm card | Via `opencode serve` SSE | Host `--mode` / flags | Host native | Host native |
| **Nested subagent trees** | Yes (`parentToolUseId`) | Flat steps | Flat steps | Flat steps | Host native | Host native |
| **Session discovery (read-only)** | `~/.claude/projects` | `~/.pi/agent/sessions` | Local sessions dir | `~/.gemini/antigravity-cli/brain` | Host native | Host native |
| **Interactive TUI & git diff/undo** | Full (`@thryd/tui`) | Full (`@thryd/tui`) | Full (`@thryd/tui`) | Full (`@thryd/tui`) | Slash commands only | Programmatic API / hooks |

---

## 🏗️ Architecture & Philosophy

### Philosophy

1. **Stages, not scrollback.** Optimize for human comprehension and low cognitive load — collapse routine mechanics by default, surface critical signals (`★`), and keep full details one keystroke away.
2. **Front-end, never a fork.** Wrap your existing coding CLI instead of re-implementing agent loops, tools, MCP servers, or auth. Your provider setup stays untouched.
3. **Dynamic discovery, transparent passthrough.** Rather than hardcoding each CLI's evolving command set or flags, `thryd` populates `Commands▾` and `/` autocomplete live from backend startup metadata (such as Claude Code's `system/init` `slash_commands`), scans project and user command/skill directories read-only (`.claude/commands`, `.opencode/commands`, `.agents/skills`), and forwards any native `/command` or `-- <flags>` straight through — so newly shipped CLI features work on day one without waiting for a `thryd` release.
4. **Local-only and non-destructive.** Zero credentials read or stored, zero telemetry, read-only on agent transcripts, and private `refs/thryd/*` git snapshots that never touch your staging index, `HEAD`, or `git stash`.
5. **Instant, dependency-free rendering.** A custom 2D character-cell `ScreenBuffer` with CSI 2026 synchronized output keeps cold start and scrolling under 100 ms even on 1,000-turn / 50,000-step sessions across Windows Terminal, macOS, Linux, and `tmux`.

### Architecture

All four backend adapters and both native extensions depend only on the UI-agnostic **`@thryd/core`** package (enforced automatically by `scripts/check-deps.mjs` in lint & CI):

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

> **Authentication & Provider Policy:** `thryd` never reads, stores, proxies, or extracts credentials or OAuth tokens. It launches your own locally installed agent CLI (`claude`, `pi`, `opencode`, or `agy`), which authenticates using its own configuration. Please refer to each provider's terms of service regarding which account types may be used with third-party front-ends.

---

## 📚 Documentation & Development

| Guide | What's inside |
| --- | --- |
| [Deep-Dive Guide](./docs/GUIDE.md) | Before/after visuals, modal & git-undo flowcharts, watchlist recipes (`auto_expand`, `]h`/`[h`), per-CLI deep dive & troubleshooting |
| [Release Notes](./CHANGELOG.md) | Version-by-version highlights, new features, and upgrade notes (`v0.2.0` & `v0.1.0`) |
| [Architecture](./ARCHITECTURE.md) | Tech stack decisions, dependency boundaries, wire protocols, zero-dependency `ScreenBuffer` design |
| [Contributing & Hygiene](./CONTRIBUTING.md) | Package boundaries, adding new adapters, `.local/` private scratchpad, pre-commit privacy guard |
| [Security & Privacy Policy](./SECURITY.md) | Zero-credential, zero-telemetry guarantees and vulnerability reporting |

<details>
<summary>🛠️ Develop & regenerate visuals</summary>

```bash
pnpm install
pnpm run setup:git     # Configures local git hooks (.githooks) & line endings (preserves your identity)
pnpm run lint          # Biome + dependency boundaries + hygiene/privacy scan
pnpm run typecheck
pnpm run build
pnpm run test          # 55 unit, integration, E2E, performance & golden UI tests (zero live LLM calls)
pnpm run screenshots   # Regenerates all docs/assets/*.svg directly from ThrydApp's ScreenBuffer
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for package boundaries and how to add a new backend adapter.

</details>

---

## 📜 License & Copyright

Copyright © 2026 **Sachin Dixit**.

Licensed under the **[MIT License](./LICENSE)** — use it, modify it, and ship it freely at home or at work. Improvements, new backend adapters, and bug reports are welcome via issues and pull requests.
