import { execFileSync } from "node:child_process";
import { type FSWatcher, existsSync, readFileSync, statSync, watch } from "node:fs";
import { AgyBridge, listAgySessions, parseAgyJsonl } from "@thryd/adapter-agy";
import { ClaudeBridge, listClaudeSessions, parseClaudeJsonl } from "@thryd/adapter-claude";
import { OpenCodeBridge, listOpenCodeSessions, parseOpenCodeJsonl } from "@thryd/adapter-opencode";
import { PiBridge, listPiSessions, parsePiJsonl } from "@thryd/adapter-pi";
import {
  type BackendName,
  type ThreadSession,
  applyHighlights,
  buildDesignJourney,
  buildPrDescription,
  checkForUpdates,
  exportHtml,
  exportJourneyMarkdown,
  exportMarkdown,
  groupEvents,
  loadConfig,
  loadState,
  saveState,
} from "@thryd/core";
import { type LiveBackendHandle, ThrydApp } from "@thryd/tui";
import { getDemoTranscript } from "./demo-fixtures.js";

declare const __THRYD_VERSION__: string | undefined;
const THRYD_VERSION = typeof __THRYD_VERSION__ === "string" ? __THRYD_VERSION__ : "0.1.0";

export interface ParsedCliArgs {
  help: boolean;
  version: boolean;
  checkUpdate: boolean;
  demo?: BackendName | true;
  backend?: BackendName;
  invalidBackend?: string;
  resume?: string;
  model?: string;
  permissionMode?: string;
  view?: string;
  watch?: string | true;
  exportPath?: string;
  exportJourneyPath?: string;
  exportPrPath?: string;
  redact: boolean;
  keepOpen: boolean;
  ascii: boolean;
  noColor: boolean;
  configPath?: string;
  prompt?: string;
  extraArgs: string[];
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const result: ParsedCliArgs = {
    help: false,
    version: false,
    checkUpdate: false,
    redact: false,
    keepOpen: false,
    ascii: false,
    noColor: false,
    extraArgs: [],
  };
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      result.extraArgs.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-h" || arg === "--help") result.help = true;
    else if (arg === "-v" || arg === "--version") result.version = true;
    else if (arg === "--check-update") result.checkUpdate = true;
    else if (arg === "--demo") {
      const next = argv[i + 1];
      if (next === "claude" || next === "pi" || next === "opencode" || next === "agy") {
        result.demo = next;
        i++;
      } else {
        result.demo = true;
      }
    } else if (arg === "--keep-open") result.keepOpen = true;
    else if (arg === "--ascii") result.ascii = true;
    else if (arg === "--no-color") result.noColor = true;
    else if (arg === "--redact") result.redact = true;
    else if (arg === "--backend" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val === "claude" || val === "pi" || val === "opencode" || val === "agy") {
        result.backend = val;
      } else {
        result.invalidBackend = val;
      }
    } else if ((arg === "--resume" || arg === "-r") && argv[i + 1]) {
      result.resume = argv[++i]!;
    } else if (arg === "--model" && argv[i + 1]) {
      result.model = argv[++i]!;
    } else if ((arg === "--permission-mode" || arg === "--mode") && argv[i + 1]) {
      result.permissionMode = argv[++i]!;
    } else if (arg === "--dangerously-skip-permissions") {
      result.permissionMode = "bypassPermissions";
    } else if (arg === "--view" && argv[i + 1]) {
      result.view = argv[++i]!;
    } else if (arg === "--watch" || arg === "-w") {
      const next = argv[i + 1];
      if (
        next &&
        !next.startsWith("-") &&
        (next.includes("/") || next.includes("\\") || next.endsWith(".jsonl") || existsSync(next))
      ) {
        result.watch = next;
        i++;
      } else {
        result.watch = true;
      }
    } else if (arg === "--export" && argv[i + 1]) {
      result.exportPath = argv[++i]!;
    } else if (arg === "--export-journey" && argv[i + 1]) {
      result.exportJourneyPath = argv[++i]!;
    } else if (arg === "--export-pr" && argv[i + 1]) {
      result.exportPrPath = argv[++i]!;
    } else if (arg === "--config" && argv[i + 1]) {
      result.configPath = argv[++i]!;
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    } else {
      // Forward unknown native CLI flags cleanly to the underlying backend
      result.extraArgs.push(arg);
    }
  }

  if (positional.length > 0) {
    result.prompt = positional.join(" ");
  }
  return result;
}

