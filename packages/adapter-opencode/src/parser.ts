import type { AgentEvent } from "@thryd/core";

export interface OpenCodeParserState {
  sessionID: string;
  model: string;
  cwd: string;
  currentTurnID: string | null;
  turnCounter: number;
  stepCounter: number;
  emittedSessionStart: boolean;
}

export function createOpenCodeParserState(): OpenCodeParserState {
  return {
    sessionID: "opencode-session",
    model: "opencode",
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

/**
 * Parse a JSON event from either `opencode run --format json` or OpenCode server SSE.
 */
export function parseOpenCodeRecord(raw: unknown, state: OpenCodeParserState): AgentEvent[] {
  const obj = asRecord(raw);
  if (!obj) return [];
  const events: AgentEvent[] = [];
  const ts =
    typeof obj.timestamp === "number"
      ? new Date(obj.timestamp).toISOString()
      : asString(obj.timestamp, new Date().toISOString());
  const type = asString(obj.type);
  const props = asRecord(obj.properties) ?? obj;

  if (typeof obj.sessionID === "string" && obj.sessionID) {
    state.sessionID = obj.sessionID;
  } else if (typeof props.sessionID === "string" && props.sessionID) {
    state.sessionID = props.sessionID;
  }

  if (type === "session.created" || type === "session.updated") {
    const info = asRecord(props.info) ?? props;
    state.sessionID = asString(info.id, state.sessionID);
    state.cwd = asString(info.directory ?? info.cwd, state.cwd);
    state.emittedSessionStart = true;
    events.push({
      type: "SessionStarted",
      sessionID: state.sessionID,
      backend: "opencode",
      model: state.model,
      cwd: state.cwd,
    });
    return events;
  }

  if (!state.emittedSessionStart) {
    state.emittedSessionStart = true;
    events.push({
      type: "SessionStarted",
      sessionID: state.sessionID,
      backend: "opencode",
      model: state.model,
      cwd: state.cwd,
    });
  }

  // `opencode run --format json` direct event types
  if (type === "tool_use") {
    const part = asRecord(obj.part) ?? obj;
    const partState = asRecord(part.state);
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const stepID = asString(part.callID ?? part.id ?? obj.id, `step-${++state.stepCounter}`);
    const tool = asString(part.tool ?? obj.tool, "tool");
    const input = partState?.input ?? obj.input ?? {};

    events.push({
      type: "ToolCall",
      turnID,
      stepID,
      tool,
      input,
      timestamp: ts,
    });

    if (partState?.status === "completed" || partState?.status === "error") {
      const isError = partState.status === "error";
      const output =
        typeof partState.output === "string"
          ? partState.output
          : typeof partState.error === "string"
            ? partState.error
            : "";
      events.push({
        type: "ToolResult",
        turnID,
        stepID,
        output,
        isError,
        exitCode: isError ? 1 : 0,
      });
    }
    return events;
  }

  if (type === "text") {
    const part = asRecord(obj.part) ?? obj;
    const text = asString(part.text ?? obj.text);
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    if (text) {
      events.push({
        type: "AssistantText",
        turnID,
        text,
        isFinal: true,
        timestamp: ts,
      });
    }
    return events;
  }

  if (type === "reasoning") {
    const part = asRecord(obj.part) ?? obj;
    const text = asString(part.text ?? obj.text);
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    if (text) {
      events.push({
        type: "Thinking",
        turnID,
        stepID: asString(part.id, `step-${++state.stepCounter}`),
        text,
        timestamp: ts,
      });
    }
    return events;
  }

  if (type === "step_finish") {
    const part = asRecord(obj.part) ?? obj;
    const tokens = asRecord(part.tokens);
    const cache = asRecord(tokens?.cache);
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    events.push({
      type: "TurnCompleted",
      turnID,
      usage: {
        inputTokens: typeof tokens?.input === "number" ? tokens.input : 0,
        outputTokens: typeof tokens?.output === "number" ? tokens.output : 0,
        cacheRead: typeof cache?.read === "number" ? cache.read : 0,
      },
      costUSD: typeof part.cost === "number" ? part.cost : undefined,
      durationMs: 0,
      status: "done",
    });
    return events;
  }

  // OpenCode Server SSE events (`message.part.updated`, `permission.updated`, `session.error`)
  if (type === "message.part.updated") {
    const part = asRecord(props.part);
    if (!part) return events;
    const partType = asString(part.type);
    const turnID = asString(part.messageID, state.currentTurnID ?? `turn-${++state.turnCounter}`);
    state.currentTurnID = turnID;

    if (partType === "text" && typeof part.text === "string") {
      events.push({
        type: "AssistantText",
        turnID,
        text: part.text,
        isFinal: Boolean(part.time && asRecord(part.time)?.end),
        timestamp: ts,
      });
    } else if (partType === "reasoning" && typeof part.text === "string") {
      events.push({
        type: "Thinking",
        turnID,
        stepID: asString(part.id, `step-${++state.stepCounter}`),
        text: part.text,
        timestamp: ts,
      });
    } else if (partType === "tool") {
      const partState = asRecord(part.state);
      const stepID = asString(part.callID ?? part.id, `step-${++state.stepCounter}`);
      events.push({
        type: "ToolCall",
        turnID,
        stepID,
        tool: asString(part.tool, "tool"),
        input: partState?.input ?? {},
        timestamp: ts,
      });
      if (partState?.status === "completed" || partState?.status === "error") {
        const isError = partState.status === "error";
        events.push({
          type: "ToolResult",
          turnID,
          stepID,
          output: asString(partState.output ?? partState.error),
          isError,
          exitCode: isError ? 1 : 0,
        });
      }
    }
    return events;
  }

  if (type === "permission.updated") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    events.push({
      type: "PermissionAsk",
      turnID,
      stepID: asString(props.callID ?? props.id, `perm-${++state.stepCounter}`),
      tool: asString(props.title ?? props.type, "permission"),
      input: props.metadata ?? props,
      requestID: asString(props.id, `req-${++state.stepCounter}`),
    });
    return events;
  }

  if (type === "error" || type === "session.error") {
    const errObj = asRecord(props.error ?? obj.error);
    events.push({
      type: "Error",
      turnID: state.currentTurnID ?? undefined,
      message: asString(errObj?.message ?? props.message ?? obj.message, "OpenCode error"),
      fatal: true,
    });
    return events;
  }

  return events;
}

export function parseOpenCodeJsonl(jsonlText: string): AgentEvent[] {
  const state = createOpenCodeParserState();
  const events: AgentEvent[] = [];
  for (const line of jsonlText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(...parseOpenCodeRecord(JSON.parse(trimmed), state));
    } catch {
      // ignore non-JSON lines
    }
  }
  return events;
}

/**
 * Parse a Server-Sent Events (SSE) payload from `opencode serve` (`/event` endpoint)
 * into normalized `AgentEvent` records.
 */
export function parseOpenCodeSse(
  sseText: string,
  state: OpenCodeParserState = createOpenCodeParserState(),
): AgentEvent[] {
  const events: AgentEvent[] = [];
  const blocks = sseText.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload) as unknown;
      events.push(...parseOpenCodeRecord(parsed, state));
    } catch {
      // ignore non-JSON SSE keepalives/comments
    }
  }
  return events;
}
