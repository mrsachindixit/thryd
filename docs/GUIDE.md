# `thryd` Deep-Dive Guide — Workflows, Watchlist Recipes & Backends

> Deep reference complementing [README.md](../README.md): visual walkthroughs, modal & git workflows, custom watchlist recipes, per-CLI setup, and troubleshooting.

---

## 1. Before & After: Flat Scrollback vs. Collapsible Conversation View

<table>
<tr>
<th width="48%">Before (Flat Chronological Log)</th>
<th width="52%">After (<code>thryd</code> Conversation View)</th>
</tr>
<tr>
<td>

```text
> Fix the 401 token refresh race condition
Thinking: Multiple concurrent 401 responses...
[Read src/auth/session.ts]
  1 | export async function refreshAccessToken() {
  2 |   const res = await fetch('/api/refresh');
... 90 lines of file dump ...
[Edit src/auth/session.ts]
  - export async function refreshAccessToken() {
  + let refreshPromise = null;
... 40 lines of diff ...
[Bash: npm test -- session.test.ts]
  PASS src/auth/session.test.ts (14 passed)
... 60 lines of test runner output ...
Fixed the race condition by adding an in-flight
refreshPromise lock. All 14 auth tests pass.
```

</td>
<td>

```text
┌─ thryd ────────────────── backend: claude · main* ─┐
│  @you · 2m ago                                     │
│  Fix the 401 token refresh race condition          │
│  │                                                 │
│  ├─▶ [+] 4 steps · 1 read · 1 edit · 1 bash (12s)  │
│  │   └── ★ Bash: npm test -- session.test.ts ✓     │
│  │                                                 │
│  └─▶ @claude · 1m ago                              │
│      Fixed the race condition by adding an         │
│      in-flight `refreshPromise` lock. All 14 pass. │
├────────────────────────────────────────────────────┤
│ NORMAL │ Thread 1/1 │ 4.2k tok · $0.03 │ [Enter]   │
└────────────────────────────────────────────────────┘
```

</td>
</tr>
</table>

### Annotated Screen Anatomy

```text
┌─ thryd ─────────────────────────────────────── backend: claude · main* ─┐  ◄── ① Active backend + git branch & dirty marker
│  Sessions (4) │ Journey │ Insights │ Search │ ★ Highlights │ Commands▾ │ Mode▾ │ Tools▾ │ View▾ │ Help │ Quit │  ◄── ② Clickable IDE Menu Bar (Alt+S/J/I/L/C/M/P/T/V/H/Q + ←/→)
│  @you · 2m ago                                                          │  ◄── ③ Top-level prompt
│  Fix the 401 token refresh race condition in src/auth/session.ts        │
│  │                                                                      │
│  ├─▶ [+] 6 steps · 2 reads · 1 edit · 1 bash (14.2s)     [Enter: open]  │  ◄── ④ Collapsible stage summary bar
│  │   └── ★ Bash: npm test -- session.test.ts  ✓ exit 0      [PINNED]    │  ◄── ⑤ Actionable watchlist pin (Enter/y/|)
│  │                                                                      │
│  └─▶ @claude · 1m ago                                                   │  ◄── ⑥ Agent final answer (with inline/fenced code tinting)
│      Fixed the race condition by adding an in-flight refresh lock in    │
│      `refreshAccessToken()`. All 14 auth tests pass.                    │
├─────────────────────────────────────────────────────────────────────────┤
│ NORMAL │ Thread 2/2 │ 12.4k tok · $0.08 │ [j/k] move [→/←] fold [i]     │  ◄── ⑦ Width-adaptive status bar (+ docked prompt bar)
└─────────────────────────────────────────────────────────────────────────┘
```

