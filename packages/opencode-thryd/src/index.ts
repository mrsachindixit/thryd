import {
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

export interface OpenCodePluginHooks {
  tool?: Record<string, unknown>;
  event?: (payload: { event: any }) => Promise<void> | void;
  "tool.execute.before"?: (
    meta: { tool: string; callID?: string; sessionID?: string },
    ctx: { args: unknown },
  ) => Promise<void> | void;
  "tool.execute.after"?: (
    meta: { tool: string; callID?: string; sessionID?: string },
    result: { title?: string; output?: string; error?: string; metadata?: Record<string, unknown> },
  ) => Promise<void> | void;
}

export type OpenCodePluginFactory = (ctx: Record<string, unknown>) => Promise<OpenCodePluginHooks>;

export interface OpenCodeThrydInstance {
  plugin: OpenCodePluginFactory;
  getSession(): ThreadSession;
  formatThreadSummary(): string;
  formatPinnedSummary(): string;
  getQuickfixList(): QuickfixEntry[];
  search(query: string): string;
  exportSession(format: "markdown" | "html", redact?: boolean): string;
}

/**
 * Native OpenCode plugin built on `@thryd/core`.
 * Tracks tool executions, assistant replies, and errors; groups turns; applies watchlist pins;
 * indexes quickfix files/errors; and supports search & Markdown/HTML export.
 */
export function createOpenCodeThryd(configOverride?: ThrydConfig): OpenCodeThrydInstance {
  const config = configOverride ?? loadConfig() ?? structuredClone(DEFAULT_CONFIG);
  const grouper = new TurnGrouper({ backend: "opencode", model: "opencode" });
  let turnCounter = 0;
  let stepCounter = 0;

  const formatThreadSummary = (): string => {
    const sess = grouper.getSession();
    if (sess.turns.length === 0) return "thryd: no turns recorded yet.";
    return sess.turns
      .map((t, idx) => {
        const pins = getPinnedSteps(t)
          .map((p) => `  ★ ${p.title}${p.isError ? " [ERR]" : ""}`)
          .join("\n");
        return `[${idx + 1}] ${t.prompt || "(turn)"}\n  ├─▶ [+] ${formatStepSummary(t)}${
          pins ? `\n${pins}` : ""
        }`;
      })
      .join("\n\n");
  };

  const formatPinnedSummary = (): string => {
    const sess = grouper.getSession();
    const lines: string[] = [];
    for (let i = 0; i < sess.turns.length; i++) {
      for (const pin of getPinnedSteps(sess.turns[i]!)) {
        lines.push(`[Turn ${i + 1}] ★ ${pin.title}${pin.isError ? " [ERR]" : ""}`);
      }
    }
    return lines.length > 0 ? lines.join("\n") : "thryd: no watchlist-pinned steps yet.";
  };

  const search = (query: string): string => {
    const hits = searchTurns(grouper.getSession().turns, query);
    if (hits.length === 0) return `No matches for "${query}"`;
    return hits
      .slice(0, 20)
      .map((h) => `[Turn ${h.turnIndex + 1} · ${h.target}] ${h.lineText.trim()}`)
      .join("\n");
  };

  const exportSession = (format: "markdown" | "html", redact = false): string => {
    const sess = grouper.getSession();
    applyHighlights(sess, config.highlights);
    const opts = {
      redact,
      projectRoot: sess.cwd || process.cwd(),
      redactPatterns: config.redact.patterns,
    };
    return format === "html" ? exportHtml(sess, opts) : exportMarkdown(sess, opts);
  };

  const plugin: OpenCodePluginFactory = async () => ({
    event: async ({ event }) => {
      if (!event || typeof event !== "object") return;
      if (event.type === "chat.message") {
        const text =
          typeof event.message?.content === "string"
            ? event.message.content
            : String(event.text ?? "");
        grouper.push({
          type: "UserPrompt",
          turnID: `oc-turn-${++turnCounter}`,
          text,
          timestamp: new Date().toISOString(),
        });
      } else if (event.type === "message.updated" || event.type === "assistant.message") {
        const sess = grouper.getSession();
        const active = sess.turns[sess.turns.length - 1];
        const text =
          typeof event.message?.content === "string"
            ? event.message.content
            : typeof event.text === "string"
              ? event.text
              : "";
        if (active && text) {
          grouper.push({
            type: "AssistantText",
            turnID: active.id,
            text,
            isFinal: true,
          });
        }
      } else if (event.type === "session.error") {
        const sess = grouper.getSession();
        const active = sess.turns[sess.turns.length - 1];
        grouper.push({
          type: "Error",
          turnID: active?.id,
          message: String(event.error?.message ?? event.message ?? "OpenCode session error"),
          fatal: true,
        });
      } else if (event.type === "session.idle") {
        const sess = grouper.getSession();
        const active = sess.turns[sess.turns.length - 1];
        if (active && active.status === "running") {
          grouper.push({
            type: "TurnCompleted",
            turnID: active.id,
            usage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
            durationMs: 0,
            status: "done",
          });
        }
        applyHighlights(sess, config.highlights);
      }
    },

    "tool.execute.before": async ({ tool, callID }, { args }) => {
      const sess = grouper.getSession();
      const active = sess.turns[sess.turns.length - 1];
      const turnID = active?.id ?? `oc-turn-${++turnCounter}`;
      const stepID = callID ?? `oc-step-${++stepCounter}`;
      grouper.push({
        type: "ToolCall",
        turnID,
        stepID,
        tool,
        input: args ?? {},
        timestamp: new Date().toISOString(),
      });
    },

    "tool.execute.after": async ({ callID }, result) => {
      const sess = grouper.getSession();
      const active = sess.turns[sess.turns.length - 1];
      if (!active) return;
      const stepID = callID ?? `oc-step-${stepCounter}`;
      const exitCode =
        typeof result?.metadata?.exitCode === "number" ? result.metadata.exitCode : undefined;
      const isError = Boolean(result?.error) || (exitCode !== undefined && exitCode !== 0);
      grouper.push({
        type: "ToolResult",
        turnID: active.id,
        stepID,
        output: result?.output ?? result?.error ?? "",
        isError,
        exitCode,
      });
      applyHighlights(sess, config.highlights);
    },
  });

  return {
    plugin,
    getSession: () => grouper.getSession(),
    formatThreadSummary,
    formatPinnedSummary,
    getQuickfixList: () => buildQuickfixList(grouper.getSession().turns),
    search,
    exportSession,
  };
}

export const ThrydOpenCodePlugin: OpenCodePluginFactory = createOpenCodeThryd().plugin;
export default ThrydOpenCodePlugin;
