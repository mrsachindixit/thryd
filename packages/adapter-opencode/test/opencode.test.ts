import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupEvents } from "@thryd/core";
import { describe, expect, it } from "vitest";
import { listOpenCodeSessions, parseOpenCodeJsonl, parseOpenCodeSse } from "../src/index.js";

describe("@thryd/adapter-opencode", () => {
  it("parses OpenCode run --format json output into normalized ThreadTurns", () => {
    const raw = readFileSync(join(process.cwd(), "fixtures", "opencode-session.jsonl"), "utf8");
    const events = parseOpenCodeJsonl(raw);
    const session = groupEvents(events);

    expect(session.backend).toBe("opencode");
    expect(session.sessionID).toBe("oc-sess-1");
    expect(session.turns).toHaveLength(1);
    const turn = session.turns[0]!;
    expect(turn.steps.map((s) => s.kind)).toEqual(["thinking", "read", "bash"]);
    expect(turn.steps[2]!.isError).toBe(true);
    expect(turn.reply).toContain("Port test failed");
    expect(turn.usage.inputTokens).toBe(300);
  });

  it("parses real opencode run --format json output with numeric timestamps", () => {
    const raw = [
      JSON.stringify({
        type: "step_start",
        timestamp: 1796793695476,
        sessionID: "ses_live_1",
        part: { id: "prt_1", type: "step-start" },
      }),
      JSON.stringify({
        type: "text",
        timestamp: 1796793695476,
        sessionID: "ses_live_1",
        part: { id: "prt_2", type: "text", text: "Hi there friend" },
      }),
      JSON.stringify({
        type: "step_finish",
        timestamp: 1796793696960,
        sessionID: "ses_live_1",
        part: {
          reason: "stop",
          tokens: { input: 8212, output: 5, cache: { read: 1792 } },
          cost: 0.00124,
        },
      }),
    ].join("\n");
    const session = groupEvents(parseOpenCodeJsonl(raw), { backend: "opencode" });
    expect(session.sessionID).toBe("ses_live_1");
    expect(session.turns).toHaveLength(1);
    expect(session.turns[0]!.reply).toBe("Hi there friend");
    expect(session.turns[0]!.status).toBe("done");
    expect(session.turns[0]!.usage.inputTokens).toBe(8212);
    expect(session.turns[0]!.costUSD).toBeCloseTo(0.00124);
  });

  it("parses OpenCode server SSE streams including permission.updated events", () => {
    const sse = [
      `data: ${JSON.stringify({ type: "session.created", properties: { info: { id: "sse-1", directory: "/app" } } })}`,
      "",
      `data: ${JSON.stringify({ type: "permission.updated", properties: { id: "perm-9", callID: "c9", title: "bash", metadata: { command: "git push" } } })}`,
      "",
      `data: ${JSON.stringify({ type: "message.part.updated", properties: { part: { type: "text", messageID: "m1", text: "Done via SSE", time: { end: 123 } } } })}`,
      "",
    ].join("\n");

    const events = parseOpenCodeSse(sse);
    expect(events.some((e) => e.type === "SessionStarted" && e.sessionID === "sse-1")).toBe(true);
    expect(events.some((e) => e.type === "PermissionAsk" && e.requestID === "perm-9")).toBe(true);
    expect(events.some((e) => e.type === "AssistantText" && e.text === "Done via SSE")).toBe(true);
  });

  it("discovers OpenCode JSONL sessions from a sessions directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-oc-sessions-"));
    try {
      const fixture = readFileSync(
        join(process.cwd(), "fixtures", "opencode-session.jsonl"),
        "utf8",
      );
      writeFileSync(join(dir, "oc-sess-1.jsonl"), fixture, "utf8");
      const sessions = listOpenCodeSessions("/app", dir);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.sessionID).toBe("oc-sess-1");
      expect(sessions[0]!.backend).toBe("opencode");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
