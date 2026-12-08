import { writeFileSync } from "node:fs";
import {
  type AgentEvent,
  DEFAULT_CONFIG,
  type QuickfixEntry,
  type ThreadSession,
  type ThrydConfig,
  TurnGrouper,
  applyHighlights,
  buildQuickfixList,
  exportHtml,
  exportMarkdown,
  formatStepSummary,
  getPinnedSteps,
  loadConfig,
  searchTurns,
} from "@thryd/core";

/** Minimal subset of `@mariozechner/pi-coding-agent` ExtensionAPI used by pi-thryd. */
export interface PiExtensionContext {
  ui: {
    notify(message: string, level?: "info" | "success" | "warning" | "error"): void;
    setWorkingIndicator?(text: string): void;
  };
}

export interface PiExtensionAPI {
  on(event: string, handler: (event: any, ctx: PiExtensionContext) => unknown): void;
  command(
    name: string,
    def: {
      description: string;
      handler: (args: string, ctx: PiExtensionContext) => unknown;
    },
  ): void;
}

export interface PiThrydController {
  getSession(): ThreadSession;
  formatCurrentThreadView(): string;
  formatPinnedView(): string;
  formatQuickfixView(): string;
  getQuickfixList(): QuickfixEntry[];
  search(query: string): string;
  exportSession(format: "markdown" | "html", redact?: boolean): string;
}

/**
 * Native Pi Coding Agent extension (`pi install npm:pi-thryd`).
 * Shares `@thryd/core` turn grouping, summary badges, watchlist pins, search,
 * quickfix indexing, and Markdown/HTML export with redaction.
 */