- **IDE-style Top Menu Bar:** click **`Sessions (N)`** (`Alt+S`) to start a `+ New session` or live-resume past sessions for your active CLI, **`Journey`** (`Alt+J`) for the dedicated 2-way **Design Journey** timeline (with `[h]` Context Handoff and `[p]` PR Description builder), **`Insights`** (`Alt+I`) for deterministic session analytics, loop warnings, and 1-key permission suggestions, **`Search`** (`Ctrl+F`) for deep regex search, **`★ Highlights`** (`Alt+L`) to add/delete custom highlight rules live inside `thryd`, **`Commands▾`** (`Alt+C`) for native CLI commands (`/usage`, `/compact`, `/review`), **`Mode▾`** (`Alt+M`) to switch permission modes (`Ask` / `Auto-Edit` / `Plan` / `Auto`) or open **`Preferences...`** (`Alt+P`) for plain-English permission categories, **`Tools▾`** (`Alt+T`) for copy/diff/undo/export/quickfix (with `p` Quick-Peek file viewer)/`Open native <cli>`, **`View▾`** (`Alt+V`) to switch installed CLIs (`Switch CLI`), pick any of 7 built-in IDE themes, fold responses, or toggle drag-select mode, or **`Help`** / **`Quit`** (`/q`, `/exit`, `Alt+Q`, `Ctrl+D`; plus `←`/`→` arrow cycling across the entire bar).
- **Visual Scrollbar & Collapsible Replies:** whenever a conversation exceeds the viewport, an interactive **`▲ █ ▼`** scrollbar appears on the right border; clicking `[−]`/`[+]` on any `@agent` header (or pressing `←`/`→`/`Enter`) collapses/expands long replies just like tool stages.
- **Live Drag-to-Copy & Expanding Prompt Box:** click-and-drag directly over text highlights in selection blue and auto-copies to your OS clipboard on release without triggering fold; `Ctrl+V` or Right-Click pastes into the auto-expanding multi-line prompt box (with `@file` workspace autocomplete and `Tab` chat/prompt focus toggling); `View▾ -> Mouse: Drag-Select Text` (or `Shift+Drag`) provides a native terminal fallback.
- **Live execution:** running turns show an animated spinner (`⠋ Waiting for claude...` -> `⠋ Step 3: Edit src/auth/session.ts...`) and auto-collapse on completion unless `--keep-open` is set or a matched highlight rule has `auto_expand = true`.
- **Follow mode:** scrolling up pauses auto-scroll (`▼ new activity`); pressing `G` jumps to the latest turn and resumes following.

---

## 2. Modal Workflow & Safe Git Undo

### Modal State Machine

```mermaid
stateDiagram-v2
    [*] --> NORMAL
    NORMAL --> INSERT : i / a
    INSERT --> NORMAL : Esc / Enter (send)
    NORMAL --> SEARCH : / or ?
    SEARCH --> NORMAL : Enter (jump) / Esc
    NORMAL --> COMMAND : colon (:)
    COMMAND --> NORMAL : Enter (run) / Esc
    NORMAL --> PIPE : pipe (|)
    PIPE --> NORMAL : Enter (run) / Esc
    NORMAL --> APPROVAL : Backend PermissionAsk
    APPROVAL --> NORMAL : [y] allow / [a] session / [n] deny
```

### Per-Turn Net Git Diff (`d`) & Conflict-Checked Undo (`u`)

Before and after each live turn inside a git repo, `thryd` snapshots your working tree using an isolated temporary `GIT_INDEX_FILE` under private `refs/thryd/<session>/<turn>-before|after` — never touching `.git/index`, `HEAD`, branches, or `git stash`.

```mermaid
flowchart LR
    A[Turn Starts] --> B["Snapshot Before\n(temp GIT_INDEX_FILE -> refs/thryd/...-before)"]
    B --> C[Agent Edits Multiple Files]
    C --> D["Snapshot After\n(refs/thryd/...-after)"]
    D --> E["Press d: Combined Net Diff Drawer"]
    D --> F["Press u: Conflict-Checked Revert\n(git apply --check --reverse)"]
    F -->|Clean| G[Reverts Only That Turn]
    F -->|Overlapping Later Edits| H[Refuses Safely & Reports Conflict]
```

Run **`:gc`** anytime to prune old `refs/thryd/*` refs (default retention: 14 days via `[git].snapshot_max_age_days`).

---

## 3. Watchlist Recipe Book (`~/.config/thryd/config.toml`)

Config path: `~/.config/thryd/config.toml` (macOS/Linux) or `%APPDATA%\thryd\config.toml` (Windows).

