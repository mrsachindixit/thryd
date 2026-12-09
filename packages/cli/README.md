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
```

## Highlights

- **Collapsible Stages & Replies:** Intermediate reads, edits, thinking, and bash runs fold into `[+]` stage bars; click `[−]`/`[+]` or press `←`/`→` to toggle.
- **IDE Top Menu Bar (`Alt+S/J/L/C/M/T/V/H/Q` + `←`/`→`):** Live same-backend session resume, **Design Journey**, deep regex search, live `★ Highlights` rule editor, native CLI commands, permission mode switcher, `Switch CLI`, and **7 built-in IDE themes** (`catppuccin-mocha`, `vscode-dark`, `tokyo-night`, `dracula`, `nord`, `high-contrast`, `ansi-16`).
- **Dedicated Design Journey (`Journey` / `Alt+J`):** Deterministic, zero-token decision timeline with 2-way jump-to-turn linking, configurable `[journey].pivot_keywords`, 1-line notes, and redacted PR Markdown export (`--export-journey`).
- **Modern Prompt & Clipboard Ergonomics:** Auto-expanding multi-line prompt box, `@file` workspace autocomplete, live `/` command autocomplete, seamless TTY hand-off for native setup dialogs (`/plugin`, `/mcp`, `/login`), live click-and-drag auto-copy, and per-turn conflict-checked git undo (`d`/`u`).
- **Local-Only & Zero Credentials:** Spawns your existing CLI without reading or proxying tokens.

Full documentation, screenshots, watchlist recipes, and standalone OS binaries: **[github.com/mrsachindixit/thryd](https://github.com/mrsachindixit/thryd)**.
