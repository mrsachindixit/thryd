import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type PiExtensionAPI, createPiThrydExtension } from "../src/index.js";

describe("pi-thryd extension", () => {
  it("groups Pi hooks into ThreadTurns, applies pins, and supports all /thryd commands", async () => {
    const handlers = new Map<string, (ev: any, ctx: any) => any>();
    const commands = new Map<string, (args: string, ctx: any) => any>();
    const notes: string[] = [];

    const mockPi: PiExtensionAPI = {
      on: (name, fn) => handlers.set(name, fn),
      command: (name, def) => commands.set(name, def.handler),
    };
    const mockCtx = {
      ui: {
        notify: (msg: string) => notes.push(msg),
        setWorkingIndicator: () => undefined,
      },
    };

    const controller = createPiThrydExtension()(mockPi);
    await handlers.get("session_start")?.({ sessionId: "pi-1", cwd: "/app" }, mockCtx);
    await handlers.get("before_agent_start")?.({ prompt: "Run tests" }, mockCtx);
    await handlers.get("tool_call")?.(
      { toolCallId: "tc0", toolName: "Read", input: { file_path: "src/auth/session.ts" } },
      mockCtx,
    );
    await handlers.get("tool_result")?.(
      { toolCallId: "tc0", content: "export const ok = true;", isError: false },
      mockCtx,
    );
    await handlers.get("tool_call")?.(
      { toolCallId: "tc1", toolName: "Bash", input: { command: "npm test" } },
      mockCtx,
    );
    await handlers.get("tool_result")?.(
      { toolCallId: "tc1", content: "PASS all tests", isError: false },
      mockCtx,
    );
    await handlers.get("agent_end")?.(
      { text: "All tests pass.", usage: { input: 100, output: 20 } },
      mockCtx,
    );

    await commands.get("thryd")?.("", mockCtx);
    await commands.get("thryd-pins")?.("", mockCtx);
    await commands.get("thryd-search")?.("PASS", mockCtx);
    await commands.get("thryd-files")?.("", mockCtx);

    const tmp = mkdtempSync(join(tmpdir(), "pi-thryd-export-"));
    try {
      const outPath = join(tmp, "session.md");
      await commands.get("thryd-export")?.(`${outPath} --redact`, mockCtx);
      const md = readFileSync(outPath, "utf8");
      expect(md).toContain("Run tests");
      expect(md).toContain("<details>");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    expect(controller.getSession().turns).toHaveLength(1);
    expect(notes.some((n) => n.includes("[+] 2 steps"))).toBe(true);
    expect(notes.some((n) => n.includes("★ Bash: npm test"))).toBe(true);
    expect(notes.some((n) => n.includes("PASS all tests"))).toBe(true);
    expect(notes.some((n) => n.includes("src/auth/session.ts"))).toBe(true);
  });
});
