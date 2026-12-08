# Backends & Native Extensions Guide

> **`thryd` supports Claude Code, Pi Coding Agent, OpenCode, and Antigravity CLI (`agy`) from a single TypeScript monorepo — either via the standalone modal TUI or via first-class native extensions.**

[![Back to README](https://img.shields.io/badge/←_Back_to-README-1e1e2e?style=flat-square)](../README.md)
[![Visual User Guide](https://img.shields.io/badge/Guide-Visual_User_Guide-cba6f7?style=flat-square)](./USER_GUIDE.md)
[![Workspace & Privacy](https://img.shields.io/badge/Workspace-Privacy_&_Git_Guide-a6e3a1?style=flat-square)](./WORKSPACE_AND_PRIVACY.md)

---

## 1. How `thryd` Connects to All Four Ecosystems

<p align="center">
  <img src="./assets/backends-showcase.svg" alt="thryd running on Claude Code, Pi Coding Agent, OpenCode, and Antigravity CLI" width="100%" />
</p>

All backend adapters translate each tool's native wire protocol into one shared `AgentEvent` stream in `@thryd/core`. Both native extensions (`pi-thryd` and `opencode-thryd`) reuse the exact same `@thryd/core` turn grouper, watchlist engine, search index, quickfix builder, and Markdown/HTML exporters.

```mermaid
flowchart TB
    subgraph Backends["Your Locally Installed Agent CLIs (Own Auth & Tools)"]
        C["claude CLI\n(stream-json + ~/.claude/projects)"]
        P["pi CLI\n(pi --mode rpc + ~/.pi/agent/sessions)"]
        O["opencode CLI / Server\n(run --format json + SSE /event)"]
        A["agy CLI\n(stream-json + brain/transcript.jsonl)"]
    end

    subgraph Adapters["Pluggable Adapters (depend only on @thryd/core)"]
        AC["@thryd/adapter-claude"]
        AP["@thryd/adapter-pi"]
        AO["@thryd/adapter-opencode"]
        AA["@thryd/adapter-agy"]
    end

    subgraph Core["@thryd/core (Zero UI Dependencies)"]
        CORE["AgentEvent -> TurnGrouper -> ThreadTurn[]\nWatchlist · Deep Search · Quickfix · Git Diff/Undo · Export/Redact"]
    end

    subgraph Frontends["Two Ways to Use thryd"]
        TUI["Standalone Modal TUI\n(thryd CLI + @thryd/tui)"]
        PIEXT["Native Pi Extension\n(pi install npm:pi-thryd)"]
        OCEXT["Native OpenCode Plugin\n(opencode-thryd)"]
    end

    C --> AC --> CORE
    P --> AP --> CORE
    O --> AO --> CORE
    A --> AA --> CORE
    CORE --> TUI
    CORE --> PIEXT
    CORE --> OCEXT
```

> **Zero Credentials Handled:** `thryd` never reads API keys, OAuth tokens, or provider credentials. Your installed `claude`, `pi`, or `opencode` CLI handles its own authentication and MCP/tool configuration.

---

## 2. Backend Auto-Detection

Running `thryd` with no flags checks `PATH` for `claude`, `pi`, `opencode`, and `agy`:

- **1 CLI found:** launches it immediately and remembers your choice.
- **2+ CLIs found:** uses your last-used backend (or prompts once on first run).
- **Explicit override:**
  ```bash
  thryd --backend claude
  thryd --backend pi
  thryd --backend opencode
  thryd --backend agy
  ```

---

## 3. Claude Code (`@thryd/adapter-claude`)

### How It Works
- Spawns your local `claude` binary in bidirectional streaming JSON mode (`claude -p --output-format stream-json --input-format stream-json --verbose --permission-prompts host --include-partial-messages --forward-subagent-text`).
- Reads existing `~/.claude/projects/**/*.jsonl` transcripts **read-only** so you can switch freely between native `claude` and `thryd` on the same project.
- Nests subagent (`Task` tool) calls under their parent step via `parentToolUseId` / `parent_tool_use_id`.
- Renders inline `APPROVAL` cards (`[y]` / `[a]` / `[n]` / `[d]`) when Claude sends `control_request` (`can_use_tool`).

### Common Commands
```bash
# Start an interactive Claude Code session in thryd
thryd --backend claude

# Launch with an initial prompt
thryd --backend claude "Audit src/auth/session.ts for race conditions"

# Resume an existing Claude Code session by ID (or prefix)
thryd --backend claude --resume <session-id>

# Inspect any Claude .jsonl transcript offline (zero tokens spent)
thryd --view ~/.claude/projects/<project>/<session>.jsonl
```

---

## 4. Pi Coding Agent (`@thryd/adapter-pi` & `pi-thryd`)

You can use `thryd` with **Pi** in two ways:

### Option A — Standalone Modal TUI (`thryd --backend pi`)
Drives `pi --mode rpc` over strict `\n`-delimited JSONL framing:
- Streams `tool_execution_start`, `tool_execution_end`, `message_update`, `message_end`, and `agent_end` into collapsible conversation threads.
- Translates Pi `extension_ui_request` (`method: "confirm"`) events into `thryd` inline approval cards and writes `extension_ui_response` back on stdin.
- Discovers existing Pi transcripts under `~/.pi/agent/sessions` (or `$PI_CODING_AGENT_DIR/sessions`) for `Ctrl+P` -> `Tab` session switching and `--resume`.

```bash
thryd --backend pi
thryd --backend pi --resume /path/to/pi-session.jsonl
thryd --view fixtures/pi-session.jsonl
```

### Option B — Native Pi Extension (`pi-thryd`)
Stay directly inside Pi's own terminal UI while gaining `thryd`'s `@thryd/core` capabilities:

```bash
pi install npm:pi-thryd
```

Available slash commands inside Pi:

| Command | Action |
| --- | --- |
| `/thryd` | Show conversational thread summary of all turns with `[+]` counts and `★` pins |
| `/thryd-pins` | Show only watchlist-pinned steps (tests, errors, critical file edits) |
| `/thryd-search <regex>` | Deep search across prompts, replies, thinking, and collapsed tool outputs |
| `/thryd-files` | Quickfix list of touched files and failed commands |
| `/thryd-export <file.md\|file.html> [--redact]` | Export the active Pi session to GFM Markdown or standalone HTML |

---

## 5. OpenCode (`@thryd/adapter-opencode` & `opencode-thryd`)

You can use `thryd` with **OpenCode** in two ways:

### Option A — Standalone Modal TUI (`thryd --backend opencode`)
- Drives `opencode run --format json` across turns with automatic `--session` continuation.
- Also parses OpenCode server SSE streams (`message.part.updated`, `permission.updated`, `session.error`) and supports `POST /session/{id}/permissions/{permID}` when attached to a local `opencode serve` URL.
- Discovers local `.jsonl` session transcripts in `~/.local/share/opencode/sessions` (Windows: `%LOCALAPPDATA%\opencode\sessions`, override via `OPENCODE_SESSIONS_DIR`).

```bash
thryd --backend opencode
thryd --backend opencode --resume <session-id>
thryd --view fixtures/opencode-session.jsonl
```

### Option B — Native OpenCode Plugin (`opencode-thryd`)
Embed `thryd`'s core grouping, watchlist pins, quickfix tracking, search, and export directly inside OpenCode:

```bash
npm install opencode-thryd
```

Hooks wired automatically via `createOpenCodeThryd()`:
- `event` (`chat.message`, `message.updated`, `session.idle`, `session.error`)
- `tool.execute.before` / `tool.execute.after` (including non-zero exit code & error detection)
- Programmatic helpers: `formatThreadSummary()`, `formatPinnedSummary()`, `getQuickfixList()`, `search(query)`, and `exportSession("markdown" | "html", redact)`.

---

## 6. Antigravity CLI (`@thryd/adapter-agy`)

### How It Works
- Spawns your local `agy` binary in bidirectional streaming JSON mode:
  `agy -p --input-format stream-json --output-format stream-json [--resume <id>] [--mode auto|plan|accept-edits]`
- Parses both live `stream-json` NDJSON events (`init`, `tool_use`, `tool_result`, `assistant`, `result`) and native `agy` conversation transcripts (`USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`) stored under `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` (read-only).
- Automatically strips internal `<USER_REQUEST>` / `<ADDITIONAL_METADATA>` wrappers from saved transcripts and maps `agy` tools (`read_file`, `edit_file`, `write_file`, `run_command`, `search_web`, `invoke_subagent`) to clean conversation steps and watchlist pins.

### Common Commands
```bash
# Start an interactive Antigravity CLI session in thryd
thryd --backend agy

# Resume a previous agy conversation by ID
thryd --backend agy --resume <conversation-id>

# Inspect the included offline agy fixture (zero tokens spent)
thryd --view fixtures/agy-session.jsonl
```

---

## 7. Feature Matrix Across Backends & Extensions

| Capability | `thryd` (Claude) | `thryd` (Pi) | `thryd` (OpenCode) | `thryd` (`agy`) | `pi-thryd` (Native) | `opencode-thryd` (Native) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Collapsible `[+]` conversation threads | Yes | Yes | Yes | Yes | `/thryd` | `formatThreadSummary()` |
| Watchlist `★` auto-pinning (`config.toml`) | Yes | Yes | Yes | Yes | `/thryd-pins` | `formatPinnedSummary()` |
| Deep regex search across collapsed steps | `/` `?` `*` | `/` `?` `*` | `/` `?` `*` | `/` `?` `*` | `/thryd-search` | `search()` |
| Quickfix touched files & errors | `Ctrl+G` / `:copen` | `Ctrl+G` / `:copen` | `Ctrl+G` / `:copen` | `Ctrl+G` / `:copen` | `/thryd-files` | `getQuickfixList()` |
| Inline permission approval cards | `stream-json` | RPC confirm | Server SSE | Host mode/flags | Host native | Host native |
| Per-turn net git diff (`d`) & undo (`u`) | Yes | Yes | Yes | Yes | — | — |
| Native session discovery & `--resume` | `~/.claude/projects` | `~/.pi/agent/sessions` | Local sessions dir | `~/.gemini/antigravity-cli/brain` | Host native | Host native |
| Markdown / HTML export + `--redact` | `:w` / `--export` | `:w` / `--export` | `:w` / `--export` | `:w` / `--export` | `/thryd-export` | `exportSession()` |

---

## 8. Troubleshooting

| Symptom | Cause & Fix |
| --- | --- |
| `Failed to spawn claude / pi / opencode` | Ensure the CLI binary is installed and reachable on your `PATH` (`which claude` / `where claude`). |
| Box-drawing characters look broken | Run with `thryd --ascii` or switch to a Nerd Font / Unicode-capable terminal (Windows Terminal, iTerm2, Kitty, Alacritty). |
| Colors look washed out or unwanted | Use `:theme high-contrast`, `:theme ansi16`, or set `NO_COLOR=1`. |
| Want to test with zero tokens spent | Run `thryd --view fixtures/sample-session.jsonl` (or `pi-session.jsonl` / `opencode-session.jsonl`). |
