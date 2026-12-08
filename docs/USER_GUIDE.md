# `thryd` Visual User Guide

> **Turn flat, noisy AI coding agent scrollback into a calm, keyboard-driven conversation view.**

[![Back to README](https://img.shields.io/badge/←_Back_to-README-1e1e2e?style=flat-square)](../README.md)
[![Backends Guide](https://img.shields.io/badge/Backends-Claude_·_Pi_·_OpenCode-89b4fa?style=flat-square)](./BACKENDS.md)
[![Repo & Privacy](https://img.shields.io/badge/Workspace-Privacy_&_Git_Guide-a6e3a1?style=flat-square)](./WORKSPACE_AND_PRIVACY.md)

---

## 1. Before & After: Why a Collapsible Conversation View?

In standard CLI coding agents, a single prompt can emit 250+ lines of thinking blocks, file reads, edit diffs, and command stdout — burying your conversation in scroll clutter.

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

---

## 2. Anatomy of the `thryd` Interface

<p align="center">
  <img src="./assets/hero-thread.svg" alt="thryd real Catppuccin Mocha TrueColor interface showing collapsed turn with pins and expanded turn" width="100%" />
</p>

```text
┌─ thryd ─────────────────────────────────────── backend: claude · main* ─┐  ◄── ① Header (active backend + git branch/dirty)
│                                                                         │
│  @you · 2m ago                                                          │  ◄── ② Top-level post (your prompt)
│  Fix the 401 token refresh race condition in src/auth/session.ts        │
│  │                                                                      │
│  ├─▶ [+] 6 steps · 2 reads · 1 edit · 1 bash (14.2s)     [Enter: open]  │  ◄── ③ Collapsible sub-thread summary bar
│  │   └── ★ Bash: npm test -- session.test.ts  ✓ exit 0      [PINNED]    │  ◄── ④ Watchlist auto-pinned critical step
│  │                                                                      │
│  └─▶ @claude · 1m ago                                                   │  ◄── ⑤ Agent's final answer (always visible)
│      Fixed the race condition by adding an in-flight refresh lock in    │
│      `refreshAccessToken()`. All 14 auth tests pass.                    │
│                                                                         │
│ ─────────────────────────────────────────────────────────────────────── │
│                                                                         │
│  @you · just now                                                        │
│  Add a unit test for two simultaneous expired requests                  │
│  │                                                                      │
│  ├─▼ [-] 4 steps · 1 read · 1 edit · 1 bash                             │  ◄── ⑥ Expanded sub-thread (`Enter` / `Space` / `za`)
│  │   ├── Thinking: Need to mock fetch and trigger parallel calls...     │
│  │   ├── Read src/auth/session.test.ts (lines 1-95)                     │
│  │   ├── Edit src/auth/session.test.ts (+28 -2)                         │      (Press `Enter` on any step to open its
│  │   └── ★ Bash: npm test -- session.test.ts  ✓ exit 0 (1.8s) [PINNED]  │       syntax-highlighted diff / output drawer!)
│  │                                                                      │
│  └─▶ @claude · just now                                                 │
│      Added `"deduplicates concurrent refresh calls"` and verified pass. │
│                                                                         │
├─────────────────────────────────────────────────────────────────────────┤
│ NORMAL │ Thread 2/2 │ 12.4k tok · $0.08 │ [j/k] move [Enter] fold [i]   │  ◄── ⑦ Width-adaptive status bar
└─────────────────────────────────────────────────────────────────────────┘
```

### Live Execution & Follow Mode

- While a turn is running, the sub-thread row shows a live spinner (`⠋ Step 3: Edit src/auth/session.ts...`).
- When the agent finishes, the sub-thread **auto-collapses** into its `[+]` summary bar (disable with `--keep-open` or `:set keepopen`).
- Scrolling up pauses auto-scroll and shows a `▼ new activity` badge. Press **`G`** to jump to the latest turn and resume follow mode.

---

## 3. Modal Vim / `mutt` Workflow

`thryd` uses familiar modal states so every navigation and inspection command is one keystroke away without leaving the home row.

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

### Essential Keybindings

| Category | Keys | Action |
| --- | --- | --- |
| **Navigate** | `j` / `k` · `↑` / `↓` | Move focus down / up (`5j`, `10k` counts supported) |
| **Jump Turns** | `J` / `K` · `]` / `[` | Jump to next / previous top-level turn |
| **Fold / Inspect** | `Enter` · `Space` · `za` | Toggle sub-thread fold, or open focused step's diff/output drawer |
| **Fold All** | `zM` / `zR` | Collapse all / expand all sub-threads |
| **Top / Bottom** | `gg` / `G` | Jump to first turn / latest turn (resumes follow mode) |
| **Scroll** | `Ctrl+D` / `Ctrl+U` | Half-page down / up |
| **Reply** | `i` / `a` | Enter `INSERT` mode (`Shift+Enter` newline, `Ctrl+X Ctrl+E` `$EDITOR`) |
| **Interrupt / Quit** | `Ctrl+C` / `:q` | Interrupt running turn (twice in 1s to quit) / quit |

---

## 4. Deep Search, Filtering & Quickfix

<p align="center">
  <img src="./assets/search-hit.svg" alt="Deep regex search auto-expanding collapsed step in thryd" width="92%" />
</p>

Standard CLI agents lose tool output once it scrolls off-screen or gets folded. `thryd` indexes **everything** — prompts, replies, thinking, diffs, and collapsed stdout.

- **`/` (forward) & `?` (backward):** Incremental regex search across all turns and collapsed steps.
- **`n` / `N`:** Jump between hits — `thryd` **automatically expands** the collapsed sub-thread containing the match and highlights the matching line, then cleanly re-collapses it when you move on.
- **`*`:** Immediately search for the identifier or file path under the cursor.
- **`:filter <pattern>`:** Hide non-matching turns (like `mutt`'s limit view). Run `:filter` with no argument to show all turns again.
- **`Ctrl+G` / `:copen`:** Open the **Quickfix Drawer** listing every touched file (`Read`/`Edit`/`Write`) and every failed command across the session. Press `Enter` to jump to the step or `o` to open the file in `$EDITOR`.
- **`m{a-z}` & `'{a-z}`:** Set and jump to persistent Vim bookmarks (`:marks` lists them).
- **`Ctrl+P`:** Fuzzy turn picker (`Tab` switches to the multi-backend **Sessions Picker**).

---

## 5. Watchlist Highlights & Auto-Pinning (`config.toml`)

Never miss a failing test, a migration edit, or a dangerous command hidden inside a collapsed sub-thread. Steps matching a rule with `pin_when_collapsed = true` get a `★` badge and stay **pinned right underneath the `[+]` summary bar**.

Create `~/.config/thryd/config.toml` (Windows: `%APPDATA%\thryd\config.toml`) or copy [fixtures/config.toml](../fixtures/config.toml):

```toml
[ui]
auto_collapse = true
show_line_numbers = true
theme = "catppuccin-mocha"   # catppuccin-mocha | nord | high-contrast | ansi16

[keymap]
# Override any default keybinding, e.g.:
# toggle = "o"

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
bell = true                  # Sends terminal bell / OSC 9 desktop notification!

[[highlights]]
name = "Sensitive Files"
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

[redact]
patterns = ["(?i)api[_-]?key\\s*[:=]\\s*\\S+", "sk-[A-Za-z0-9_-]{20,}"]
```

---

## 6. Per-Turn Net Git Diff (`d`) & Safe Undo (`u`)

Instead of reading five sequential `Edit` steps on the same file, `thryd` snapshots your working tree before and after every live turn inside a git repo — **without ever touching your staging index, HEAD, branches, or `git stash`**.

```mermaid
flowchart LR
    A[Turn Starts] --> B["Snapshot Before\n(temp GIT_INDEX_FILE -> refs/thryd/...-before)"]
    B --> C[Agent Edits Multiple Files]
    C --> D["Snapshot After\n(refs/thryd/...-after)"]
    D --> E["Press d: Net Diff Drawer"]
    D --> F["Press u: Conflict-Checked Revert\n(git apply --check --reverse)"]
    F -->|Clean| G[Reverts Only That Turn]
    F -->|Later Turn Touched Same Lines| H[Refuses Safely & Shows Conflict]
```

- Run **`:gc`** anytime to prune old `refs/thryd/*` snapshots.
- Outside a git repository, `d` and `u` disable gracefully with an informational status message.

---

## 7. Inline Permission Approval Cards

<p align="center">
  <img src="./assets/approval-card.svg" alt="Inline permission approval card in thryd" width="92%" />
</p>

When a backend asks for tool authorization in headless mode, `thryd` renders an inline approval card right inside the active sub-thread and switches the status bar to **`APPROVAL`** mode:

```text
  │   ┌─ ⚠ Permission Request: Bash ───────────────────────────────┐
  │   │  command: npm test -- session.test.ts                      │
  │   │  [y] Allow once   [a] Allow session   [n] Deny   [d] Full  │
  │   └────────────────────────────────────────────────────────────┘
```

- **`y`** — Allow this single tool invocation.
- **`a`** — Allow this tool for the rest of the session.
- **`n`** — Deny (returns a denial message to the agent so it can adjust).
- **`d`** — Open the full JSON input / diff in the inspection drawer before deciding.

---

## 8. Yank (`y`), Unix Pipe (`|`) & Shareable Exports

- **`y`** — Copy the focused reply, code block, or command to your clipboard (OSC 52 + native clipboard fallback on Windows/macOS/Linux).
- **`Y`** — Copy the entire focused turn as clean Markdown.
- **`| <cmd>`** — Pipe the focused reply or step output into any Unix/shell tool (`| jq .`, `| git apply --stat`, `| grep -i error`) and view stdout in a drawer.
- **`:w thread.md`** or **`:w thread.html`** — Export the current session (or `:filter`ed view) as collapsible GitHub-Flavored Markdown (`<details><summary>…</summary>…</details>`) or a self-contained single-file HTML page.
- **Batch CLI export with redaction:**
  ```bash
  thryd --view fixtures/sample-session.jsonl --export thread.md --redact
  thryd --view fixtures/sample-session.jsonl --export thread.html --redact
  ```
  `--redact` replaces paths outside the current project root and masks strings matching `[redact].patterns` in `config.toml`.

---

## 9. Themes & Accessibility

| Flag / Setting | Effect |
| --- | --- |
| `:theme catppuccin-mocha` | Default soft dark palette (TrueColor) |
| `:theme nord` | Cool Arctic blue-grey palette |
| `:theme high-contrast` | Bold high-contrast palette for bright rooms / accessibility |
| `:theme ansi16` | Classic 16-color terminal palette |
| `thryd --ascii` | Replaces Unicode box-drawing glyphs (`│`, `├─▶`, `★`) with pure ASCII (`|`, `+->`, `*`) |
| `NO_COLOR=1` / `--no-color` | Strips all ANSI color escape sequences cleanly |
