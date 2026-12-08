# `pi-thryd` — Native Pi Coding Agent Extension for `thryd`

Bring `thryd`'s conversation-thread grouping, `[+]` step summary badges, `★` watchlist auto-pinning, deep regex search, quickfix indexing, and redacted Markdown/HTML export directly inside **Pi Coding Agent**.

## Install

```bash
pi install npm:pi-thryd
```

## Slash Commands Inside Pi

| Command | Description |
| --- | --- |
| `/thryd` | Show conversational thread summary of every turn with `[+]` counts and `★` pins |
| `/thryd-pins` | List only watchlist-pinned critical steps (tests, failures, sensitive edits) |
| `/thryd-search <regex>` | Search across prompts, replies, thinking, and collapsed tool outputs |
| `/thryd-files` | Quickfix view of all touched files and failed commands |
| `/thryd-export <file.md\|file.html> [--redact]` | Export session as collapsible GFM Markdown or standalone HTML |

## Configuration

`pi-thryd` automatically loads your shared `~/.config/thryd/config.toml` watchlist highlights and redaction patterns.

For full interactive modal Vim navigation (`j/k`, `Enter`, `zM/zR`, `d`/`u` git undo), run the standalone TUI with `thryd --backend pi`.

See the full documentation at [github.com/mrsachindixit/thryd](https://github.com/mrsachindixit/thryd).