| Rule Field | Effect |
| --- | --- |
| `match_tool` | Regex matched against both raw tool name (`run_command`, `Edit`) and normalized kind (`bash`, `edit`, `write`, `read`) |
| `match_output` | Also test `pattern` against stdout/stderr (not just command/path input) |
| `color` | `green`, `red`, `yellow`, `magenta`, `blue`, or `cyan` |
| `pin_when_collapsed` | Keeps the matching `★` step visible right below `[+]` (`Enter`/click opens diff/stdout drawer, `y` yanks, `|` pipes) |
| `auto_expand` | Automatically expands the turn's stage when matched — ideal for failures or dangerous commands so calm turns stay folded while problems open automatically |
| `bell` | Rings terminal bell and sends an OSC 9 desktop notification |

Jump between all highlighted steps across a session at any time with **`]h`** (next) and **`[h`** (previous).

```toml
# Keep passing test suites calm & pinned; auto-expand only on failures or risky commands
[[highlights]]
name = "Test Suites"
match_tool = "Bash"
pattern = "(npm test|pnpm test|pytest|go test|cargo test|vitest)"
color = "green"
pin_when_collapsed = true

[[highlights]]
name = "Failures & Errors"
match_tool = "Bash"
match_output = true
pattern = "(FAIL|Error:|exit [1-9]|panic:|Traceback)"
color = "red"
pin_when_collapsed = true
auto_expand = true
bell = true

[[highlights]]
name = "Database & Auth Changes"
match_tool = "Edit|Write"
pattern = "(migrations/|auth/|schema\\.sql|\\.github/workflows/)"
color = "yellow"
pin_when_collapsed = true

[[highlights]]
name = "Dangerous Commands"
match_tool = "Bash"
pattern = "(git push --force|rm -rf|DROP TABLE|chmod 777)"
color = "magenta"
pin_when_collapsed = true
auto_expand = true
```

```toml
# Human-friendly permission categories (editable visually via Alt+P / :prefs)
# Safety invariants: deny > ask > allow; chained shell commands never auto-allow;
# sensitive paths (.env, ~/.ssh, credentials) & destructive commands stay guarded by default.
[[permissions]]
category = "readonly"
action = "allow"      # allow | ask | deny

[[permissions]]
category = "tests"
action = "allow"

[[permissions]]
category = "sensitive"
action = "ask"

[[permissions]]
category = "destructive"
action = "ask"
```

---

## 4. Per-CLI Deep Dive, Sidecar Watch Mode & Setup

### Live Sidecar Watch Mode (`thryd --watch`)
Prefer typing inside native `claude`, `opencode`, `pi`, or `agy` in one terminal pane while keeping a live collapsible overview in a second pane? Run:

```bash
thryd --watch                         # auto-detects and follows your most recent native session
thryd --watch /path/to/session.jsonl  # tail a specific JSONL transcript live (read-only)
```

Watch Mode stays strictly read-only — you still get collapsible stages, `★` watchlist pins, **Design Journey** (`Alt+J`), **Session Insights** (`Alt+I`), **Quick-Peek** (`p`), and regex search (`/`) updating live as the native CLI writes to disk.

### Claude Code (`@thryd/adapter-claude`)
- **Protocol:** Spawns `claude -p --output-format stream-json --input-format stream-json --verbose --permission-prompt-tool stdio --include-partial-messages --forward-subagent-text`.
- **Unique capabilities:** Bidirectional `control_request` / `control_response` inline `APPROVAL` cards, plus nested subagent (`Task` tool) trees via `parentToolUseId`.
- **Sessions:** Discovers `~/.claude/projects/**/*.jsonl` read-only (`Ctrl+P` -> `Tab` or `--resume <id>`).

### Pi Coding Agent (`@thryd/adapter-pi` & `pi-thryd`)
- **Standalone (`thryd --backend pi`):** Drives `pi --mode rpc` over strict `\n`-delimited JSONL framing, translates Pi `extension_ui_request` (`confirm`) into inline approval cards, and discovers `~/.pi/agent/sessions` (or `$PI_CODING_AGENT_DIR/sessions`) read-only.
- **Native extension (`pi install npm:pi-thryd`):** Adds `/thryd`, `/thryd-pins`, `/thryd-search <regex>`, `/thryd-files`, and `/thryd-export <file.md|file.html> [--redact]` directly inside Pi's own TUI.

