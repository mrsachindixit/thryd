import type { AgentEvent, TokenUsage } from "@thryd/core";

export interface AgyParserState {
  sessionID: string;
  model: string;
  cwd: string;
  currentTurnID: string | null;
  turnCounter: number;
  stepCounter: number;
  pendingToolCallIDs: string[];
  emittedSessionStart: boolean;
}

export function createAgyParserState(): AgyParserState {
  return {
    sessionID: "agy-session",
    model: "agy",
    cwd: ".",
    currentTurnID: null,
    turnCounter: 0,
    stepCounter: 0,
    pendingToolCallIDs: [],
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
 * Strip `<USER_REQUEST>`, `<ADDITIONAL_METADATA>`, and `<USER_SETTINGS_CHANGE>`
 * wrappers emitted inside `agy` `transcript.jsonl` `USER_INPUT` records.
 */
export function extractAgyUserPrompt(raw: string): string {
  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (reqMatch?.[1]) return reqMatch[1].trim();
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
    .trim();
}

function parseAgyToolArgs(rawArgs: unknown): unknown {
  const rec = asRecord(rawArgs);
  if (!rec) return rawArgs ?? {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rec)) {
    if (typeof val === "string") {
      // `agy` transcript.jsonl often JSON-encodes string parameter values inside `args`
      const trimmed = val.trim();
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]"))
      ) {
        try {
          out[key] = JSON.parse(trimmed);
          continue;
        } catch {
          // keep raw string
        }
      }
    }
    out[key] = val;
  }
  return out;
}

function parseExitCode(output: string, isError: boolean): number | undefined {
  const m = output.match(/(?:Command exited with code|exit code|exited with code)\s+(\d+)/i);
  if (m?.[1]) {
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n)) return n;
  }
  return isError ? 1 : undefined;
}

function parseUsage(obj: Record<string, unknown>): TokenUsage {
  const usage = asRecord(obj.usage) ?? obj;
  return {
    inputTokens:
      typeof usage.input_tokens === "number"
        ? usage.input_tokens
        : typeof usage.inputTokens === "number"
          ? usage.inputTokens
          : 0,
    outputTokens:
      typeof usage.output_tokens === "number"
        ? usage.output_tokens
        : typeof usage.outputTokens === "number"
          ? usage.outputTokens
          : 0,
    cacheRead:
      typeof usage.cache_read_tokens === "number"
        ? usage.cache_read_tokens
        : typeof usage.cache_read_input_tokens === "number"
          ? usage.cache_read_input_tokens
          : typeof usage.cacheRead === "number"
            ? usage.cacheRead
            : 0,
  };
}

/**
 * Parse a single JSON record from either:
 *  - an `agy` `transcript.jsonl` file (`USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`, `SYSTEM_MESSAGE`), or
 *  - `agy -p --output-format stream-json` NDJSON output (`init`, `assistant`, `tool_use`, `tool_result`, `result`, `error`).
 */