export function createPiThrydExtension(configOverride?: ThrydConfig) {
  const config = configOverride ?? loadConfig() ?? structuredClone(DEFAULT_CONFIG);
  const grouper = new TurnGrouper({ backend: "pi", model: "pi" });
  let turnCounter = 0;

  const controller: PiThrydController = {
    getSession: () => grouper.getSession(),
    formatCurrentThreadView: () => formatSessionSummaryLines(grouper.getSession()),
    formatPinnedView: () => formatPinnedSummaryLines(grouper.getSession()),
    getQuickfixList: () => buildQuickfixList(grouper.getSession().turns),
    formatQuickfixView: () => formatQuickfixLines(buildQuickfixList(grouper.getSession().turns)),
    search: (query: string) => {
      const hits = searchTurns(grouper.getSession().turns, query);
      if (hits.length === 0) return `No matches for "${query}"`;
      return hits
        .slice(0, 20)
        .map((h) => `[Turn ${h.turnIndex + 1} · ${h.target}] ${h.lineText.trim()}`)
        .join("\n");
    },
    exportSession: (format, redact = false) => {
      const session = grouper.getSession();
      applyHighlights(session, config.highlights);
      const opts = {
        redact,
        projectRoot: session.cwd || process.cwd(),
        redactPatterns: config.redact.patterns,
      };
      return format === "html" ? exportHtml(session, opts) : exportMarkdown(session, opts);
    },
  };

  function register(pi: PiExtensionAPI): PiThrydController {
    pi.on("session_start", async (ev, ctx) => {
      grouper.push({
        type: "SessionStarted",
        sessionID: String(ev?.sessionId ?? "pi-session"),
        backend: "pi",
        model: String(ev?.model ?? "pi"),
        cwd: String(ev?.cwd ?? process.cwd()),
      });
      ctx.ui.notify(
        "thryd active (/thryd, /thryd-pins, /thryd-search, /thryd-files, /thryd-export)",
        "info",
      );
    });

    pi.on("before_agent_start", async (ev) => {
      const turnID = `pi-turn-${++turnCounter}`;
      const prompt = typeof ev?.prompt === "string" ? ev.prompt : "";
      grouper.push({
        type: "UserPrompt",
        turnID,
        text: prompt,
        timestamp: new Date().toISOString(),
      });
    });

    pi.on("tool_call", async (ev, ctx) => {
      const session = grouper.getSession();
      const activeTurn = session.turns[session.turns.length - 1];
      const turnID = activeTurn?.id ?? `pi-turn-${++turnCounter}`;
      const stepID = String(ev?.toolCallId ?? `step-${Date.now()}`);
      const tool = String(ev?.toolName ?? "tool");
      grouper.push({
        type: "ToolCall",
        turnID,
        stepID,
        tool,
        input: ev?.input ?? {},
        timestamp: new Date().toISOString(),
      });
      ctx.ui.setWorkingIndicator?.(`thryd: running ${tool}...`);
    });

    pi.on("tool_result", async (ev) => {
      const session = grouper.getSession();
      const activeTurn = session.turns[session.turns.length - 1];
      if (!activeTurn) return;
      const stepID = String(ev?.toolCallId ?? "");
      const output =
        typeof ev?.content === "string" ? ev.content : JSON.stringify(ev?.content ?? "");
      grouper.push({
        type: "ToolResult",
        turnID: activeTurn.id,
        stepID,
        output,
        isError: Boolean(ev?.isError),
      });
      applyHighlights(session, config.highlights);
    });

    pi.on("agent_end", async (ev) => {
      const session = grouper.getSession();
      const activeTurn = session.turns[session.turns.length - 1];
      if (!activeTurn) return;
      if (typeof ev?.text === "string" && ev.text) {
        grouper.push({
          type: "AssistantText",
          turnID: activeTurn.id,
          text: ev.text,
          isFinal: true,
        });
      }
      grouper.push({
        type: "TurnCompleted",
        turnID: activeTurn.id,
        usage: {
          inputTokens: Number(ev?.usage?.input ?? 0),
          outputTokens: Number(ev?.usage?.output ?? 0),
          cacheRead: Number(ev?.usage?.cacheRead ?? 0),
        },
        durationMs: Number(ev?.durationMs ?? 0),
      } satisfies AgentEvent);
      applyHighlights(session, config.highlights);
    });

    pi.command("thryd", {
      description: "Show conversational thread summary of turns with watchlist pins",
      handler: async (_args, ctx) => {
        ctx.ui.notify(controller.formatCurrentThreadView(), "info");
      },
    });

    pi.command("thryd-pins", {
      description: "Show watchlist-pinned steps (tests, failures, sensitive edits)",
      handler: async (_args, ctx) => {
        ctx.ui.notify(controller.formatPinnedView(), "info");
      },
    });

    pi.command("thryd-search", {
      description: "Search across all turns and collapsed tool outputs",
      handler: async (args, ctx) => {
        ctx.ui.notify(controller.search(args), "info");
      },
    });

    pi.command("thryd-files", {
      description: "List all touched files and failed commands (quickfix view)",
      handler: async (_args, ctx) => {
        ctx.ui.notify(controller.formatQuickfixView(), "info");
      },
    });

    pi.command("thryd-export", {
      description:
        "Export session to Markdown or HTML: /thryd-export <file.md|file.html> [--redact]",
      handler: async (args, ctx) => {
        const parts = args.trim().split(/\s+/).filter(Boolean);
        const redact = parts.includes("--redact");
        const target = parts.find((p) => !p.startsWith("-")) ?? "thryd-session.md";
        const format = target.endsWith(".html") ? "html" : "markdown";
        const rendered = controller.exportSession(format, redact);
        writeFileSync(target, rendered, "utf8");
        ctx.ui.notify(`thryd: exported ${format} thread to ${target}`, "success");
      },
    });

    return controller;
  }

  return register;
}

export function formatSessionSummaryLines(session: ThreadSession): string {
  if (session.turns.length === 0) return "thryd: no turns recorded yet.";
  return session.turns
    .map((t, i) => {
      const summary = formatStepSummary(t);
      const pins = getPinnedSteps(t)
        .map((p) => `  ★ ${p.title}${p.isError ? " [ERR]" : ""}`)
        .join("\n");
      return `[${i + 1}] @you: ${t.prompt}\n  ├─▶ [+] ${summary}${pins ? `\n${pins}` : ""}`;
    })
    .join("\n\n");
}

export function formatPinnedSummaryLines(session: ThreadSession): string {
  const lines: string[] = [];
  for (let i = 0; i < session.turns.length; i++) {
    const turn = session.turns[i]!;
    for (const step of getPinnedSteps(turn)) {
      lines.push(`[Turn ${i + 1}] ★ ${step.title}${step.isError ? " [ERR]" : ""}`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : "thryd: no watchlist-pinned steps yet.";
}

export function formatQuickfixLines(entries: QuickfixEntry[]): string {
  if (entries.length === 0) return "thryd: no files touched or failed commands yet.";
  return entries
    .map((e) => {
      const icon = e.kind === "error" ? "✗" : "•";
      const loc = e.filePath ? `${e.filePath}` : e.label;
      return `${icon} [Turn ${e.turnIndex + 1}] ${loc}${e.filePath && e.label !== e.filePath ? ` — ${e.label}` : ""}`;
    })
    .join("\n");
}

export default createPiThrydExtension();