### OpenCode (`@thryd/adapter-opencode` & `opencode-thryd`)
- **Standalone (`thryd --backend opencode`):** Drives `opencode run --format json` (continuing sessions via `--session`) and parses `opencode serve` SSE streams (`message.part.updated`, `permission.updated`, `session.error`), with read-only discovery of local `.jsonl` sessions (`OPENCODE_SESSIONS_DIR` override supported).
- **Native plugin (`npm install opencode-thryd`):** Hooks into `chat.message`, `message.updated`, `session.idle`, `session.error`, `tool.execute.before`, and `tool.execute.after`, exposing `formatThreadSummary()`, `formatPinnedSummary()`, `getQuickfixList()`, `search(query)`, and `exportSession("markdown" | "html", redact)`.

### Antigravity CLI (`@thryd/adapter-agy`)
- **Standalone (`thryd --backend agy`):** Drives `agy --input-format=stream-json --output-format=stream-json` with `--resume`, `--model`, `--mode` (default `accept-edits`), and `--effort`.
- **Sessions:** Reads `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` read-only (`AGY_BRAIN_DIR` override supported), stripping internal metadata wrappers and mapping `read_file`, `edit_file`, `write_file`, `run_command`, `search_web`, and `invoke_subagent` cleanly.

---

## 5. `/slash` Commands Inside `thryd`

Typing `/` in `INSERT` mode opens a live-filtered autocomplete menu (`↑`/`↓`, `Tab`, `Enter`) populated from your active CLI's commands, local `.claude/commands/*.md` & `.agents/skills/*/SKILL.md`, and `/thryd-*`:

| Type | Examples | Behavior in `INSERT` Mode |
| --- | --- | --- |
| **Native CLI commands & custom skills** | `/help`, `/compact`, `/clear`, `/review`, `/cost`, `.claude/commands/*`, `SKILL.md` | Forwarded directly to the active coding CLI (`claude`, `agy`, `pi`, `opencode`) — never stolen by `thryd`. |
| **`thryd` UI & session controls** | `/thryd-help`, `/thryd-theme nord`, `/thryd-sessions`, `/thryd-prefs`, `/thryd-insights`, `/thryd-audit`, `/thryd-gsearch`, `/thryd-handoff`, `/thryd-pr`, `/thryd-update`, `/thryd-export out.md`, `/thryd-filter`, `/thryd-files`, `/thryd-marks`, `/thryd-gc`, `/thryd-quit` | Handled locally by `thryd` (same as `:help`, `:prefs`, `:insights`, `:audit`, `:gsearch`, `:update`, `:q` — zero LLM tokens spent). |
| **Host interactive setup dialogs** | `/plugin`, `/mcp`, `/login`, `/config`, `/permissions`, `/hooks` | Seamless TTY hand-off: `thryd` suspends its screen, hands your terminal straight to the native CLI (also via `Tools▾ -> Open native <cli>`), and restores your conversation when you exit back. |

*(In `NORMAL` mode, `/` starts Vim-style deep regex search across prompts, replies, thinking, and collapsed steps. Tip: hold `Shift` while dragging with your mouse to select/copy terminal text, or press `y` to yank cleanly!)*

---

## 6. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Failed to spawn claude / pi / opencode / agy` | Confirm the CLI binary is installed and on your `PATH` (`which <cli>` or `where <cli>`). |
| Box-drawing lines look broken | Run with `thryd --ascii`, or switch to a Unicode-capable terminal (Windows Terminal, iTerm2, Kitty, Alacritty). |
| Colors look muted or unwanted | Try `View▾` themes (`catppuccin-mocha`, `vscode-dark`, `tokyo-night`, `dracula`, `nord`, `high-contrast`, `ansi-16`), or set `NO_COLOR=1` / `--no-color`. |
| Want to verify `thryd` with zero tokens spent | Run `npx thryd-cli --demo` (or `thryd --demo agy` / `pi` / `opencode`, or `thryd --view <session.jsonl>`). |
