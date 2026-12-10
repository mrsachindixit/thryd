# Release Notes

All notable user-facing changes to **`thryd`** (`thryd-cli`, `pi-thryd`, `opencode-thryd`) are documented here.

---

## [Unreleased] — v0.2.0

### Added
- **Session Insights, Loop Alerts & Model-Tier Coach (Top Bar `Insights` / `Alt+I` / `:insights`):** Dedicated local-only, zero-token post-session retro view showing your active model & detected tier (`light` / `standard` / `heavy`), live `⚠` loop alerts and per-turn token outlier badges (`⚠ 48k tok`), repetitive manual approval analysis, mid-session pivot/prompting insights, **zero-maintenance model-tier & task-scoping suggestions** (lighter models for small clean tasks, Plan mode or stronger models for broad struggles), **positive reinforcement praise** (`✓ GREAT`) for cleanly paced sessions, and 1-key **`[a]`** actions to save exact safe permission or highlight rules straight to `config.toml`.
- **Human-Friendly Preferences View (`Alt+P` / `Mode▾ -> Preferences` / `:prefs`) & Declarative `[[permissions]]`:** Toggle 6 plain-English permission categories (*Read-only inspection*, *Local tests & linters*, *Builds & compilers*, *Workspace code edits*, *Sensitive files & secrets*, *Destructive commands*) between **`Auto-Allow` · `Ask Me` · `Block`** (saved straight to `config.toml` with strict `Block > Ask > Allow` priority, implicit guards on sensitive/destructive targets, and zero auto-allow on chained shell commands), plus **`[v]` inline raw TOML preview** and a **clickable `[ Edit config.toml ]` link / `[o]`** with strict TOML reload validation.
- **Quick-Peek File Viewer (`p` / `v` / `:peek`):** Read-only, workspace-confined numbered file preview overlay for any file created or modified by the agent (256 KB cap, binary detection, transcript fallback), with `d` net-diff toggle, `o` external `$EDITOR` hand-off, and `Esc` to close — fast visibility without turning `thryd` into an IDE clone.
- **Design Journey Context Handoff (`[h]` in `Alt+J`) & PR Description Builder (`[p]` / `--export-pr`):** Distill a clean, un-spun Context Brief from Design Journey to start a fresh session without losing architectural constraints, or copy/export a redacted PR-ready summary combining Design Journey + changed files + verification status.
- **Live Sidecar Watch Mode (`thryd --watch [session.jsonl]` / `-w`):** Tail a live native `claude`, `opencode`, `pi`, or `agy` transcript read-only in a second terminal pane with zero subprocess wrapping while keeping collapsible stages, `★` watchlist alerts, live loop warnings, Design Journey, and Session Insights.
- **End-of-Session Net Audit & Per-File Safe Undo (`r` / `:audit` / `Tools▾ -> Session Net Audit`):** Review every file created or modified across a session with line deltas, Quick-Peek (`p`/`Enter`), per-file net git diff (`d`), and conflict-checked single-file undo (`u`) that leaves unrelated edits untouched.
- **Cross-Session Global Search (`Ctrl+Shift+F` / `Alt+G` / `:gsearch`):** Instant local regex/substring search across all discovered `claude`, `opencode`, `pi`, and `agy` transcripts read-only — press `Enter` (or click) to open the matching session and jump directly to the hit.
- **Compaction Dividers (`── ✂ context compacted ──`):** Automatically detects compaction boundaries (`compact_boundary` / `ContextCompacted`) and draws a clear visual divider right in the conversation timeline.
- **Explicit Click-Only Update Check (`Tools▾ -> Check for updates` / `thryd --check-update` / `:update`):** Check npm for a newer `thryd-cli` release strictly on demand — zero automatic background network calls.

### Improved
- **Selection & Theme Contrast Across All 7 Themes (`selectedFg` / `selectedMutedFg`):** Eliminated low-contrast selection bars in `Journey`, `Insights`, `Preferences`, `Sessions`, and `ansi-16`, and broadened TrueColor detection (`VS Code`, `WezTerm`, `iTerm2`, `Alacritty`, `Ghostty`, `Kitty`, Windows Terminal).
- **Full Top-Bar `←`/`→` Menu Cycling & Mouse Handling:** Arrow cycling now walks smoothly through every interactive menu including `Search` (while safely skipping `Quit`); mouse clicks & wheel work cleanly inside `Preferences`, `Insights`, `Net Audit`, `Global Search`, and `Quick-Peek` without bleeding through or prematurely wiping status toasts.
- **Historical Turn Durations & `agy` Windows Spawning:** Historical interrupted turns now preserve their true duration instead of computing against wall-clock time, and direct `agy.exe` spawning uses `windowsHide: true` on Windows.

---

## [0.1.0] — 2026-12-09

Initial public release of **`thryd`** (`thryd-cli` on npm + Linux/macOS/Windows standalone binaries on GitHub Releases).

### Highlights
- **Collapsible Conversation TUI (`@thryd/tui`):** Custom zero-dependency 2D `ScreenBuffer` with CSI 2026 synchronized output (<100 ms render on 1,000-turn / 50,000-step sessions), collapsible `[+]` tool stages and `@agent` replies, clickable IDE top menu bar (`Alt+S/J/L/C/M/T/V/H/Q` + `←`/`→` cycling), right-edge scrollbar, live click-and-drag text selection auto-copy, and 7 built-in IDE themes (`catppuccin-mocha`, `vscode-dark`, `tokyo-night`, `dracula`, `nord`, `high-contrast`, `ansi-16`).
- **Four Coding CLI Backends + Beta Native Extensions:** Drives locally installed **Claude Code** (`claude`), **OpenCode** (`opencode`), **Pi Coding Agent** (`pi`), and **Antigravity CLI** (`agy`) with zero credential handling, live same-backend session resume, in-place `View▾ -> Switch CLI`, seamless TTY hand-off for native setup dialogs (`/plugin`, `/mcp`, `/login`, `/config`), plus `pi-thryd` and `opencode-thryd` beta native extensions.
- **Actionable `★` Watchlist Highlights:** Configurable regex rules in `config.toml` (and live interactive `★ Highlights` manager) supporting pinning above the fold, `auto_expand = true`, terminal/OSC 9 bell notifications, and `]h` / `[h` jump navigation.
- **Dedicated Design Journey View (`Alt+J` / `--export-journey`):** Local-first, deterministic, zero-token timeline of goals, user pivots (configurable `[journey].pivot_keywords`), blockers, and verified outcomes with 2-way jump-to-turn linking, 1-line notes, and redacted PR Markdown export.
- **Developer Workflow & Safety:** Deep regex search (`Ctrl+F` / `/`) across collapsed logs, per-turn net git diff (`d`) & conflict-checked undo (`u`) via private `refs/thryd/*` snapshots (supporting subdirectories & worktrees), Quickfix drawer (`Ctrl+G`), auto-expanding multi-line prompt box with `@file` & live `/` autocomplete, built-in zero-token `npx thryd-cli --demo`, terminal escape-sequence sanitization, external-path & secret `--redact` scrubbing, and direct native executable spawning on Windows without `cmd.exe`.
