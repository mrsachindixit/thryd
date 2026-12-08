# `opencode-thryd` — Native OpenCode Plugin for `thryd`

Bring `thryd`'s conversation-thread grouping, `[+]` step badges, `★` watchlist auto-pinning, deep search, quickfix indexing, and Markdown/HTML export directly into **OpenCode**.

## Install

```bash
npm install opencode-thryd
```

Register `opencode-thryd` in your OpenCode plugin configuration (`opencode.json`).

## Capabilities

- Hooks into `chat.message`, `message.updated`, `session.idle`, `session.error`, `tool.execute.before`, and `tool.execute.after`.
- Groups tool calls and outputs into clean `ThreadTurn` / `StepNode` trees via `@thryd/core`.
- Applies `~/.config/thryd/config.toml` watchlist rules to pin critical test runs, errors, and sensitive file edits.
- Exposes programmatic `formatThreadSummary()`, `formatPinnedSummary()`, `getQuickfixList()`, `search(query)`, and `exportSession("markdown" | "html", redact)`.

For full standalone modal Vim navigation (`j/k`, `Enter`, `d`/`u` git undo, `:copen`), run `thryd --backend opencode`.

See the full documentation at [github.com/mrsachindixit/thryd](https://github.com/mrsachindixit/thryd).
