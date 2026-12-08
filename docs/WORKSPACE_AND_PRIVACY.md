# Repository Structure, Privacy & Release Guide

> **Keep public code spotless and private/local/temp files strictly isolated — from day-one private GitHub development all the way to a public Hacker News launch.**

[![Back to README](https://img.shields.io/badge/←_Back_to-README-1e1e2e?style=flat-square)](../README.md)
[![Visual User Guide](https://img.shields.io/badge/Guide-Visual_User_Guide-cba6f7?style=flat-square)](./USER_GUIDE.md)
[![Backends Guide](https://img.shields.io/badge/Backends-Claude_·_Pi_·_OpenCode-89b4fa?style=flat-square)](./BACKENDS.md)

---

## 1. Public Repo vs. Private / Local / Temp Separation

```text
thryd/
│
├── 🟢 PUBLIC (Git-tracked — safe for private repo now & public HN launch later)
│   ├── packages/
│   │   ├── core/               # @thryd/core (zero UI deps)
│   │   ├── adapter-claude/     # Claude Code stream-json + session discovery
│   │   ├── adapter-pi/         # Pi RPC + session discovery
│   │   ├── adapter-opencode/   # OpenCode JSON/SSE + session discovery
│   │   ├── adapter-agy/        # Antigravity CLI (agy) stream-json + session discovery
│   │   ├── tui/                # Differential ScreenBuffer + Vim/Mutt TUI
│   │   ├── cli/                # `thryd` npm entrypoint + bundle
│   │   ├── pi-thryd/           # Native Pi extension (`pi install npm:pi-thryd`)
│   │   └── opencode-thryd/     # Native OpenCode plugin (`opencode-thryd`)
│   ├── docs/                   # Visual User Guide, Backends Guide, Privacy Guide
│   ├── fixtures/               # Sanitized offline JSONL fixtures & sample config.toml
│   ├── testdata/golden/        # Deterministic plain-text UI snapshots
│   ├── scripts/                # bundle-cli.mjs, check-deps.mjs, check-hygiene.mjs, setup-git.mjs
│   ├── .githooks/              # pre-commit hygiene & identity guard
│   ├── .github/                # CI, Release binaries, Issue & PR templates
│   ├── ARCHITECTURE.md         # Tech stack decisions & protocol contracts
│   ├── CHANGELOG.md            # Release history
│   ├── CONTRIBUTING.md         # Contributor workflow
│   ├── SECURITY.md             # Zero-credential & zero-telemetry policy
│   └── README.md               # HN-ready landing page
│
└── 🔒 PRIVATE / LOCAL / TEMP (Strictly gitignored — NEVER committed or pushed)
    ├── .local/
    │   ├── spec/               # Internal specs & agent prompts
    │   ├── notes/              # Personal TODOs & Show HN draft notes
    │   ├── tmp/                # Scratch exports, local transcripts, experiments
    │   └── privacy-blocklist.txt # Your personal local blocklist terms (scanned by hygiene guard)
    ├── private/                # Any additional private files
    ├── scratch/ · tmp/         # Temporary scratch directories
    ├── .env · .env.*           # Local environment variables
    └── *.local.* · *.log       # Local overrides and diagnostic logs
```

---

## 2. Automated Privacy & Identity Guard

Every commit passes through `.githooks/pre-commit` -> `scripts/check-hygiene.mjs --strict-git`, and every `pnpm run lint` / CI run executes `scripts/check-hygiene.mjs`.

```mermaid
flowchart LR
    A[git commit] --> B[".githooks/pre-commit"]
    B --> C["check-hygiene.mjs --strict-git"]
    C --> D{"Local git identity\nconfigured cleanly?"}
    D -->|Missing or blocked| X[Block Commit]
    D -->|Clean| E{"Any local paths,\nsecrets, or blocklist\nterms in public files?"}
    E -->|Found| X
    E -->|Clean| F{"Any .local/ or\nprivate/ files staged?"}
    F -->|Yes| X
    F -->|No| G["Commit Allowed ✓"]
```

### One-Time Local Git Setup (Run Before Your First Commit!)

If your machine's global `~/.gitconfig` uses a work name or work email, **never rely on global git config**. Run the built-in setup script to lock local repository config to your personal GitHub identity and enable the pre-commit hook:

```bash
pnpm run setup:git
```

Or pass custom flags:

```bash
node scripts/setup-git.mjs \
  --name mrsachindixit \
  --email mrsachindixit@users.noreply.github.com \
  --remote https://github.com/mrsachindixit/thryd.git
```

### Optional Local Privacy Blocklist

Add any machine username, local drive path, or workplace strings (one per line) to `.local/privacy-blocklist.txt` (gitignored). Both `pnpm run check:hygiene` and the pre-commit hook will automatically scan every public file and your commit identity against it.

---

## 3. Private Repo -> Public HN Launch Checklist

### Phase A: Initial Private Push (`mrsachindixit/thryd`)
- [ ] Run `pnpm run setup:git` and verify `git config --local --list` shows your personal `mrsachindixit` identity.
- [ ] Run `pnpm run lint && pnpm run typecheck && pnpm run build && pnpm run test`.
- [ ] Create private repository `mrsachindixit/thryd` on GitHub (`gh repo create mrsachindixit/thryd --private`).
- [ ] Commit and push `main`:
  ```bash
  git add .
  git commit -m "feat: initial thryd monorepo (claude, pi, opencode)"
  git push -u origin main
  ```
- [ ] Verify GitHub Actions CI passes on Ubuntu, macOS, and Windows.

### Phase B: Pre-Public & Show HN Polish
- [ ] Record `demo.gif` using Charmbracelet VHS (`vhs demo.tape`) and commit or host it for the README hero banner.
- [ ] Smoke-test live sessions on all three backends (`thryd --backend claude`, `thryd --backend pi`, `thryd --backend opencode`) and native extensions (`pi-thryd`, `opencode-thryd`).
- [ ] Audit `git log --format="%an <%ae> %s"` to confirm 100% of commits use your personal GitHub identity.
- [ ] Publish npm packages (`thryd`, `@thryd/core`, `pi-thryd`, `opencode-thryd`) and tag `v0.1.0` to trigger GitHub Release binary builds (Linux/macOS/Windows + SHA256 checksums).
- [ ] Flip `mrsachindixit/thryd` from Private to Public and share your Show HN post!
