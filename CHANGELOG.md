# Changelog

## 0.1.0 — Initial Milestone Implementation

- **Milestone 1 (Scaffolding, Data Model & Parser):**
  - Initialized pnpm TypeScript monorepo (`@thryd/core`, adapters, `@thryd/tui`, `thryd` CLI, `pi-thryd`, `opencode-thryd`).
  - Implemented `AgentEvent`, `ThreadTurn`, `StepNode`, `TurnGrouper`, `config.toml` loader (`smol-toml`), watchlist highlights/auto-pinning, and Claude `.jsonl` + `stream-json` parser with fixture tests (`fixtures/sample-session.jsonl`, `fixtures/real-claude-session.jsonl`).
- **Milestone 2 (Core TUI & Collapsible Tree Renderer):**
  - Built zero-dependency differential `ScreenBuffer` with CSI 2026 synchronized output, theme/glyph system (`--ascii`, `NO_COLOR`, Catppuccin Mocha / Nord / High Contrast / ANSI-16), virtualized layout, mouse support, `--view` offline viewer, and golden snapshot tests in `testdata/golden/`.
- **Milestone 3 (Live Subprocess Bridge & Permissions):**
  - Implemented bidirectional `ClaudeBridge` (`stream-json` input/output, `--resume`, interrupt, inline `APPROVAL` card with `[y]/[a]/[n]/[d]`, token & cost status bar).
- **Milestone 4 (Power Features):**
  - Implemented `/` & `?` deep regex search with auto-expand/re-collapse, `:filter`, `m{a-z}`/`'{a-z}` marks, `Ctrl+P` fuzzy turn/session picker, `:copen`/`Ctrl+G` quickfix drawer, per-turn git snapshots (`refs/thryd/*`), net diff (`d`), conflict-checked revert (`u`), `:gc`, yank (`y`/`Y`), Unix pipe (`|`), command-line mode (`:`) with Tab completion, and `?`/`F1` help overlay.
- **Milestone 5 (Pi, OpenCode & Antigravity CLI Adapters + Native Extensions):**
  - Added `@thryd/adapter-pi` (`pi --mode rpc`, RPC `extension_ui_request` confirmation mapping, `listPiSessions()`), `@thryd/adapter-opencode` (`opencode run --format json`, SSE `parseOpenCodeSse()`, server permission response, `listOpenCodeSessions()`), `@thryd/adapter-agy` (`agy -p --input-format stream-json --output-format stream-json`, `transcript.jsonl` parser, `listAgySessions()`), multi-backend CLI session discovery & auto-detection, `pi-thryd` (`/thryd`, `/thryd-pins`, `/thryd-search`, `/thryd-files`, `/thryd-export`), and `opencode-thryd` (error/reply capture, pins, quickfix, search, Markdown/HTML export).
- **Milestone 6 (Export, Repo Structure, Privacy Guard & Release Polish):**
  - Added Markdown (`<details><summary>`) and standalone HTML exporters with `--redact`, `auto_expand = true` watchlist rule action + `]h`/`[h` jump-to-highlight navigation, `demo.tape`, TrueColor SVG screenshots (`scripts/render-screenshots.mjs`), `README.md`, consolidated `docs/GUIDE.md`, GitHub issue/PR templates, `SECURITY.md`, `CONTRIBUTING.md`, `.local/` private workspace separation, `scripts/check-hygiene.mjs` + `.githooks/pre-commit`, `scripts/setup-git.mjs`, `Makefile`, CI workflow (`.github/workflows/ci.yml`), and multi-OS GitHub Release workflow with SHA256 checksums (`.github/workflows/release.yml`).
- **Milestone 7 (Visual IDE Polish, Design Journey & Launch Readiness):**
  - Added colorful IDE-style Top Menu Bar (`Sessions │ Journey │ Search │ ★ Highlights │ Commands▾ │ Mode▾ │ Tools▾ │ View▾ │ Help │ Quit`) with `Alt` shortcuts and full `←`/`→` arrow cycling, plus 7 built-in IDE themes (`catppuccin-mocha`, `vscode-dark`, `tokyo-night`, `dracula`, `nord`, `high-contrast`, `ansi-16`).
  - Added dedicated full-canvas **Design Journey** view (`Alt+J` / `--export-journey`) with deterministic decision/pivot/blocker extraction, configurable `[journey].pivot_keywords`, 2-way turn position syncing, 1-line developer annotations, redacted PR Markdown export with `#turn-N` anchors, and opt-in LLM polish.
  - Added live interactive `★ Highlights` rule manager, live click-and-drag text selection auto-copy, auto-expanding multi-line wrapped prompt box with `@file` & `/` command autocomplete, same-backend live session resume + `View▾ -> Switch CLI`, seamless native CLI TTY hand-off (`/plugin`, `/mcp`, `/login`, `/config`), collapsible `@agent` replies, interactive right-edge scrollbar, built-in zero-token `thryd --demo`, and zero-dependency bundles for `thryd`, `pi-thryd`, and `opencode-thryd`.
