import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { AgyBridge, listAgySessions, parseAgyJsonl } from "@thryd/adapter-agy";
import { ClaudeBridge, listClaudeSessions, parseClaudeJsonl } from "@thryd/adapter-claude";
import { OpenCodeBridge, listOpenCodeSessions, parseOpenCodeJsonl } from "@thryd/adapter-opencode";
import { PiBridge, listPiSessions, parsePiJsonl } from "@thryd/adapter-pi";
import {
  type BackendName,
  type ThreadSession,
  applyHighlights,
  exportHtml,
  exportMarkdown,
  groupEvents,
  loadConfig,
  loadState,
  saveState,
} from "@thryd/core";
import { type LiveBackendHandle, ThrydApp } from "@thryd/tui";

export interface ParsedCliArgs {
  help: boolean;
  version: boolean;
  backend?: BackendName;
  resume?: string;
  view?: string;
  exportPath?: string;
  redact: boolean;
  keepOpen: boolean;
  ascii: boolean;
  noColor: boolean;
  configPath?: string;
  prompt?: string;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const result: ParsedCliArgs = {
    help: false,
    version: false,
    redact: false,
    keepOpen: false,
    ascii: false,
    noColor: false,
  };
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") result.help = true;
    else if (arg === "-v" || arg === "--version") result.version = true;
    else if (arg === "--keep-open") result.keepOpen = true;
    else if (arg === "--ascii") result.ascii = true;
    else if (arg === "--no-color") result.noColor = true;
    else if (arg === "--redact") result.redact = true;
    else if (arg === "--backend" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val === "claude" || val === "pi" || val === "opencode" || val === "agy") {
        result.backend = val;
      }
    } else if ((arg === "--resume" || arg === "-r") && argv[i + 1]) {
      result.resume = argv[++i]!;
    } else if (arg === "--view" && argv[i + 1]) {
      result.view = argv[++i]!;
    } else if (arg === "--export" && argv[i + 1]) {
      result.exportPath = argv[++i]!;
    } else if (arg === "--config" && argv[i + 1]) {
      result.configPath = argv[++i]!;
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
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

/**
 * Interactive 1-key backend chooser using raw stdin (avoids readline.close()
 * interfering with TerminalHost raw mode on Windows ConPTY).
 */
async function promptBackendChoice(
  available: readonly BackendName[],
  defaultBackend: BackendName,
): Promise<BackendName | null> {
  process.stdout.write("\nthryd — Collapsible Conversation UI for AI Coding Agents\n\n");
  process.stdout.write(`Detected ${available.length} coding CLIs on your PATH:\n`);
  available.forEach((name, idx) => {
    const label = BACKEND_LABELS[name].padEnd(16);
    const defTag = name === defaultBackend ? "  <- default [Enter]" : "";
    process.stdout.write(`  [${idx + 1}] ${name.padEnd(9)} (${label.trim()})${defTag}\n`);
  });
  process.stdout.write(
    `\nPress 1-${available.length} to launch, Enter for ${defaultBackend}, or Esc/q to cancel\n`,
  );
  process.stdout.write("(Tip: skip this menu with `thryd --backend <name>`)\n");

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
      if (ch === "\r" || ch === "\n") {
        finish(defaultBackend);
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

export async function resolveBackend(explicit?: BackendName): Promise<BackendName | null> {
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
        "Install one of them first, or preview thryd offline with any transcript:",
        "  thryd --view <session.jsonl>",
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
    const chosen = await promptBackendChoice(available, defaultBackend);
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
  --backend <claude|pi|opencode|agy>  Select backend CLI (auto-detected if omitted)
  --resume, -r <session-id>        Resume an existing session by ID
  --view <session.jsonl|->         Open a transcript read-only ('-' reads stdin)
  --export <file.md|file.html>     Export --view transcript without launching TUI
  --redact                         Redact secrets & outside paths during export
  --keep-open                      Keep sub-threads expanded after turns complete
  --ascii                          Use ASCII box-drawing characters
  --no-color                       Disable ANSI colors
  --config <path>                  Path to config.toml
  -v, --version                    Show version
  -h, --help                       Show this help
`);
}

function createLiveBridge(
  backend: BackendName,
  cwd: string,
  resumeID?: string,
): { handle: LiveBackendHandle; onEvent: (cb: (ev: any) => void) => void; start: () => void } {
  if (backend === "pi") {
    const bridge = new PiBridge({ cwd, sessionFile: resumeID });
    return {
      handle: bridge,
      onEvent: (cb) => bridge.on("event", cb),
      start: () => bridge.start(),
    };
  }
  if (backend === "opencode") {
    const bridge = new OpenCodeBridge({ cwd, sessionID: resumeID });
    return {
      handle: bridge,
      onEvent: (cb) => bridge.on("event", cb),
      start: () => bridge.start(),
    };
  }
  if (backend === "agy") {
    const bridge = new AgyBridge({ cwd, resumeSessionID: resumeID });
    return {
      handle: bridge,
      onEvent: (cb) => bridge.on("event", cb),
      start: () => bridge.start(),
    };
  }
  const bridge = new ClaudeBridge({ cwd, resumeSessionID: resumeID });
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
  if (args.help) {
    printHelp();
    return 0;
  }
  if (args.version) {
    process.stdout.write("thryd 0.1.0\n");
    return 0;
  }

  const config = loadConfig(args.configPath);
  const cwd = process.cwd();
  const availableSessions = discoverAllSessions(cwd);

  // Offline viewer or batch exporter
  if (args.view) {
    const raw = readTranscriptFile(args.view);
    const session = parseTranscriptAuto(raw, args.backend);

    if (args.exportPath) {
      applyHighlights(session, config.highlights);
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
      const { writeFileSync } = await import("node:fs");
      writeFileSync(args.exportPath, output, "utf8");
      return 0;
    }

    const app = new ThrydApp({
      initialSession: session,
      config,
      keepOpen: args.keepOpen || !config.ui.auto_collapse,
      ascii: args.ascii,
      noColor: args.noColor,
      readOnly: true,
      availableSessions,
    });
    app.start();
    return 0;
  }

  // Live session
  const backendName = await resolveBackend(args.backend);
  if (!backendName) {
    return detectAvailableBackends().length === 0 ? 1 : 0;
  }
  let initialSession: ThreadSession | undefined;
  if (args.resume) {
    const match = availableSessions.find(
      (s) => s.sessionID === args.resume || s.sessionID.startsWith(args.resume!),
    );
    if (match) {
      initialSession = parseTranscriptAuto(readFileSync(match.filePath, "utf8"), match.backend);
    }
  }

  const bridge = createLiveBridge(backendName, cwd, args.resume);
  const app = new ThrydApp({
    initialSession: initialSession ?? {
      sessionID: args.resume ?? `thryd-${Date.now()}`,
      backend: backendName,
      model: backendName,
      cwd,
      turns: [],
      totalUsage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
      totalCostUSD: 0,
    },
    config,
    keepOpen: args.keepOpen || !config.ui.auto_collapse,
    ascii: args.ascii,
    noColor: args.noColor,
    readOnly: false,
    backend: bridge.handle,
    availableSessions,
    onSwitchSession: async (item) => {
      if (!item.filePath) return null;
      const hint =
        item.backend === "pi" ||
        item.backend === "opencode" ||
        item.backend === "claude" ||
        item.backend === "agy"
          ? item.backend
          : undefined;
      return parseTranscriptAuto(readFileSync(item.filePath, "utf8"), hint);
    },
  });

  bridge.onEvent((ev) => app.pushEvent(ev));
  bridge.start();
  app.start();

  if (args.prompt) {
    bridge.handle.sendPrompt(args.prompt);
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
  void runCli(process.argv.slice(2)).then((code) => {
    if (code !== 0) process.exit(code);
  });
}
