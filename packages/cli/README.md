# `thryd` — Collapsible Conversational Terminal UI for AI Coding Agents

Restructure noisy Claude Code, Pi, OpenCode, and Antigravity CLI (`agy`) logs into a clean, keyboard-driven **conversation view** with stage-by-stage folding and Vim/`mutt` ergonomics.

## Quickstart

```bash
# Run immediately
npx thryd

# Or install globally
npm install -g thryd

# Inspect an offline transcript (zero tokens spent)
thryd --view session.jsonl

# Select a specific backend
thryd --backend claude
thryd --backend pi
thryd --backend opencode
thryd --backend agy

# Export to collapsible GitHub-Flavored Markdown or standalone HTML
thryd --view session.jsonl --export thread.md --redact
```

See the complete visual user guide, keybinding cheat sheet, and backend matrix at [github.com/mrsachindixit/thryd](https://github.com/mrsachindixit/thryd).
