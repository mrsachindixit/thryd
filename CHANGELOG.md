# Release Notes

All notable user-facing changes to **`thryd`** (`thryd-cli`, `pi-thryd`, `opencode-thryd`) are documented here.

---

## [Unreleased] — v0.2.0 (In Progress)

### Added
- **Quick-Peek File Viewer (`p` / click file path):** Read-only, syntax-tinted file preview overlay for any file created or modified by the agent, with line numbers, `d` net-diff toggle, `o` external `$EDITOR` hand-off, and `Esc` to close — fast visibility without turning `thryd` into an IDE clone.
- **Human-Friendly Preferences View (`Alt+P` / `Mode▾ -> Preferences` / `:prefs`) & Declarative `[[permissions]]`:** Toggle 6 plain-English permission categories (*Read-only inspection*, *Local tests & linters*, *Builds & compilers*, *Workspace code edits*, *Sensitive files & secrets*, *Destructive commands*) between **`Auto-Allow` · `Ask Me` · `Block`** (saved straight to `config.toml` with `Block > Ask > Allow` safety priority), plus `[o]` to open and edit raw `config.toml` regexes anytime.
- **Live Loop Detection, Token Outlier Badges & Deterministic Session Insights (`Alt+I` / `:insights`):** Local-only, zero-token analysis of repetitive approvals, edit/failure loops, token/context growth spikes (plus `⚠ 48k tok` outlier badges on expensive turns), and mid-session course corrections — with 1-key `[a]` actions to save suggested permission or highlight rules straight to `config.toml`.
- **Design Journey Context Handoff (`[h]` in `Alt+J`) & PR Export (`--export-pr`):** Distill a clean, un-spun Context Brief from Design Journey to start a fresh session without losing architectural constraints, or export a PR-ready summary combining Design Journey + changed files + verification results.
- **Live Sidecar Watch Mode (`thryd --watch [session.jsonl]`):** Tail a live native `claude`, `opencode`, `pi`, or `agy` transcript in a second pane with zero subprocess wrapping while keeping collapsible stages, `★` watchlist alerts, loop warnings, and live Design Journey.

---

## [0.1.0] — 2026-12-09

Initial public release of **`thryd`** (`thryd-cli` on npm + Linux/macOS/Windows standalone binaries on GitHub Releases).

### Highlights
- **Collapsible Conversation TUI (`@thryd/tui`):** Custom zero-dependency 2D `ScreenBuffer` with CSI 2026 synchronized output (<100 ms render on 1,000-turn / 50,000-step sessions), collapsible `[+]` tool stages and `@agent` replies, clickable IDE top menu bar (`Alt+S/J/L/C/M/T/V/H/Q` + `←`/`→` cycling), right-edge scrollbar, live click-and-drag text selection auto-copy, and 7 built-in IDE themes (`catppuccin-mocha`, `vscode-dark`, `tokyo-night`, `dracula`, `nord`, `high-contrast`, `ansi-16`).
- **Four Coding CLI Backends + Beta Native Extensions:** Drives locally installed **Claude Code** (`claude`), **OpenCode** (`opencode`), **Pi Coding Agent** (`pi`), and **Antigravity CLI** (`agy`) with zero credential handling, live same-backend session resume, in-place `View▾ -> Switch CLI`, seamless TTY hand-off for native setup dialogs (`/plugin`, `/mcp`, `/login`, `/config`), plus `pi-thryd` and `opencode-thryd` beta native extensions.
- **Actionable `★` Watchlist Highlights:** Configurable regex rules in `config.toml` (and live interactive `★ Highlights` manager) supporting pinning above the fold, `auto_expand = true`, terminal/OSC 9 bell notifications, and `]h` / `[h` jump navigation.
- **Dedicated Design Journey View (`Alt+J` / `--export-journey`):** Local-first, deterministic, zero-token timeline of goals, user pivots (configurable `[journey].pivot_keywords`), blockers, and verified outcomes with 2-way jump-to-turn linking, 1-line notes, and redacted PR Markdown export.
- **Developer Workflow & Safety:** Deep regex search (`Ctrl+F` / `/`) across collapsed logs, per-turn net git diff (`d`) & conflict-checked undo (`u`) via private `refs/thryd/*` snapshots (supporting subdirectories & worktrees), Quickfix drawer (`Ctrl+G`), auto-expanding multi-line prompt box with `@file` & live `/` autocomplete, built-in zero-token `npx thryd-cli --demo`, terminal escape-sequence sanitization, external-path & secret `--redact` scrubbing, and direct native executable spawning on Windows without `cmd.exe`.
