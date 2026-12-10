# `thryd` — Collapsible Conversational Terminal UI for AI Coding Agents

**AI coding CLIs dump everything in sequence. `thryd` folds Claude Code, Pi, OpenCode, and Antigravity CLI (`agy`) sessions into a clean, collapsible conversation view — with actionable `★` watchlist pins, a dedicated Design Journey timeline, deep regex search, and per-turn git diff/undo.**

## Try It in 3 Seconds (Zero Tokens, No CLI Needed)

```bash
npx thryd-cli --demo
```

## Install & Run With Your Coding CLI

```bash
# Install once globally (Node.js >= 20)
npm install -g thryd-cli

# Launch thryd around your already-installed coding CLI
thryd                    # auto-detects claude / pi / opencode / agy
thryd --backend claude   # drives Claude Code (inline permission cards + subagents)
thryd --backend pi       # drives Pi Coding Agent
thryd --backend opencode # drives OpenCode
thryd --backend agy      # drives Antigravity CLI (agy)
# Watch a live native CLI session read-only in a second terminal pane
thryd --watch
```

## Highlights

- **Collapsible Stages & Replies:** Intermediate reads, edits, thinking, and bash runs fold into `[+]` stage bars; click `[−]`/`[+]` or press `←`/`→` to toggle.
- **IDE Top Menu Bar (`Alt+S/J/I/L/C/M/P/T/V/H/Q` + `←`/`→`):** Live same-backend session resume, **Design Journey**, **Session Insights**, deep regex search, live `★ Highlights` rule editor, native CLI commands, permission mode & **Preferences** (`Alt+P`), `Switch CLI`, and **7 built-in IDE themes** (`catppuccin-mocha`, `vscode-dark`, `tokyo-night`, `dracula`, `nord`, `high-contrast`, `ansi-16`).
- **Human-Friendly Permission Preferences (`Alt+P` / `:prefs`):** Toggle 6 plain-English categories (*Read-Only*, *Tests*, *Builds*, *File Edits*, *Sensitive Files*, *Destructive*) between `Ask Me`, `Auto-Allow`, and `Block` (saved straight to `config.toml`, with `[o]` to inspect raw TOML).
- **Dedicated Design Journey (`Alt+J`) + Handoff & PR Builder:** Deterministic, zero-token decision timeline with 2-way jump-to-turn linking, `[h]` fresh-session context handoff prompt, and `[p]` / `--export-pr` redacted PR description generator.
- **Zero-Token Session Insights (`Alt+I`) & Loop Detection:** Flags edit loops, command retries, token spikes (`⚠ 48k tok`), repetitive approvals (1-key `[a]` to save a safe rule), model-tier coaching, and highlights clean habits.
- **End-of-Session Net Audit (`r`), Global Search (`Alt+G` / `Ctrl+Shift+F`), Quick-Peek (`p`) & Sidecar Watch Mode (`--watch`):** Review every modified file with conflict-checked single-file undo, search across all local CLI transcripts, quick-peek files read-only, or tail native CLI sessions live in a second pane.
- **Compaction Dividers & Explicit Update Check (`--check-update`):** Visual `── ✂ context compacted ──` timeline markers and strictly on-demand update checking (`Tools▾ -> Check for updates` — zero background network calls).
- **Modern Prompt & Clipboard Ergonomics:** Auto-expanding multi-line prompt box, `@file` workspace autocomplete, live `/` command autocomplete, seamless TTY hand-off for native setup dialogs (`/plugin`, `/mcp`, `/login`), live click-and-drag auto-copy, and per-turn conflict-checked git undo (`d`/`u`).
- **Local-Only & Zero Credentials:** Spawns your existing CLI without reading or proxying tokens.

Full documentation, screenshots, watchlist recipes, and standalone OS binaries: **[github.com/mrsachindixit/thryd](https://github.com/mrsachindixit/thryd)**.
