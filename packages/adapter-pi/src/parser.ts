import type { AgentEvent } from "@thryd/core";

export interface PiParserState {
  sessionID: string;
  model: string;
  cwd: string;
  currentTurnID: string | null;
  turnCounter: number;
  stepCounter: number;
  emittedSessionStart: boolean;
}

export function createPiParserState(): PiParserState {
  return {
    sessionID: "pi-session",
    model: "pi",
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

function extractPiText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) => {
      const rec = asRecord(b);
      if (!rec) return "";
      if (rec.type === "text" && typeof rec.text === "string") return rec.text;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Parse a single JSON record from `pi --mode rpc` or a Pi session JSONL file.
 */
export function parsePiRecord(raw: unknown, state: PiParserState): AgentEvent[] {
  const obj = asRecord(raw);
  if (!obj) return [];
  const events: AgentEvent[] = [];
  const ts = asString(obj.timestamp, new Date().toISOString());
  const type = asString(obj.type);

  if (type === "session" || type === "session_start") {
    state.sessionID = asString(obj.id ?? obj.sessionId, state.sessionID);
    state.cwd = asString(obj.cwd, state.cwd);
    state.model = asString(obj.model, state.model);
    state.emittedSessionStart = true;
    events.push({
      type: "SessionStarted",
      sessionID: state.sessionID,
      backend: "pi",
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
      backend: "pi",
      model: state.model,
      cwd: state.cwd,
    });
  }

  if (type === "response") {
    if (obj.success === false && typeof obj.error === "string") {
      events.push({
        type: "Error",
        turnID: state.currentTurnID ?? undefined,
        message: obj.error,
        fatal: false,
      });
    }
    return events;
  }

  if (type === "agent_start") {
    if (!state.currentTurnID) {
      state.currentTurnID = `turn-${++state.turnCounter}`;
    }
    return events;
  }

  if (type === "user_message" || (type === "message" && asRecord(obj.message)?.role === "user")) {
    const msg = asRecord(obj.message) ?? obj;
    const text = extractPiText(msg.content ?? obj.text);
    const turnID = asString(obj.turnID ?? obj.id, `turn-${++state.turnCounter}`);
    state.currentTurnID = turnID;
    events.push({
      type: "UserPrompt",
      turnID,
      text,
      timestamp: ts,
    });
    return events;
  }

  if (type === "message_start" || type === "message_update") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const delta = asRecord(obj.assistantMessageEvent ?? obj.delta ?? obj);
    const deltaType = asString(delta?.type);
    if (deltaType === "text_delta" && typeof delta?.delta === "string") {
      events.push({
        type: "AssistantText",
        turnID,
        text: delta.delta,
        isFinal: false,
        timestamp: ts,
      });
    } else if (deltaType === "thinking_delta" && typeof delta?.delta === "string") {
      events.push({
        type: "Thinking",
        turnID,
        stepID: `thinking-${turnID}`,
        text: delta.delta,
        timestamp: ts,
      });
    }
    return events;
  }

  if (
    type === "message_end" ||
    (type === "message" && asRecord(obj.message)?.role === "assistant")
  ) {
    const msg = asRecord(obj.message) ?? obj;
    if (asString(msg.role) === "user") {
      const turnID = asString(obj.id, `turn-${++state.turnCounter}`);
      state.currentTurnID = turnID;
      events.push({
        type: "UserPrompt",
        turnID,
        text: extractPiText(msg.content),
        timestamp: ts,
      });
      return events;
    }

    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    if (typeof msg.model === "string" && msg.model && state.model !== msg.model) {
      state.model = msg.model;
      events.push({
        type: "SessionStarted",
        sessionID: state.sessionID,
        backend: "pi",
        model: state.model,
        cwd: state.cwd,
      });
    }

    const content = msg.content;
    if (Array.isArray(content)) {
      for (const block of content) {
        const b = asRecord(block);
        if (!b) continue;
        if (b.type === "thinking" && typeof b.thinking === "string") {
          events.push({
            type: "Thinking",
            turnID,
            stepID: `step-${++state.stepCounter}`,
            text: b.thinking,
            timestamp: ts,
          });
        } else if (b.type === "toolCall" || b.type === "tool_use") {
          events.push({
            type: "ToolCall",
            turnID,
            stepID: asString(b.id, `step-${++state.stepCounter}`),
            tool: asString(b.name, "tool"),
            input: b.arguments ?? b.input ?? {},
            timestamp: ts,
          });
        }
      }
    }

    const text = extractPiText(content);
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

  if (type === "tool_execution_start") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const stepID = asString(obj.toolCallId, `step-${++state.stepCounter}`);
    events.push({
      type: "ToolCall",
      turnID,
      stepID,
      tool: asString(obj.toolName, "tool"),
      input: obj.args ?? {},
      timestamp: ts,
    });
    return events;
  }

  if (type === "tool_execution_end") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const stepID = asString(obj.toolCallId, `step-${++state.stepCounter}`);
    const result = obj.result;
    const output =
      typeof result === "string"
        ? result
        : Array.isArray(asRecord(result)?.content)
          ? extractPiText(asRecord(result)?.content)
          : JSON.stringify(result ?? "");
    events.push({
      type: "ToolResult",
      turnID,
      stepID,
      output,
      isError: Boolean(obj.isError),
      exitCode: obj.isError ? 1 : 0,
    });
    return events;
  }

  if (type === "agent_end") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    const usage = asRecord(obj.usage);
    events.push({
      type: "TurnCompleted",
      turnID,
      usage: {
        inputTokens: typeof usage?.input === "number" ? usage.input : 0,
        outputTokens: typeof usage?.output === "number" ? usage.output : 0,
        cacheRead: typeof usage?.cacheRead === "number" ? usage.cacheRead : 0,
      },
      costUSD: typeof obj.cost === "number" ? obj.cost : undefined,
      durationMs: typeof obj.durationMs === "number" ? obj.durationMs : 0,
      status: "done",
    });
    return events;
  }

  if (type === "extension_ui_request" && asString(obj.method) === "confirm") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const requestID = asString(obj.id, `pi-req-${++state.stepCounter}`);
    events.push({
      type: "PermissionAsk",
      turnID,
      stepID: `perm-${requestID}`,
      tool: asString(obj.title, "Pi confirm"),
      input: { message: asString(obj.message, ""), title: asString(obj.title, "") },
      requestID,
    });
    return events;
  }

  if (type === "extension_error" || type === "error") {
    events.push({
      type: "Error",
      turnID: state.currentTurnID ?? undefined,
      message: asString(obj.error ?? obj.message, "Pi error"),
      fatal: type === "error",
    });
    return events;
  }

  return events;
}

export function parsePiJsonl(jsonlText: string): AgentEvent[] {
  const state = createPiParserState();
  const events: AgentEvent[] = [];
  for (const line of jsonlText.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(...parsePiRecord(JSON.parse(trimmed), state));
    } catch {
      // ignore invalid lines
    }
  }
  return events;
}
