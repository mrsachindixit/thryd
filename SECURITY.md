# Security & Privacy Policy

## Core Security Guarantees

`thryd` is designed from the ground up as a **local-only terminal front-end**:

1. **Zero Credential Access:** `thryd` never reads, stores, proxies, transmits, or extracts API keys, OAuth tokens, or session credentials. It spawns your locally installed `claude`, `pi`, `opencode`, or `agy` binary, which handles its own authentication.
2. **Zero Telemetry & Zero Network Calls:** `thryd` makes no outbound HTTP requests of its own (except when you explicitly connect `@thryd/adapter-opencode` to a local `opencode serve` URL you specify).
3. **Read-Only on Agent Transcripts:** `thryd` never modifies `~/.claude/projects/*.jsonl` or other backend session files. Its own lightweight UI state (marks, last-used backend) is stored strictly in its own XDG/config state directory.
4. **Safe Git Checkpoints:** Per-turn snapshots are stored under private `refs/thryd/*` refs using an isolated temporary `GIT_INDEX_FILE`. Your `.git/index`, `HEAD`, branches, and `git stash` are never modified.
5. **Export Redaction (`--redact`):** Markdown and HTML exports support `--redact` to mask file paths outside the current project root and scrub secrets matching configurable regex patterns (`[redact]` in `config.toml`).

## Reporting a Vulnerability

If you discover a security vulnerability (for example, command injection in the pipe/editor/git helpers, ANSI escape injection, or redaction bypass), please report it privately via GitHub Security Advisories on [`mrsachindixit/thryd`](https://github.com/mrsachindixit/thryd/security/advisories/new) instead of opening a public issue.
