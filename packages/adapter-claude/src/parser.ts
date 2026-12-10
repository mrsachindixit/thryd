import type { AgentEvent, TokenUsage } from "@thryd/core";

export interface ClaudeParserState {
  sessionID: string;
  model: string;
  cwd: string;
  currentTurnID: string | null;
  turnCounter: number;
  stepCounter: number;
  emittedSessionStart: boolean;
}

export function createClaudeParserState(): ClaudeParserState {
  return {
    sessionID: "claude-session",
    model: "claude",
    cwd: ".",
    currentTurnID: null,
    turnCounter: 0,
    stepCounter: 0,
    emittedSessionStart: false,
  };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    const rec = asRecord(item);
    if (!rec) continue;
    if (rec.type === "text" && typeof rec.text === "string") {
      parts.push(rec.text);
    }
  }
  return parts.join("\n");
}

function extractToolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === "string") {
        parts.push(block);
      } else {
        const rec = asRecord(block);
        if (rec && typeof rec.text === "string") {
          parts.push(rec.text);
        } else if (rec) {
          parts.push(JSON.stringify(rec));
        }
      }
    }
    return parts.join("\n");
  }
  if (content === null || content === undefined) return "";
  return JSON.stringify(content);
}

function parseUsage(raw: unknown): TokenUsage {
  const rec = asRecord(raw);
  if (!rec) return { inputTokens: 0, outputTokens: 0, cacheRead: 0 };
  return {
    inputTokens: typeof rec.input_tokens === "number" ? rec.input_tokens : 0,
    outputTokens: typeof rec.output_tokens === "number" ? rec.output_tokens : 0,
    cacheRead: typeof rec.cache_read_input_tokens === "number" ? rec.cache_read_input_tokens : 0,
  };
}

function parseExitCode(output: string, isError: boolean): number | undefined {
  const match = output.match(/(?:exit code|exited with code|exit)\s+(\d+)/i);
  if (match?.[1]) {
    const n = Number.parseInt(match[1], 10);
    if (Number.isFinite(n)) return n;
  }
  return isError ? 1 : undefined;
}

/**
 * Parse one JSONL record from either a Claude Code `.jsonl` transcript or
 * `claude -p --output-format stream-json` stdout into normalized AgentEvents.
 */
