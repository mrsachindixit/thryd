import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, applyHighlights, groupEvents } from "@thryd/core";
import { describe, expect, it } from "vitest";
import {
  createAgyParserState,
  listAgySessions,
  parseAgyJsonl,
  parseAgyRecord,
} from "../src/index.js";

describe("@thryd/adapter-agy", () => {
  it("parses native agy transcript.jsonl into normalized ThreadTurns with watchlist pins", () => {
    const raw = readFileSync(join(process.cwd(), "fixtures", "agy-session.jsonl"), "utf8");
    const events = parseAgyJsonl(raw);
    const session = groupEvents(events);
    applyHighlights(session, DEFAULT_CONFIG.highlights);

    expect(session.backend).toBe("agy");
    expect(session.model).toBe("gemini-pro");
    expect(session.turns).toHaveLength(1);

    const turn = session.turns[0]!;
    expect(turn.prompt).toBe("Fix the retry backoff jitter bug in src/net/retry.ts and run tests");
    expect(turn.steps.map((s) => s.kind)).toEqual(["thinking", "read", "edit", "bash"]);
    expect(turn.steps[1]!.title).toBe("Read src/net/retry.ts");
    expect(turn.steps[2]!.title).toContain("Edit src/net/retry.ts");
    expect(turn.steps[3]!.title).toBe("Bash: npm test -- retry.test.ts");
    expect(turn.steps[3]!.pinned).toBe(true);
    expect(turn.reply).toContain("computeBackoff");
    expect(turn.status).toBe("done");
    expect(turn.usage.inputTokens).toBe(1200);
  });

  it("parses live agy stream-json NDJSON events", () => {
    const state = createAgyParserState();
    const events = [
      ...parseAgyRecord({ type: "init", conversation_id: "conv-99", model: "gemini-pro" }, state),
      ...parseAgyRecord({ type: "user", message: { content: "Check status" } }, state),
      ...parseAgyRecord(
        { type: "tool_use", id: "tc-1", name: "run_command", input: { CommandLine: "git status" } },
        state,
      ),
      ...parseAgyRecord({ type: "tool_result", tool_use_id: "tc-1", output: "clean" }, state),
      ...parseAgyRecord(
        {
          type: "result",
          result: "Working tree is clean.",
          usage: { input_tokens: 50, output_tokens: 12 },
        },
        state,
      ),
    ];

    const session = groupEvents(events);
    expect(session.sessionID).toBe("conv-99");
    expect(session.turns).toHaveLength(1);
    expect(session.turns[0]!.steps).toHaveLength(1);
    expect(session.turns[0]!.reply).toBe("Working tree is clean.");
  });

  it("discovers agy conversation transcripts read-only from brain dir", () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-agy-brain-"));
    try {
      const logDir = join(dir, "conv-abc-123", ".system_generated", "logs");
      mkdirSync(logDir, { recursive: true });
      const fixture = readFileSync(join(process.cwd(), "fixtures", "agy-session.jsonl"), "utf8");
      writeFileSync(join(logDir, "transcript.jsonl"), fixture, "utf8");

      const sessions = listAgySessions(undefined, dir);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.sessionID).toBe("conv-abc-123");
      expect(sessions[0]!.backend).toBe("agy");
      expect(sessions[0]!.title).toContain("Fix the retry backoff jitter bug");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