export function parseAgyRecord(raw: unknown, state: AgyParserState): AgentEvent[] {
  const obj = asRecord(raw);
  if (!obj) return [];

  const events: AgentEvent[] = [];
  const ts = asString(obj.created_at ?? obj.timestamp, new Date().toISOString());
  const type = asString(obj.type || obj.event);

  if (typeof obj.conversation_id === "string" && obj.conversation_id) {
    state.sessionID = obj.conversation_id;
  } else if (typeof obj.conversationId === "string" && obj.conversationId) {
    state.sessionID = obj.conversationId;
  } else if (typeof obj.session_id === "string" && obj.session_id) {
    state.sessionID = obj.session_id;
  }
  if (typeof obj.cwd === "string" && obj.cwd) {
    state.cwd = obj.cwd;
  }
  if (typeof obj.model === "string" && obj.model && obj.model !== state.model) {
    state.model = obj.model;
    if (state.emittedSessionStart) {
      events.push({
        type: "SessionStarted",
        sessionID: state.sessionID,
        backend: "agy",
        model: state.model,
        cwd: state.cwd,
      });
    }
  }

  // stream-json init / system record
  if (type === "init" || (type === "system" && asString(obj.subtype) === "init")) {
    const initObj = asRecord(obj.init);
    if (typeof initObj?.cwd === "string" && initObj.cwd) {
      state.cwd = initObj.cwd;
    }
    if (typeof initObj?.model === "string" && initObj.model) {
      state.model = initObj.model;
    }
    state.emittedSessionStart = true;
    events.push({
      type: "SessionStarted",
      sessionID: state.sessionID,
      backend: "agy",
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
      backend: "agy",
      model: state.model,
      cwd: state.cwd,
    });
  }

  // --- Native agy transcript.jsonl format ---
  if (type === "USER_INPUT") {
    const rawContent = asString(obj.content);
    const prompt = extractAgyUserPrompt(rawContent);
    if (prompt) {
      const turnID = `turn-${++state.turnCounter}`;
      state.currentTurnID = turnID;
      state.pendingToolCallIDs = [];
      events.push({
        type: "UserPrompt",
        turnID,
        text: prompt,
        timestamp: ts,
      });
    }
    return events;
  }

  if (type === "PLANNER_RESPONSE") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const thinking = asString(obj.thinking).trim();
    if (thinking) {
      events.push({
        type: "Thinking",
        turnID,
        stepID: `step-${++state.stepCounter}`,
        text: thinking,
        timestamp: ts,
      });
    }

    const toolCalls = Array.isArray(obj.tool_calls) ? obj.tool_calls : [];
    for (const tcRaw of toolCalls) {
      const tc = asRecord(tcRaw);
      if (!tc) continue;
      const stepID = asString(tc.id, `step-${++state.stepCounter}`);
      const toolName = asString(tc.name, "tool");
      state.pendingToolCallIDs.push(stepID);
      events.push({
        type: "ToolCall",
        turnID,
        stepID,
        tool: toolName,
        input: parseAgyToolArgs(tc.args ?? tc.input),
        timestamp: ts,
      });
    }

    const content = asString(obj.content).trim();
    const isFinal = content.length > 0 && toolCalls.length === 0;
    if (content) {
      events.push({
        type: "AssistantText",
        turnID,
        text: content,
        isFinal,
        timestamp: ts,
      });
    }

    if (isFinal) {
      events.push({
        type: "TurnCompleted",
        turnID,
        usage: parseUsage(obj),
        durationMs: typeof obj.duration_ms === "number" ? obj.duration_ms : 0,
        status: asString(obj.status) === "ERROR" ? "error" : "done",
      });
    }
    return events;
  }

  if (type === "GENERIC") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const output = asString(obj.content);
    const stepID = state.pendingToolCallIDs.shift() ?? `step-${++state.stepCounter}`;
    const isError =
      asString(obj.status) === "ERROR" ||
      /Command exited with code [1-9]/i.test(output) ||
      /error:/i.test(output.split(/\r?\n/)[0] ?? "");
    events.push({
      type: "ToolResult",
      turnID,
      stepID,
      output,
      isError,
      exitCode: parseExitCode(output, isError),
    });
    return events;
  }

  if (type === "SYSTEM_MESSAGE") {
    return events;
  }

  // --- Live `agy -p --output-format stream-json` NDJSON format ---
  if (type === "user") {
    const msg = asRecord(obj.message);
    const text = extractAgyUserPrompt(asString(msg?.content ?? obj.content ?? obj.text));
    if (text) {
      const turnID = `turn-${++state.turnCounter}`;
      state.currentTurnID = turnID;
      events.push({
        type: "UserPrompt",
        turnID,
        text,
        timestamp: ts,
      });
    }
    return events;
  }

  if (type === "thinking" || type === "thought") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const text = asString(obj.thinking ?? obj.text ?? obj.content);
    if (text) {
      events.push({
        type: "Thinking",
        turnID,
        stepID: asString(obj.step_id ?? obj.id, `step-${++state.stepCounter}`),
        text,
        timestamp: ts,
      });
    }
    return events;
  }

  if (type === "tool_use" || type === "tool_call") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const stepID = asString(obj.id ?? obj.tool_call_id, `step-${++state.stepCounter}`);
    events.push({
      type: "ToolCall",
      turnID,
      stepID,
      tool: asString(obj.name ?? obj.tool, "tool"),
      input: parseAgyToolArgs(obj.input ?? obj.args),
      timestamp: ts,
    });
    return events;
  }

  if (type === "tool_result") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const output = asString(obj.output ?? obj.content);
    const isError = Boolean(obj.is_error ?? obj.error);
    events.push({
      type: "ToolResult",
      turnID,
      stepID: asString(
        obj.tool_use_id ?? obj.tool_call_id ?? obj.id,
        `step-${++state.stepCounter}`,
      ),
      output,
      isError,
      exitCode: parseExitCode(output, isError),
    });
    return events;
  }

  if (type === "assistant" || type === "message" || type === "text_delta") {
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const msg = asRecord(obj.message);
    const text = asString(msg?.content ?? obj.text ?? obj.delta ?? obj.content);
    if (text) {
      events.push({
        type: "AssistantText",
        turnID,
        text,
        isFinal: type !== "text_delta",
        timestamp: ts,
      });
    }
    return events;
  }

  // --- Live `agy --input-format=stream-json --output-format=stream-json` `step_update` events ---
  if (type === "step_update") {
    const su = asRecord(obj.step_update) ?? obj;
    if (typeof su.conversation_id === "string" && su.conversation_id) {
      state.sessionID = su.conversation_id;
    }
    const stepType = asString(su.step_type).toLowerCase();
    const stepState = asString(su.state).toUpperCase();
    const stepIdx = typeof su.step_index === "number" ? `agy-step-${su.step_index}` : undefined;
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;

    if (stepType === "user_input") {
      return events;
    }

    const thinkingDelta = asString(su.thinking_delta ?? su.thinking);
    if (thinkingDelta) {
      events.push({
        type: "Thinking",
        turnID,
        stepID: stepIdx ?? `thinking-${turnID}`,
        text: thinkingDelta,
        timestamp: ts,
      });
    }

    const textDelta = asString(su.text_delta ?? su.delta);
    if (textDelta) {
      events.push({
        type: "AssistantText",
        turnID,
        text: textDelta,
        isFinal: false,
        timestamp: ts,
      });
    }

    const toolName = asString(su.tool_name ?? su.tool);
    if (toolName) {
      const callId = asString(
        su.tool_call_id ?? su.call_id,
        stepIdx ?? `step-${++state.stepCounter}`,
      );
      if (stepState === "ACTIVE" || stepState === "RUNNING" || su.input || su.args) {
        events.push({
          type: "ToolCall",
          turnID,
          stepID: callId,
          tool: toolName,
          input: parseAgyToolArgs(su.input ?? su.args),
          timestamp: ts,
        });
      }
      if (stepState === "DONE" || stepState === "ERROR" || su.output !== undefined) {
        const output = asString(su.output ?? su.error);
        const isError = stepState === "ERROR" || Boolean(su.is_error || su.error);
        events.push({
          type: "ToolResult",
          turnID,
          stepID: callId,
          output,
          isError,
          exitCode: parseExitCode(output, isError),
        });
      }
    }
    return events;
  }

  if (type === "result") {
    const resObj = asRecord(obj.result) ?? obj;
    if (typeof resObj.conversation_id === "string" && resObj.conversation_id) {
      state.sessionID = resObj.conversation_id;
    }
    const turnID = state.currentTurnID ?? `turn-${++state.turnCounter}`;
    state.currentTurnID = turnID;
    const statusStr = asString(resObj.status).toLowerCase();
    const isError = Boolean(resObj.is_error ?? obj.is_error) || statusStr === "error";
    const resultText = asString(
      typeof obj.result === "string" ? obj.result : undefined,
      asString(resObj.response ?? resObj.content ?? obj.response ?? obj.content),
    ).trimEnd();
    if (resultText && !isError) {
      events.push({
        type: "AssistantText",
        turnID,
        text: resultText,
        isFinal: true,
        timestamp: ts,
      });
    }
    if (isError) {
      events.push({
        type: "Error",
        turnID,
        message: resultText || asString(resObj.error ?? obj.error, "agy execution error"),
        fatal: true,
      });
    }
    const durationMs =
      typeof resObj.duration_ms === "number"
        ? resObj.duration_ms
        : typeof resObj.duration_seconds === "number"
          ? Math.round(resObj.duration_seconds * 1000)
          : typeof obj.duration_ms === "number"
            ? obj.duration_ms
            : 0;
    events.push({
      type: "TurnCompleted",
      turnID,
      usage: parseUsage(resObj),
      costUSD:
        typeof resObj.total_cost_usd === "number"
          ? resObj.total_cost_usd
          : typeof obj.total_cost_usd === "number"
            ? obj.total_cost_usd
            : undefined,
      durationMs,
      status: isError ? "error" : "done",
    });
    return events;
  }

  if (type === "error") {
    const errObj = asRecord(obj.error);
    events.push({
      type: "Error",
      turnID: state.currentTurnID ?? undefined,
      message: asString(errObj?.message ?? obj.message, "agy error"),
      fatal: true,
    });
    return events;
  }

  return events;
}

export function parseAgyJsonl(jsonlText: string): AgentEvent[] {
  const state = createAgyParserState();
  const events: AgentEvent[] = [];
  for (const line of jsonlText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(...parseAgyRecord(JSON.parse(trimmed), state));
    } catch {
      // ignore malformed lines
    }
  }
  return events;
}