export function parseClaudeRecord(raw: unknown, state: ClaudeParserState): AgentEvent[] {
  const obj = asRecord(raw);
  if (!obj) return [];

  const events: AgentEvent[] = [];
  const timestamp = asString(obj.timestamp, new Date().toISOString());

  if (typeof obj.sessionId === "string" && obj.sessionId) {
    state.sessionID = obj.sessionId;
  } else if (typeof obj.session_id === "string" && obj.session_id) {
    state.sessionID = obj.session_id;
  }
  if (typeof obj.cwd === "string" && obj.cwd) {
    state.cwd = obj.cwd;
  }

  const type = asString(obj.type);

  // Handle stream-json system init
  if (type === "system") {
    const subtype = asString(obj.subtype);
    if (subtype === "init") {
      state.model = asString(obj.model, state.model);
      state.cwd = asString(obj.cwd, state.cwd);
      state.sessionID = asString(obj.session_id, state.sessionID);
      state.emittedSessionStart = true;
      const rawSlash = Array.isArray(obj.slash_commands)
        ? obj.slash_commands.filter((s): s is string => typeof s === "string" && s.length > 0)
        : undefined;
      events.push({
        type: "SessionStarted",
        sessionID: state.sessionID,
        backend: "claude",
        model: state.model,
        cwd: state.cwd,
        slashCommands: rawSlash && rawSlash.length > 0 ? rawSlash : undefined,
      });
      return events;
    }

    if (
      subtype === "compact_boundary" ||
      subtype === "microcompact_boundary" ||
      subtype === "compacted" ||
      asString(obj.content).toLowerCase().includes("conversation compacted")
    ) {
      const meta = (obj.compactMetadata ?? obj.compact_metadata) as
        | Record<string, unknown>
        | undefined;
      const preTokens =
        typeof meta?.preTokens === "number"
          ? `${Math.round(meta.preTokens / 1000)}k tok`
          : typeof meta?.pre_tokens === "number"
            ? `${Math.round(meta.pre_tokens / 1000)}k tok`
            : "";
      const note = preTokens ? `context compacted (${preTokens})` : "context compacted";
      events.push({
        type: "ContextCompacted",
        summary: note,
        timestamp: asString(obj.timestamp) || undefined,
      });
      return events;
    }

    if (
      subtype === "turn_interrupted" ||
      asString(obj.content).toLowerCase().includes("interrupted")
    ) {
      if (state.currentTurnID) {
        events.push({
          type: "TurnCompleted",
          turnID: state.currentTurnID,
          usage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
          durationMs: 0,
          status: "interrupted",
          timestamp: asString(obj.timestamp) || undefined,
        });
      }
      return events;
    }

    return events;
  }

  if (type === "summary" || type === "file-history-snapshot" || type === "progress") {
    return events;
  }

  // Handle bidirectional stream-json permission control request
  if (type === "control_request") {
    const subtype = asString(obj.subtype);
    const req = asRecord(obj.request);
    if (subtype === "can_use_tool" || req?.subtype === "can_use_tool") {
      const requestID = asString(obj.request_id, `req-${++state.stepCounter}`);
      const tool = asString(obj.tool_name ?? req?.tool_name, "Unknown");
      const input = obj.input ?? req?.input ?? {};
      const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
      state.currentTurnID = turnID;
      events.push({
        type: "PermissionAsk",
        turnID,
        stepID: asString(obj.tool_use_id ?? req?.tool_use_id, `perm-${requestID}`),
        tool,
        input,
        requestID,
      });
    }
    return events;
  }

  // Handle stream-json streaming partial deltas
  if (type === "stream_event") {
    const inner = asRecord(obj.event);
    const parentStepID =
      typeof obj.parent_tool_use_id === "string" ? obj.parent_tool_use_id : undefined;
    if (inner?.type === "content_block_delta") {
      const delta = asRecord(inner.delta);
      const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
      state.currentTurnID = turnID;
      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        events.push({
          type: "AssistantText",
          turnID,
          parentStepID,
          text: delta.text,
          isFinal: false,
          timestamp,
        });
      } else if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
        events.push({
          type: "Thinking",
          turnID,
          stepID: `thinking-${turnID}`,
          parentStepID,
          text: delta.thinking,
          timestamp,
        });
      }
    }
    return events;
  }

  if (!state.emittedSessionStart && (type === "user" || type === "assistant")) {
    const msg = asRecord(obj.message);
    if (typeof msg?.model === "string" && msg.model) {
      state.model = msg.model;
    }
    state.emittedSessionStart = true;
    events.push({
      type: "SessionStarted",
      sessionID: state.sessionID,
      backend: "claude",
      model: state.model,
      cwd: state.cwd,
    });
  }

  // User record: either a real prompt OR tool_result blocks
  if (type === "user") {
    const msg = asRecord(obj.message);
    const content = msg?.content ?? obj.content;
    const parentStepID =
      asString(obj.parentToolUseId) || asString(obj.parent_tool_use_id) || undefined;

    if (Array.isArray(content)) {
      const toolResults = content.filter(
        (b): b is Record<string, unknown> => asRecord(b)?.type === "tool_result",
      );
      if (toolResults.length > 0) {
        const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
        state.currentTurnID = turnID;
        for (const tr of toolResults) {
          const stepID = asString(tr.tool_use_id, `step-${++state.stepCounter}`);
          const output = extractToolResultText(tr.content);
          const isError = Boolean(tr.is_error);
          events.push({
            type: "ToolResult",
            turnID,
            stepID,
            output,
            isError,
            exitCode: parseExitCode(output, isError),
          });
          if (
            isError &&
            output.toLowerCase().includes("request interrupted by user") &&
            !parentStepID
          ) {
            events.push({
              type: "TurnCompleted",
              turnID,
              usage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
              durationMs: 0,
              status: "interrupted",
              timestamp: asString(obj.timestamp) || undefined,
            });
          }
        }
        return events;
      }
    }

    const promptText = extractTextFromContent(content);
    if (promptText.trim().length > 0 && !obj.isMeta) {
      const turnID = asString(obj.uuid, `turn-${++state.turnCounter}`);
      state.currentTurnID = turnID;
      events.push({
        type: "UserPrompt",
        turnID,
        text: promptText,
        timestamp,
      });
    }
    return events;
  }

  // Assistant record
  if (type === "assistant") {
    const msg = asRecord(obj.message);
    if (typeof msg?.model === "string" && msg.model && msg.model !== state.model) {
      state.model = msg.model;
      events.push({
        type: "SessionStarted",
        sessionID: state.sessionID,
        backend: "claude",
        model: state.model,
        cwd: state.cwd,
      });
    }
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const parentStepID =
      asString(obj.parentToolUseId) || asString(obj.parent_tool_use_id) || undefined;
    const content = msg?.content ?? obj.content;
    const usage = parseUsage(msg?.usage);

    if (typeof content === "string") {
      events.push({
        type: "AssistantText",
        turnID,
        parentStepID,
        text: content,
        isFinal: true,
        timestamp,
      });
      return events;
    }

    if (Array.isArray(content)) {
      let hasToolUse = false;
      const textParts: string[] = [];

      for (const block of content) {
        const b = asRecord(block);
        if (!b) continue;
        const bType = asString(b.type);

        if (bType === "thinking") {
          const thinkingText = asString(b.thinking);
          events.push({
            type: "Thinking",
            turnID,
            stepID: `step-${++state.stepCounter}`,
            parentStepID,
            text: thinkingText,
            timestamp,
          });
        } else if (bType === "tool_use") {
          hasToolUse = true;
          const stepID = asString(b.id, `step-${++state.stepCounter}`);
          const tool = asString(b.name, "Unknown");
          events.push({
            type: "ToolCall",
            turnID,
            stepID,
            parentStepID,
            tool,
            input: b.input ?? {},
            timestamp,
          });
        } else if (bType === "text") {
          const t = asString(b.text);
          if (t) textParts.push(t);
        } else {
          // Unknown content block -> keep as an 'other' ToolCall so nothing is dropped
          events.push({
            type: "ToolCall",
            turnID,
            stepID: `step-${++state.stepCounter}`,
            parentStepID,
            tool: bType || "unknown_block",
            input: b,
            timestamp,
          });
        }
      }

      if (textParts.length > 0) {
        const isFinal = !hasToolUse && !parentStepID;
        events.push({
          type: "AssistantText",
          turnID,
          parentStepID,
          text: textParts.join("\n"),
          isFinal,
          timestamp,
        });
        if (isFinal && (usage.inputTokens > 0 || usage.outputTokens > 0)) {
          events.push({
            type: "TurnCompleted",
            turnID,
            usage,
            durationMs: 0,
            status: "done",
            timestamp: asString(obj.timestamp) || undefined,
          });
        }
      }
    }
    return events;
  }

  // stream-json final result event
  if (type === "result") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const isError = Boolean(obj.is_error);
    const resultText = asString(obj.result);
    if (resultText && !isError) {
      events.push({
        type: "AssistantText",
        turnID,
        text: resultText,
        isFinal: true,
        timestamp,
      });
    }
    if (isError) {
      events.push({
        type: "Error",
        turnID,
        message: resultText || asString(obj.subtype, "Claude execution error"),
        fatal: true,
      });
    }
    events.push({
      type: "TurnCompleted",
      turnID,
      usage: parseUsage(obj.usage),
      costUSD: typeof obj.total_cost_usd === "number" ? obj.total_cost_usd : undefined,
      durationMs: typeof obj.duration_ms === "number" ? obj.duration_ms : 0,
      status: isError ? "error" : "done",
      timestamp: asString(obj.timestamp) || undefined,
    });
    return events;
  }

  if (type === "error") {
    const errObj = asRecord(obj.error);
    events.push({
      type: "Error",
      turnID: state.currentTurnID ?? undefined,
      message: asString(errObj?.message ?? obj.message, "Unknown Claude error"),
      fatal: true,
    });
    return events;
  }

  return events;
}

/** Parse a complete JSONL transcript string into normalized AgentEvents. */
export function parseClaudeJsonl(jsonlText: string): AgentEvent[] {
  const state = createClaudeParserState();
  const events: AgentEvent[] = [];
  const lines = jsonlText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      events.push(...parseClaudeRecord(parsed, state));
    } catch {
      // Tolerate malformed/truncated lines without crashing
    }
  }
  return events;
}
