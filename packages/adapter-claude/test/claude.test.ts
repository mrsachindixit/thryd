import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG, applyHighlights, getPinnedSteps, groupEvents } from "@thryd/core";
import { describe, expect, it } from "vitest";
import { createClaudeParserState, parseClaudeJsonl, parseClaudeRecord } from "../src/index.js";

describe("@thryd/adapter-claude", () => {
  it("parses and groups Appendix A fixtures/sample-session.jsonl", () => {
    const raw = readFileSync(join(process.cwd(), "fixtures", "sample-session.jsonl"), "utf8");
    const events = parseClaudeJsonl(raw);
    const session = groupEvents(events);
    applyHighlights(session, DEFAULT_CONFIG.highlights);

    expect(session.turns).toHaveLength(1);
    const turn = session.turns[0]!;
    expect(turn.prompt).toBe("Fix the 401 token refresh race condition in src/auth/session.ts");
    expect(turn.steps).toHaveLength(4);
    expect(turn.steps.map((s) => s.kind)).toEqual(["thinking", "read", "edit", "bash"]);
    expect(turn.steps[1]!.output).toContain("refreshAccessToken");
    expect(turn.steps[3]!.output).toContain("14 passed");
    expect(turn.reply).toContain("refreshPromise");

    const pinned = getPinnedSteps(turn);
    expect(pinned.some((p) => p.toolName === "Bash")).toBe(true);
    expect(pinned.some((p) => p.toolName === "Edit")).toBe(true);
  });

  it("parses multi-turn, subagent nesting, errors, and interrupted turn in real-claude-session.jsonl", () => {
    const raw = readFileSync(join(process.cwd(), "fixtures", "real-claude-session.jsonl"), "utf8");
    const events = parseClaudeJsonl(raw);
    const session = groupEvents(events);

    expect(session.sessionID).toBe("sess-real-001");
    expect(session.model).toBe("claude-sonnet-4-6");
    expect(session.turns).toHaveLength(3);

    // Turn 1: Read, Task (with nested Grep), Edit, Bash error
    const t1 = session.turns[0]!;
    expect(t1.steps).toHaveLength(5); // thinking, Read, Task, Edit, Bash
    const taskStep = t1.steps[2]!;
    expect(taskStep.kind).toBe("subagent");
    expect(taskStep.children).toHaveLength(1);
    expect(taskStep.children[0]!.kind).toBe("search");
    expect(taskStep.children[0]!.output).toContain("src/http/client.ts");
    expect(t1.steps[4]!.isError).toBe(true);
    expect(t1.steps[4]!.exitCode).toBe(1);

    // Turn 2: clean completion
    const t2 = session.turns[1]!;
    expect(t2.status).toBe("done");
    expect(t2.reply).toContain("All 15 tests now pass");

    // Turn 3: interrupted
    const t3 = session.turns[2]!;
    expect(t3.status).toBe("interrupted");
  });

  it("handles stream-json init, deltas, permission control_request, result, and malformed lines", () => {
    const state = createClaudeParserState();
    const lines = [
      `{"type":"system","subtype":"init","session_id":"live-1","model":"claude-sonnet-4-6","cwd":"/app"}`,
      `{"type":"user","uuid":"u1","message":{"role":"user","content":[{"type":"text","text":"Run tests"}]}}`,
      `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Thinking..."}}}`,
      `{"type":"control_request","subtype":"can_use_tool","request_id":"req-9","tool_name":"Bash","input":{"command":"npm test"}}`,
      `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Done!"}}}`,
      `{"type":"result","subtype":"success","result":"Done!","is_error":false,"duration_ms":1200,"total_cost_usd":0.02,"usage":{"input_tokens":500,"output_tokens":100,"cache_read_input_tokens":50}}`,
      "{not-valid-json",
    ];

    const events = [];
    for (const l of lines) {
      try {
        events.push(...parseClaudeRecord(JSON.parse(l), state));
      } catch {
        // ignored just like bridge
      }
    }
    const session = groupEvents(events);
    expect(session.sessionID).toBe("live-1");
    expect(session.turns).toHaveLength(1);
    expect(session.turns[0]!.pendingPermission).toBeUndefined(); // cleared on TurnCompleted
    expect(session.turns[0]!.costUSD).toBeCloseTo(0.02);
    expect(session.turns[0]!.durationMs).toBe(1200);
    expect(events.some((e) => e.type === "PermissionAsk" && e.requestID === "req-9")).toBe(true);
  });
});