function isCommandOnPath(cmd: string): boolean {
  try {
    const finder = process.platform === "win32" ? "where" : "which";
    execFileSync(finder, [cmd], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function detectAvailableBackends(): BackendName[] {
  const found: BackendName[] = [];
  if (isCommandOnPath("claude")) found.push("claude");
  if (isCommandOnPath("pi")) found.push("pi");
  if (isCommandOnPath("opencode")) found.push("opencode");
  if (isCommandOnPath("agy")) found.push("agy");
  return found;
}

const BACKEND_LABELS: Record<BackendName, string> = {
  claude: "Claude Code",
  pi: "Pi Coding Agent",
  opencode: "OpenCode",
  agy: "Antigravity CLI",
};

const BACKEND_COLORS: Record<BackendName, string> = {
  claude: "\x1b[1;38;2;137;180;250m", // Catppuccin Blue
  pi: "\x1b[1;38;2;166;227;161m", // Catppuccin Green
  opencode: "\x1b[1;38;2;203;166;247m", // Catppuccin Mauve
  agy: "\x1b[1;38;2;116;199;236m", // Catppuccin Sapphire
};

/**
 * Interactive 1-key colorful backend chooser using raw stdin (avoids readline.close()
 * interfering with TerminalHost raw mode on Windows ConPTY).
 */
async function promptBackendChoice(
  available: readonly BackendName[],
  defaultBackend: BackendName,
  noColor = false,
): Promise<BackendName | null> {
  const useColor = !noColor && !process.env.NO_COLOR && Boolean(process.stdout.isTTY);
  const c = (code: string, text: string) => (useColor ? `${code}${text}\x1b[0m` : text);
  const border = "\x1b[38;2;88;91;112m";
  const accent = "\x1b[1;38;2;137;180;250m";
  const muted = "\x1b[38;2;166;173;200m";
  const gold = "\x1b[1;38;2;249;226;175m";
  const bright = "\x1b[1;38;2;205;214;244m";

  let selectedIdx = Math.max(0, available.indexOf(defaultBackend));
  const rowCount = available.length;

  process.stdout.write("\n");
  process.stdout.write(
    `  ${c(border, "╭────────────────────────────────────────────────────────────╮")}\n`,
  );
  process.stdout.write(
    `  ${c(border, "│")}  ${c(accent, "thryd")}  ${c(border, "·")}  ${c(bright, "Collapsible Conversation UI for AI Coding CLIs")}  ${c(border, "│")}\n`,
  );
  process.stdout.write(
    `  ${c(border, "╰────────────────────────────────────────────────────────────╯")}\n\n`,
  );
  process.stdout.write(
    `  ${c(muted, `Detected ${available.length} coding CLIs on your PATH — pick one to launch:`)}\n\n`,
  );

  const renderRows = (redraw: boolean) => {
    if (redraw) {
      process.stdout.write(`\x1b[${rowCount + 3}A`);
    }
    available.forEach((name, idx) => {
      const isSel = idx === selectedIdx;
      const isDef = name === defaultBackend;
      const pointer = isSel ? c(gold, "▸") : " ";
      const numPill = c(isSel ? gold : muted, `[${idx + 1}]`);
      const nameStyled = c(BACKEND_COLORS[name], name.padEnd(10));
      const desc = c(isSel ? bright : muted, BACKEND_LABELS[name].padEnd(18));
      const tag = isSel
        ? c(gold, isDef ? "★ selected (default) [Enter]" : "▸ selected [Enter]")
        : isDef
          ? c(muted, "(last used)")
          : "";
      process.stdout.write(`\x1b[2K   ${pointer} ${numPill} ${nameStyled} ${desc} ${tag}\n`);
    });
    const chosenName = available[selectedIdx] ?? defaultBackend;
    process.stdout.write(
      `\x1b[2K\n\x1b[2K  ${c(bright, "↑/↓")} ${c(muted, "or")} ${c(bright, `1-${available.length}`)} ${c(muted, "to pick  ·")}  ${c(gold, "Enter")} ${c(muted, `to launch ${chosenName}  ·`)}  ${c(muted, "Esc / q to cancel")}\n`,
    );
    process.stdout.write(
      `\x1b[2K  ${c(muted, "Tip: skip this picker anytime with `thryd --backend <name>`")}\n`,
    );
  };

  renderRows(false);

  return new Promise<BackendName | null>((resolve) => {
    const wasRaw = Boolean((process.stdin as NodeJS.ReadStream & { isRaw?: boolean }).isRaw);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();

    const finish = (choice: BackendName | null) => {
      process.stdin.off("data", onData);
      if (process.stdin.isTTY && !wasRaw) {
        try {
          process.stdin.setRawMode(false);
        } catch {
          // ignore
        }
      }
      resolve(choice);
    };

    const onData = (buf: Buffer) => {
      const ch = buf.toString("utf8");
      if (ch === "\x1b[A" || ch === "k" || ch === "K") {
        selectedIdx = (selectedIdx - 1 + rowCount) % rowCount;
        renderRows(true);
        return;
      }
      if (ch === "\x1b[B" || ch === "j" || ch === "J") {
        selectedIdx = (selectedIdx + 1) % rowCount;
        renderRows(true);
        return;
      }
      if (ch === "\r" || ch === "\n") {
        finish(available[selectedIdx] ?? defaultBackend);
        return;
      }
      if (ch === "\x03" || ch === "\x1b" || ch === "q" || ch === "Q") {
        finish(null);
        return;
      }
      const num = Number.parseInt(ch, 10);
      if (num >= 1 && num <= available.length) {
        finish(available[num - 1]!);
      }
    };

    process.stdin.on("data", onData);
  });
}

export async function resolveBackend(
  explicit?: BackendName,
  noColor = false,
): Promise<BackendName | null> {
  if (explicit) {
    const st = loadState();
    st.lastBackend = explicit;
    saveState(st);
    return explicit;
  }
  const available = detectAvailableBackends();
  if (available.length === 0) {
    process.stderr.write(
      [
        "thryd: no supported coding CLI found on your PATH.",
        "Supported CLIs: claude (Claude Code), pi (Pi Coding Agent), opencode (OpenCode), agy (Antigravity CLI).",
        "",
        "Install one of them first, or preview thryd offline with zero tokens:",
        "  thryd --demo                  (built-in multi-turn interactive demo)",
        "  thryd --view <session.jsonl>  (open any saved transcript read-only)",
        "",
      ].join("\n"),
    );
    return null;
  }
  const st = loadState();
  if (available.length === 1) {
    st.lastBackend = available[0];
    saveState(st);
    return available[0]!;
  }

  const defaultBackend =
    st.lastBackend && available.includes(st.lastBackend) ? st.lastBackend : available[0]!;

  if (process.stdin.isTTY && process.stdout.isTTY) {
    const chosen = await promptBackendChoice(available, defaultBackend, noColor);
    if (!chosen) return null;
    st.lastBackend = chosen;
    saveState(st);
    return chosen;
  }
  return defaultBackend;
}

function readTranscriptFile(pathOrDash: string): string {
  if (pathOrDash === "-") {
    return readFileSync(0, "utf8");
  }
  return readFileSync(pathOrDash, "utf8");
}

function parseTranscriptAuto(raw: string, backendHint?: BackendName): ThreadSession {
  if (backendHint === "pi") return groupEvents(parsePiJsonl(raw), { backend: "pi" });
  if (backendHint === "opencode") {
    return groupEvents(parseOpenCodeJsonl(raw), { backend: "opencode" });
  }
  if (backendHint === "agy") {
    return groupEvents(parseAgyJsonl(raw), { backend: "agy" });
  }
  // Auto-detect based on first JSON line
  const firstLine = raw.split(/\r?\n/).find((l) => l.trim().length > 0);
  if (firstLine) {
    try {
      const obj = JSON.parse(firstLine) as { type?: string; step_index?: number };
      if (
        obj.type === "USER_INPUT" ||
        obj.type === "PLANNER_RESPONSE" ||
        obj.type === "init" ||
        typeof obj.step_index === "number"
      ) {
        return groupEvents(parseAgyJsonl(raw), { backend: "agy" });
      }
      if (obj.type === "session" || obj.type === "session_start" || obj.type === "agent_start") {
        return groupEvents(parsePiJsonl(raw), { backend: "pi" });
      }
      if (obj.type === "session.created" || obj.type === "tool_use" || obj.type === "step_finish") {
        return groupEvents(parseOpenCodeJsonl(raw), { backend: "opencode" });
      }
    } catch {
      // fall through to claude parser
    }
  }
  return groupEvents(parseClaudeJsonl(raw), { backend: "claude" });
}

function printHelp(): void {
  process.stdout.write(`thryd — Collapsible Conversational Terminal UI for AI Coding Agents

Usage:
  thryd [options] ["initial prompt"]

Options:
  --demo [claude|pi|opencode|agy]     Launch built-in interactive demo (zero tokens, no CLI needed)
  --backend <claude|pi|opencode|agy>  Select backend CLI (auto-detected if omitted)
  --permission-mode <mode>         Permission mode (default|acceptEdits|plan|auto|bypassPermissions)
  --model <model>                  Model override passed to the underlying CLI
  --resume, -r <session-id>        Resume an existing session by ID
  --view <session.jsonl|->         Open a transcript read-only ('-' reads stdin)
  --watch, -w [session.jsonl]      Live sidecar mode: tail active native CLI transcript in real time
  --export <file.md|file.html>     Export --view transcript without launching TUI
  --export-journey <file.md>       Export distilled Design Journey (PR/ADR Markdown)
  --export-pr <file.md>            Export ready-to-paste Pull Request description Markdown
  --redact                         Redact secrets & outside paths during export
  --keep-open                      Keep sub-threads expanded after turns complete
  --ascii                          Use ASCII box-drawing characters
  --no-color                       Disable ANSI colors
  --config <path>                  Path to config.toml
  --check-update                   Check npm registry for a newer thryd-cli release (explicit only)
  -- <native-cli-flags...>         Pass any additional flags straight to the backend CLI
  -v, --version                    Show version
  -h, --help                       Show this help
`);
}

function createLiveBridge(
  backend: BackendName,
  cwd: string,
  opts: { resumeID?: string; model?: string; permissionMode?: string; extraArgs?: string[] },
): { handle: LiveBackendHandle; onEvent: (cb: (ev: any) => void) => void; start: () => void } {
  if (backend === "pi") {
    const bridge = new PiBridge({
      cwd,
      sessionFile: opts.resumeID,
      extraArgs: opts.extraArgs,
    });
    return {
      handle: bridge,
      onEvent: (cb) => bridge.on("event", cb),
      start: () => bridge.start(),
    };
  }
  if (backend === "opencode") {
    const bridge = new OpenCodeBridge({
      cwd,
      sessionID: opts.resumeID,
      model: opts.model,
      extraArgs: opts.extraArgs,
    });
    return {
      handle: bridge,
      onEvent: (cb) => bridge.on("event", cb),
      start: () => bridge.start(),
    };
  }
  if (backend === "agy") {
    const agyMode =
      opts.permissionMode === "acceptEdits" || opts.permissionMode === "accept-edits"
        ? "accept-edits"
        : opts.permissionMode === "auto" || opts.permissionMode === "plan"
          ? opts.permissionMode
          : undefined;
    const bridge = new AgyBridge({
      cwd,
      resumeSessionID: opts.resumeID,
      model: opts.model,
      mode: agyMode,
      extraArgs: opts.extraArgs,
    });
    return {
      handle: bridge,
      onEvent: (cb) => bridge.on("event", cb),
      start: () => bridge.start(),
    };
  }
  const bridge = new ClaudeBridge({
    cwd,
    resumeSessionID: opts.resumeID,
    model: opts.model,
    permissionMode: opts.permissionMode,
    extraArgs: opts.extraArgs,
  });
  return {
    handle: bridge,
    onEvent: (cb) => bridge.on("event", cb),
    start: () => bridge.start(),
  };
}

export function discoverAllSessions(cwd: string) {
  return [
    ...listClaudeSessions(cwd),
    ...listPiSessions(cwd),
    ...listOpenCodeSessions(cwd),
    ...listAgySessions(cwd),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const args = parseCliArgs(argv);
  if (args.invalidBackend) {
    process.stderr.write(
      `thryd: unknown backend "${args.invalidBackend}". Expected one of: claude, pi, opencode, agy.\n`,
    );
    return 1;
  }
  if (args.help) {
    printHelp();
    return 0;
  }
  if (args.version) {
    process.stdout.write(`thryd ${THRYD_VERSION}\n`);
    return 0;
  }
  if (args.checkUpdate) {
    const res = await checkForUpdates(THRYD_VERSION);
    const out = res.status === "error" ? process.stderr : process.stdout;
    out.write(`${res.message}\n`);
    return res.status === "error" ? 1 : 0;
  }

  const config = loadConfig(args.configPath);
  const cwd = process.cwd();
  const availableSessions = discoverAllSessions(cwd);

  // Live sidecar watch mode: tail an active native CLI transcript read-only without wrapping the CLI
  if (args.watch) {
    let targetPath: string | undefined = typeof args.watch === "string" ? args.watch : undefined;
    let targetBackend: BackendName | undefined = args.backend;
    if (!targetPath) {
      const filtered = args.backend
        ? availableSessions.filter((s) => s.backend === args.backend)
        : availableSessions;
      const latest = filtered[0];
      if (!latest) {
        process.stderr.write(
          "thryd --watch: no local session transcripts found to tail. Start a native claude/pi/opencode/agy session first, or pass --watch <path/to/session.jsonl>.\n",
        );
        return 1;
      }
      targetPath = latest.filePath;
      targetBackend =
        latest.backend === "claude" ||
        latest.backend === "pi" ||
        latest.backend === "opencode" ||
        latest.backend === "agy"
          ? latest.backend
          : args.backend;
    }
    if (!existsSync(targetPath)) {
      process.stderr.write(`thryd --watch: transcript file not found: ${targetPath}\n`);
      return 1;
    }

    // Stat BEFORE reading so lines appended mid-read are caught on the next refresh
    let initStat: ReturnType<typeof statSync>;
    let initialRaw = "";
    try {
      initStat = statSync(targetPath);
      if (!initStat.isFile()) {
        process.stderr.write(
          `thryd --watch: expected a transcript file, got directory: ${targetPath}\n`,
        );
        return 1;
      }
      initialRaw = readFileSync(targetPath, "utf8");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`thryd --watch: could not read "${targetPath}": ${msg}\n`);
      return 1;
    }
    let lastSize = initStat.size;
    let lastMtime = initStat.mtimeMs;
    const initialSession = parseTranscriptAuto(initialRaw, targetBackend);
    let fsWatcher: FSWatcher | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const app = new ThrydApp({
      initialSession,
      config,
      configPath: args.configPath,
      keepOpen: args.keepOpen || !config.ui.auto_collapse,
      ascii: args.ascii,
      noColor: args.noColor,
      readOnly: true,
      currentVersion: THRYD_VERSION,
      availableSessions,
      onQuit: () => {
        if (pollTimer) clearInterval(pollTimer);
        if (debounceTimer) clearTimeout(debounceTimer);
        fsWatcher?.close();
      },
    });

    const refreshWatch = (): void => {
      try {
        if (!targetPath || !existsSync(targetPath)) return;
        const st = statSync(targetPath);
        if (st.size === lastSize && st.mtimeMs === lastMtime) return;
        const updatedRaw = readFileSync(targetPath, "utf8");
        const updatedSession = parseTranscriptAuto(updatedRaw, targetBackend);
        // Commit size/mtime only AFTER successful read + parse so transient errors retry on next poll
        lastSize = st.size;
        lastMtime = st.mtimeMs;
        app.updateWatchedSession(updatedSession);
      } catch {
        // Ignore partial write mid-flush or transient Windows EPERM; next tick catches it cleanly
      }
    };

    const scheduleRefresh = (): void => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(refreshWatch, 150);
    };

    try {
      fsWatcher = watch(targetPath, { persistent: false }, () => scheduleRefresh());
      fsWatcher.on("error", () => {
        // Prevent uncaught EPERM/ENOENT on Windows file rename/rotation; polling fallback keeps going
        try {
          fsWatcher?.close();
        } catch {
          // ignore
        }
        fsWatcher = null;
      });
    } catch {
      // Fall back to polling only if fs.watch is unavailable on the filesystem
    }
    pollTimer = setInterval(refreshWatch, 500);
    app.start();
    return 0;
  }

  // Batch export flags require --demo or --view (never silently launch live TUI)
  if (
    (args.exportPath || args.exportJourneyPath || args.exportPrPath) &&
    !args.demo &&
    !args.view
  ) {
    process.stderr.write(
      "thryd: --export / --export-journey / --export-pr require --view <session.jsonl> or --demo.\n",
    );
    return 1;
  }

  // Built-in zero-token demo, offline viewer, or batch exporter
  if (args.demo || args.view) {
    const demoBackend: BackendName =
      typeof args.demo === "string" ? args.demo : (args.backend ?? "claude");
    const raw = args.view ? readTranscriptFile(args.view) : getDemoTranscript(demoBackend);
    const session = parseTranscriptAuto(raw, args.view ? args.backend : demoBackend);

    if (args.exportPath || args.exportJourneyPath || args.exportPrPath) {
      applyHighlights(session, config.highlights);
      const { writeFileSync } = await import("node:fs");
      if (args.exportPath) {
        const output = args.exportPath.endsWith(".html")
          ? exportHtml(session, {
              redact: args.redact,
              projectRoot: cwd,
              redactPatterns: config.redact.patterns,
            })
          : exportMarkdown(session, {
              redact: args.redact,
              projectRoot: cwd,
              redactPatterns: config.redact.patterns,
            });
        writeFileSync(args.exportPath, output, "utf8");
      }
      if (args.exportJourneyPath) {
        const journey = buildDesignJourney(session, {}, config.journey.pivot_keywords);
        const journeyMd = exportJourneyMarkdown(session, journey, {
          redact: args.redact,
          projectRoot: cwd,
          redactPatterns: config.redact.patterns,
        });
        writeFileSync(args.exportJourneyPath, journeyMd, "utf8");
      }
      if (args.exportPrPath) {
        const journey = buildDesignJourney(session, {}, config.journey.pivot_keywords);
        const prMd = buildPrDescription(session, journey, {
          redact: true,
          projectRoot: cwd,
          redactPatterns: config.redact.patterns,
        });
        writeFileSync(args.exportPrPath, prMd, "utf8");
      }
      return 0;
    }

    const app = new ThrydApp({
      initialSession: session,
      config,
      keepOpen: args.keepOpen || !config.ui.auto_collapse,
      ascii: args.ascii,
      noColor: args.noColor,
      readOnly: true,
      currentVersion: THRYD_VERSION,
      availableSessions,
      onSwitchSession: async (item) => {
        if (!item.filePath || !existsSync(item.filePath)) return null;
        const targetBackend: BackendName | undefined =
          item.backend === "pi" ||
          item.backend === "opencode" ||
          item.backend === "claude" ||
          item.backend === "agy"
            ? item.backend
            : undefined;
        return parseTranscriptAuto(readFileSync(item.filePath, "utf8"), targetBackend);
      },
    });
    app.start();
    return 0;
  }

  // Live session
  const detectedBackends = detectAvailableBackends();
  let activeBackendName = await resolveBackend(args.backend, args.noColor);
  if (!activeBackendName) {
    return detectedBackends.length === 0 ? 1 : 0;
  }
  let initialSession: ThreadSession | undefined;
  let resolvedResumeID = args.resume;
  if (args.resume) {
    const match = availableSessions.find(
      (s) => s.sessionID === args.resume || s.sessionID.startsWith(args.resume!),
    );
    if (match) {
      if (
        !args.backend &&
        (match.backend === "claude" ||
          match.backend === "pi" ||
          match.backend === "opencode" ||
          match.backend === "agy")
      ) {
        activeBackendName = match.backend;
      }
      initialSession = parseTranscriptAuto(readFileSync(match.filePath, "utf8"), match.backend);
      resolvedResumeID = activeBackendName === "pi" ? match.filePath : match.sessionID;
    }
  }

  let activeBridge = createLiveBridge(activeBackendName, cwd, {
    resumeID: resolvedResumeID,
    model: args.model,
    permissionMode: args.permissionMode,
    extraArgs: args.extraArgs,
  });

  const makeEmptySession = (backend: BackendName, sessionID?: string): ThreadSession => ({
    sessionID: sessionID ?? `thryd-${Date.now()}`,
    backend,
    model: args.model ?? backend,
    cwd,
    turns: [],
    totalUsage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
    totalCostUSD: 0,
  });

  const app = new ThrydApp({
    initialSession: initialSession ?? makeEmptySession(activeBackendName, args.resume),
    config,
    configPath: args.configPath,
    permissionMode: args.permissionMode ?? "default",
    keepOpen: args.keepOpen || !config.ui.auto_collapse,
    ascii: args.ascii,
    noColor: args.noColor,
    readOnly: false,
    currentVersion: THRYD_VERSION,
    backend: activeBridge.handle,
    availableBackends: detectedBackends,
    availableSessions,
    onNewSession: async () => {
      activeBridge.handle.close();
      activeBridge = createLiveBridge(activeBackendName!, cwd, {
        model: args.model,
        permissionMode: args.permissionMode,
        extraArgs: args.extraArgs,
      });
      activeBridge.onEvent((ev) => app.pushEvent(ev));
      activeBridge.start();
      app.setBackend(activeBridge.handle);
      app.setAvailableSessions(discoverAllSessions(cwd));
      return makeEmptySession(activeBackendName!);
    },
    onSwitchSession: async (item) => {
      if (!item.filePath) return null;
      const targetBackend: BackendName =
        item.backend === "pi" ||
        item.backend === "opencode" ||
        item.backend === "claude" ||
        item.backend === "agy"
          ? item.backend
          : activeBackendName!;
      const loaded = parseTranscriptAuto(readFileSync(item.filePath, "utf8"), targetBackend);
      // Respawn live bridge pointing directly at the resumed session ID / file so follow-up prompts continue it!
      activeBridge.handle.close();
      activeBackendName = targetBackend;
      const resumeArg = targetBackend === "pi" ? item.filePath : item.sessionID;
      activeBridge = createLiveBridge(targetBackend, cwd, {
        resumeID: resumeArg,
        model: args.model,
        permissionMode: args.permissionMode,
        extraArgs: args.extraArgs,
      });
      activeBridge.onEvent((ev) => app.pushEvent(ev));
      activeBridge.start();
      app.setBackend(activeBridge.handle);
      return loaded;
    },
    onSwitchBackend: async (nextBackend) => {
      activeBridge.handle.close();
      activeBackendName = nextBackend;
      const st = loadState();
      st.lastBackend = nextBackend;
      saveState(st);
      activeBridge = createLiveBridge(nextBackend, cwd, {
        model: args.model,
        permissionMode: args.permissionMode,
        extraArgs: args.extraArgs,
      });
      activeBridge.onEvent((ev) => app.pushEvent(ev));
      activeBridge.start();
      return {
        session: makeEmptySession(nextBackend),
        backend: activeBridge.handle,
        sessions: discoverAllSessions(cwd),
      };
    },
  });

  activeBridge.onEvent((ev) => app.pushEvent(ev));
  activeBridge.start();
  app.start();

  if (args.prompt) {
    activeBridge.handle.sendPrompt(args.prompt);
  }

  return 0;
}

const isDirectEntry =
  process.argv[1] &&
  (process.argv[1].endsWith("cli.js") ||
    process.argv[1].endsWith("cli.ts") ||
    process.argv[1].endsWith("thryd.bundle.cjs") ||
    process.argv[1].includes("thryd"));

if (isDirectEntry && !process.env.VITEST) {
  void runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exit(code);
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`thryd: ${msg}\n`);
      process.exit(1);
    });
}
