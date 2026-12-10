import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs, runCli } from "../src/cli.js";

describe("thryd CLI", () => {
  it("parses all documented CLI flags", () => {
    const parsed = parseCliArgs([
      "--backend",
      "claude",
      "--resume",
      "abc123",
      "--view",
      "fixtures/sample-session.jsonl",
      "--keep-open",
      "--ascii",
      "--no-color",
      "--redact",
      "Fix bug",
    ]);
    expect(parsed.backend).toBe("claude");
    expect(parsed.resume).toBe("abc123");
    expect(parsed.view).toBe("fixtures/sample-session.jsonl");
    expect(parsed.keepOpen).toBe(true);
    expect(parsed.ascii).toBe(true);
    expect(parsed.noColor).toBe(true);
    expect(parsed.redact).toBe(true);
    expect(parsed.prompt).toBe("Fix bug");
  });

  it("exports --view transcript to Markdown and HTML cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-cli-export-"));
    try {
      const mdOut = join(dir, "out.md");
      const htmlOut = join(dir, "out.html");
      const code1 = await runCli([
        "--view",
        join(process.cwd(), "fixtures", "sample-session.jsonl"),
        "--export",
        mdOut,
        "--redact",
      ]);
      const code2 = await runCli([
        "--view",
        join(process.cwd(), "fixtures", "sample-session.jsonl"),
        "--export",
        htmlOut,
        "--redact",
      ]);
      expect(code1).toBe(0);
      expect(code2).toBe(0);
      expect(readFileSync(mdOut, "utf8")).toContain("<details>");
      expect(readFileSync(htmlOut, "utf8")).toContain("<!doctype html>");

      const agyMdOut = join(dir, "agy.md");
      const code3 = await runCli([
        "--view",
        join(process.cwd(), "fixtures", "agy-session.jsonl"),
        "--export",
        agyMdOut,
        "--redact",
      ]);
      expect(code3).toBe(0);
      expect(readFileSync(agyMdOut, "utf8")).toContain("computeBackoff");

      const journeyOut = join(dir, "journey.md");
      const code4 = await runCli([
        "--view",
        join(process.cwd(), "fixtures", "real-claude-session.jsonl"),
        "--export-journey",
        journeyOut,
        "--redact",
      ]);
      expect(code4).toBe(0);
      const journeyMd = readFileSync(journeyOut, "utf8");
      expect(journeyMd).toContain("# Design Journey");
      expect(journeyMd).toContain("## Timeline of Key Decisions");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts all four backends including agy and forwards permission/model/passthrough flags", () => {
    expect(parseCliArgs(["--backend", "agy"]).backend).toBe("agy");
    expect(parseCliArgs(["--backend", "pi"]).backend).toBe("pi");
    expect(parseCliArgs(["--backend", "opencode"]).backend).toBe("opencode");

    const withFlags = parseCliArgs([
      "--backend",
      "claude",
      "--permission-mode",
      "acceptEdits",
      "--model",
      "sonnet",
      "--",
      "--add-dir",
      "/shared",
    ]);
    expect(withFlags.permissionMode).toBe("acceptEdits");
    expect(withFlags.model).toBe("sonnet");
    expect(withFlags.extraArgs).toEqual(["--add-dir", "/shared"]);
  });

  it("supports built-in --demo mode with zero external files", async () => {
    expect(parseCliArgs(["--demo"]).demo).toBe(true);
    expect(parseCliArgs(["--demo", "agy"]).demo).toBe("agy");
    expect(parseCliArgs(["--demo", "pi"]).demo).toBe("pi");

    const dir = mkdtempSync(join(tmpdir(), "thryd-cli-demo-"));
    try {
      const journeyOut = join(dir, "demo-journey.md");
      const code1 = await runCli(["--demo", "--export-journey", journeyOut, "--redact"]);
      expect(code1).toBe(0);
      const journeyMd = readFileSync(journeyOut, "utf8");
      expect(journeyMd).toContain("# Design Journey");
      expect(journeyMd).toContain("src/auth/session.ts");

      const agyOut = join(dir, "demo-agy.md");
      const code2 = await runCli(["--demo", "agy", "--export", agyOut]);
      expect(code2).toBe(0);
      expect(readFileSync(agyOut, "utf8")).toContain("computeBackoff");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects unknown --backend values cleanly with exit code 1", async () => {
    const parsed = parseCliArgs(["--backend", "bogus"]);
    expect(parsed.invalidBackend).toBe("bogus");
    const code = await runCli(["--backend", "bogus"]);
    expect(code).toBe(1);
  });

  it("parses --watch and exports --export-pr Markdown cleanly", async () => {
    expect(parseCliArgs(["--watch"]).watch).toBe(true);
    expect(parseCliArgs(["-w", "session.jsonl"]).watch).toBe("session.jsonl");
    const watchNoPath = parseCliArgs(["-w", "fix-bug"]);
    expect(watchNoPath.watch).toBe(true);
    expect(watchNoPath.prompt).toBe("fix-bug");
    expect(await runCli(["--watch", "nonexistent-thryd-watch-file.jsonl"])).toBe(1);
    expect(await runCli(["--export-pr", "pr.md"])).toBe(1);

    const dir = mkdtempSync(join(tmpdir(), "thryd-cli-pr-"));
    try {
      const prOut = join(dir, "pr.md");
      const code = await runCli(["--demo", "--export-pr", prOut, "--redact"]);
      expect(code).toBe(0);
      const prMd = readFileSync(prOut, "utf8");
      expect(prMd).toContain("## Summary");
      expect(prMd).toContain("## Key Decisions (Design Journey)");
      expect(prMd).toContain("src/auth/session.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
