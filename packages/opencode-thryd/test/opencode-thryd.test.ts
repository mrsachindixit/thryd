import { describe, expect, it } from "vitest";
import { createOpenCodeThryd } from "../src/index.js";

describe("opencode-thryd plugin", () => {
  it("tracks OpenCode plugin hooks with grouping, pins, quickfix, search, and export", async () => {
    const instance = createOpenCodeThryd();
    const hooks = await instance.plugin({});

    await hooks.event?.({
      event: { type: "chat.message", message: { content: "Check auth tests" } },
    });
    await hooks["tool.execute.before"]?.(
      { tool: "Edit", callID: "oc0" },
      { args: { file_path: "src/auth/session.ts" } },
    );
    await hooks["tool.execute.after"]?.(
      { tool: "Edit", callID: "oc0" },
      { output: "Updated src/auth/session.ts" },
    );
    await hooks["tool.execute.before"]?.(
      { tool: "Bash", callID: "oc1" },
      { args: { command: "npm test" } },
    );
    await hooks["tool.execute.after"]?.(
      { tool: "Bash", callID: "oc1" },
      { output: "FAIL auth.test.ts", metadata: { exitCode: 1 } },
    );
    await hooks.event?.({
      event: { type: "message.updated", message: { content: "Found 1 failing auth test." } },
    });
    await hooks.event?.({ event: { type: "session.idle" } });

    const summary = instance.formatThreadSummary();
    expect(summary).toContain("[+] 2 steps");
    expect(summary).toContain("★ Bash: npm test [ERR]");
    expect(instance.formatPinnedSummary()).toContain("★ Edit src/auth/session.ts");
    expect(instance.getQuickfixList().some((e) => e.kind === "error")).toBe(true);
    expect(instance.search("auth.test.ts")).toContain("FAIL auth.test.ts");
    expect(instance.exportSession("markdown", true)).toContain("<details>");
    expect(instance.exportSession("html", true)).toContain("<!doctype html>");
  });
});
