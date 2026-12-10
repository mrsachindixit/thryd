# Security & Privacy Policy

## Core Security Guarantees

`thryd` is designed from the ground up as a **local-only terminal front-end**:

1. **Zero Credential Access:** `thryd` never reads, stores, proxies, transmits, or extracts API keys, OAuth tokens, or session credentials. It spawns your locally installed `claude`, `pi`, `opencode`, or `agy` binary, which handles its own authentication.
2. **Zero Telemetry & Zero Background Network Calls:** `thryd` makes no automatic or background outbound HTTP requests. The only optional network calls are strictly user-triggered: connecting `@thryd/adapter-opencode` to a local `opencode serve` URL you explicitly specify, or running `thryd --check-update` / clicking `Tools▾ -> Check for updates` (which makes a single anonymous `GET` to `registry.npmjs.org/thryd-cli/latest` with zero identifying headers).
3. **Read-Only on Agent Transcripts:** `thryd` never modifies `~/.claude/projects/*.jsonl` or other backend session files. Its own local UI state (`state.json` — storing recent prompt history [up to 200 entries], bookmarks/marks, Design Journey annotations, and last-used backend) is stored strictly in its own XDG/config state directory using atomic writes (`0o600` permissions on POSIX).
4. **Safe Git Checkpoints:** Per-turn snapshots are stored under private `refs/thryd/*` refs using an isolated temporary `GIT_INDEX_FILE`. Your `.git/index`, `HEAD`, branches, and `git stash` are never modified. *(Note: avoid running `git push --mirror` on repos with local `refs/thryd/*` snapshots; run `:gc` anytime to prune them.)*
5. **Export Redaction (`--redact`):** Markdown, HTML, and Design Journey exports support `--redact` to mask external absolute paths outside the current project root and scrub common secrets (`API_KEY`, `sk-*`, `ghp_*`, `github_pat_*`, `AKIA*`, `Bearer`, PEM private keys) plus custom `[redact]` regex patterns in `config.toml`.

## Reporting a Vulnerability

If you discover a security vulnerability (for example, command injection in the pipe/editor/git helpers, ANSI escape injection, or redaction bypass), please report it privately via GitHub Security Advisories on [`mrsachindixit/thryd`](https://github.com/mrsachindixit/thryd/security/advisories/new) instead of opening a public issue.
