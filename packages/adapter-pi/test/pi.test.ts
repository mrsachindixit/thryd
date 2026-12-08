import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupEvents } from "@thryd/core";
import { describe, expect, it } from "vitest";
import { createPiParserState, listPiSessions, parsePiJsonl, parsePiRecord } from "../src/index.js";

describe("@thryd/adapter-pi", () => {
  it("parses Pi RPC JSONL stream into normalized ThreadTurns", () => {
    const raw = readFileSync(join(process.cwd(), "fixtures", "pi-session.jsonl"), "utf8");
    const events = parsePiJsonl(raw);
    const session = groupEvents(events);

    expect(session.backend).toBe("pi");
    expect(session.sessionID).toBe("pi-sess-1");
    expect(session.turns).toHaveLength(1);
    const turn = session.turns[0]!;
    expect(turn.prompt).toBe("Add error handling to fetchUser");
    expect(turn.steps.map((s) => s.kind)).toEqual(["read", "bash"]);
    expect(turn.reply).toContain("fetchUser");
    expect(turn.usage.inputTokens).toBe(400);
    expect(turn.status).toBe("done");
  });

  it("maps Pi RPC extension_ui_request confirm events to PermissionAsk", () => {
    const state = createPiParserState();
    const events = parsePiRecord(
      {
        type: "extension_ui_request",
        id: "ui-42",
        method: "confirm",
        title: "Run migration?",
        message: "Apply schema.sql to local DB",
      },
      state,
    );
    const perm = events.find((e) => e.type === "PermissionAsk");
    expect(perm).toBeDefined();
    if (perm?.type === "PermissionAsk") {
      expect(perm.requestID).toBe("ui-42");
      expect(perm.tool).toBe("Run migration?");
    }
  });

  it("discovers Pi JSONL sessions from a sessions directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-pi-sessions-"));
    try {
      const fixture = readFileSync(join(process.cwd(), "fixtures", "pi-session.jsonl"), "utf8");
      writeFileSync(join(dir, "pi-sess-1.jsonl"), fixture, "utf8");
      const sessions = listPiSessions("/app", dir);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.sessionID).toBe("pi-sess-1");
      expect(sessions[0]!.backend).toBe("pi");
      expect(sessions[0]!.title).toContain("Add error handling");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
