import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentEvent, DEFAULT_CONFIG, TurnGrouper, applyHighlights } from "@thryd/core";
import { describe, expect, it } from "vitest";
import { ScreenBuffer, ThrydApp, parseKeyEvents, sanitizeTerminalText } from "../src/index.js";

const GOLDEN_DIR = join(process.cwd(), "testdata", "golden");
const FIXED_NOW = Date.parse("2026-12-07T10:02:00Z");

function loadSampleApp(opts?: { ascii?: boolean; keepOpen?: boolean }): ThrydApp {
  const grouper = new TurnGrouper({ sessionID: "sample", backend: "claude", model: "claude" });
  const events: AgentEvent[] = [
    {
      type: "UserPrompt",
      turnID: "u1",
      text: "Fix the 401 token refresh race condition in src/auth/session.ts",
      timestamp: "2026-12-07T10:00:00Z",
    },
    {
      type: "Thinking",
      turnID: "u1",
      stepID: "s1",
      text: "Multiple concurrent 401 responses may trigger parallel refreshAccessToken calls. I should inspect src/auth/session.ts first.",
      timestamp: "2026-12-07T10:00:02Z",
    },
    {
      type: "ToolCall",
      turnID: "u1",
      stepID: "t1",
      tool: "Read",
      input: { file_path: "src/auth/session.ts" },
      timestamp: "2026-12-07T10:00:02Z",
    },
    {
      type: "ToolResult",
      turnID: "u1",
      stepID: "t1",
      output:
        "export async function refreshAccessToken() {\n  const res = await fetch('/api/refresh');\n  return res.json();\n}",
      isError: false,
    },
    {
      type: "ToolCall",
      turnID: "u1",
      stepID: "t2",
      tool: "Edit",
      input: {
        file_path: "src/auth/session.ts",
        old_string: "export async function refreshAccessToken() {",
        new_string:
          "let refreshPromise: Promise<Token> | null = null;\nexport async function refreshAccessToken() {\n  if (refreshPromise) return refreshPromise;",
      },
      timestamp: "2026-12-07T10:00:05Z",
    },
    {
      type: "ToolResult",
      turnID: "u1",
      stepID: "t2",
      output: "File updated successfully.",
      isError: false,
    },
    {
      type: "ToolCall",
      turnID: "u1",
      stepID: "t3",
      tool: "Bash",
      input: { command: "npm test -- session.test.ts" },
      timestamp: "2026-12-07T10:00:08Z",
    },
    {
      type: "ToolResult",
      turnID: "u1",
      stepID: "t3",
      output: "PASS src/auth/session.test.ts (14 passed)",
      isError: false,
    },
    {
      type: "AssistantText",
      turnID: "u1",
      text: "Fixed the race condition by adding an in-flight `refreshPromise` lock in `refreshAccessToken()`. Concurrent 401 responses now await the same refresh request, and all 14 auth tests pass.",
      isFinal: true,
      timestamp: "2026-12-07T10:00:12Z",
    },
    {
      type: "TurnCompleted",
      turnID: "u1",
      usage: { inputTokens: 12000, outputTokens: 400, cacheRead: 0 },
      costUSD: 0.08,
      durationMs: 14200,
    },
  ];
  for (const ev of events) grouper.push(ev);
  const session = grouper.getSession();
  applyHighlights(session, DEFAULT_CONFIG.highlights);
  return new ThrydApp({
    initialSession: session,
    noColor: true,
    ascii: opts?.ascii ?? false,
    keepOpen: opts?.keepOpen ?? false,
    readOnly: true,
    gitInfo: { isRepo: true, branch: "main", dirty: true },
    nowMs: FIXED_NOW,
  });
}

function assertGolden(name: string, actual: string): void {
  mkdirSync(GOLDEN_DIR, { recursive: true });
  const filePath = join(GOLDEN_DIR, `${name}.txt`);
  if (!existsSync(filePath) || process.env.UPDATE_GOLDEN === "1") {
    writeFileSync(filePath, actual, "utf8");
  }
  const expected = readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  expect(actual).toBe(expected);
}

describe("@thryd/tui", () => {
  it("parses keys, SGR mouse, and bracketed paste", () => {
    const keys = parseKeyEvents("j\x1b[A\x04\x1b[<64;10;5M\x1b[200~hello world\x1b[201~");
    expect(keys.map((k) => k.key)).toEqual(["j", "up", "d", "mouse", "paste"]);
    expect(keys[2]!.ctrl).toBe(true);
    expect(keys[3]!.mouse?.button).toBe("wheelUp");
    expect(keys[4]!.paste).toBe("hello world");
  });

  it("computes minimal differential ANSI output wrapped in CSI 2026", () => {
    const a = new ScreenBuffer(20, 4);
    a.writeText(0, 0, "hello");
    const b = new ScreenBuffer(20, 4);
    b.writeText(0, 0, "hello");

    const sameDiff = b.diffFrom(a);
    expect(sameDiff).toBe("\x1b[?2026h\x1b[?2026l");

    b.writeText(0, 1, "changed");
    const changedDiff = b.diffFrom(a);
    expect(changedDiff).toContain("\x1b[2;1H");
    expect(changedDiff).not.toContain("\x1b[1;1H");
  });

  it("matches golden snapshot: collapsed state", () => {
    const app = loadSampleApp();
    const text = app.renderToBuffer(80, 22).toPlainText();
    assertGolden("collapsed", text);
    expect(text).toContain("[+] 4 steps");
    expect(text).toContain("[PINNED]");
  });

  it("matches golden snapshot: expanded state", () => {
    const app = loadSampleApp();
    app.renderToBuffer(80, 24);
    // Focus subthread and expand
    app.handleKey({ key: "j", ctrl: false, alt: false, shift: false, raw: "j" });
    app.handleKey({ key: "enter", ctrl: false, alt: false, shift: false, raw: "\r" });
    const text = app.renderToBuffer(80, 24).toPlainText();
    assertGolden("expanded", text);
    expect(text).toContain("[-] 4 steps");
    expect(text).toContain("Thinking:");
    expect(text).toContain("Read src/auth/session.ts");
  });

  it("matches golden snapshot: search hit auto-expands collapsed step", () => {
    const app = loadSampleApp();
    app.renderToBuffer(80, 24);
    for (const ch of "/refreshPromise") {
      app.handleKey({ key: ch, ctrl: false, alt: false, shift: false, raw: ch });
    }
    app.handleKey({ key: "enter", ctrl: false, alt: false, shift: false, raw: "\r" });
    const text = app.renderToBuffer(80, 24).toPlainText();
    assertGolden("search-hit", text);
    expect(text).toContain("[-] 4 steps");
    expect(text).toContain("refreshPromise");
  });

  it("matches golden snapshot: inline approval card", () => {
    const app = new ThrydApp({
      noColor: true,
      gitInfo: { isRepo: true, branch: "main", dirty: false },
      nowMs: FIXED_NOW,
    });
    app.pushEvent({
      type: "SessionStarted",
      sessionID: "live",
      backend: "claude",
      model: "claude-sonnet",
      cwd: "/repo",
    });
    app.pushEvent({
      type: "UserPrompt",
      turnID: "t1",
      text: "Run database migration",
      timestamp: "2026-12-07T10:01:30Z",
    });
    app.pushEvent({
      type: "PermissionAsk",
      turnID: "t1",
      stepID: "p1",
      tool: "Bash",
      input: { command: "npx prisma migrate deploy" },
      requestID: "req-1",
    });
    expect(app.getMode()).toBe("APPROVAL");
    const text = app.renderToBuffer(80, 20).toPlainText();
    assertGolden("approval-card", text);
    expect(text).toContain("APPROVAL REQUIRED: Bash");
    expect(text).toContain("[y] allow once");
  });

  it("matches golden snapshot: narrow width (48 cols) & ascii mode", () => {
    const app = loadSampleApp({ ascii: true });
    const text = app.renderToBuffer(48, 20).toPlainText();
    assertGolden("narrow-width", text);
    expect(text).toContain("+-> [+] 4 steps");
  });

  it("supports permission response, filter, quickfix, picker, and commands", () => {
    const decisions: Array<{ requestID: string; allow: boolean }> = [];
    const app = new ThrydApp({
      noColor: true,
      backend: {
        sendPrompt: () => undefined,
        sendPermissionResponse: (d) => decisions.push(d),
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: FIXED_NOW,
    });
    app.pushEvent({
      type: "UserPrompt",
      turnID: "t1",
      text: "Test permissions",
      timestamp: "2026-12-07T10:01:00Z",
    });
    app.pushEvent({
      type: "PermissionAsk",
      turnID: "t1",
      stepID: "s1",
      tool: "Bash",
      input: { command: "ls" },
      requestID: "r1",
    });
    app.handleKey({ key: "y", ctrl: false, alt: false, shift: false, raw: "y" });
    expect(decisions).toEqual([{ requestID: "r1", allow: true, updatedInput: { command: "ls" } }]);
    expect(app.getMode()).toBe("NORMAL");

    // Quickfix & Help & Filter
    app.executeCommand("copen");
    let text = app.renderToBuffer(80, 22).toPlainText();
    expect(text).toContain("Quickfix");
    app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });

    app.executeCommand("help");
    text = app.renderToBuffer(80, 24).toPlainText();
    expect(text).toContain("thryd Keybindings");
  });

  it("renders a 1,000-turn / 50,000-step session in < 100ms", () => {
    const grouper = new TurnGrouper({ sessionID: "perf-1000", backend: "claude" });
    for (let t = 0; t < 1000; t++) {
      const turnID = `turn-${t}`;
      grouper.push({
        type: "UserPrompt",
        turnID,
        text: `Prompt number ${t} touching src/file_${t % 20}.ts`,
        timestamp: "2026-12-07T10:00:00Z",
      });
      for (let s = 0; s < 50; s++) {
        grouper.push({
          type: "ToolCall",
          turnID,
          stepID: `step-${t}-${s}`,
          tool: s % 2 === 0 ? "Read" : "Edit",
          input: { file_path: `src/file_${s}.ts` },
          timestamp: "2026-12-07T10:00:01Z",
        });
      }
      grouper.push({
        type: "AssistantText",
        turnID,
        text: `Completed turn ${t}.`,
        isFinal: true,
      });
    }

    const session = grouper.getSession();
    const start = performance.now();
    const app = new ThrydApp({
      initialSession: session,
      noColor: true,
      readOnly: true,
      nowMs: FIXED_NOW,
    });
    const buf = app.renderToBuffer(100, 35);
    const elapsed = performance.now() - start;

    expect(buf.toPlainText()).toContain("Thread 1000/1000");
    expect(elapsed).toBeLessThan(100);
  });

  it("auto-expands turns matching auto_expand highlight rules and jumps between highlights with ]h / [h", () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    const failRule = cfg.highlights.find((h) => h.name === "Failures & Errors")!;
    failRule.auto_expand = true;

    const grouper = new TurnGrouper({ sessionID: "hl-test", backend: "claude" });
    // Turn 1: passing test (pinned, stays collapsed)
    grouper.push({
      type: "UserPrompt",
      turnID: "t1",
      text: "Run unit tests",
      timestamp: "2026-12-07T10:00:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t1",
      stepID: "s1",
      tool: "Bash",
      input: { command: "npm test" },
      timestamp: "2026-12-07T10:00:01Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t1",
      stepID: "s1",
      output: "PASS (10 tests)",
      isError: false,
    });
    grouper.push({
      type: "AssistantText",
      turnID: "t1",
      text: "All unit tests pass.",
      isFinal: true,
    });
    grouper.push({
      type: "TurnCompleted",
      turnID: "t1",
      usage: { inputTokens: 10, outputTokens: 5, cacheRead: 0 },
      durationMs: 100,
    });

    // Turn 2: failing test (matches Failures & Errors with auto_expand = true -> stays expanded!)
    grouper.push({
      type: "UserPrompt",
      turnID: "t2",
      text: "Run integration tests",
      timestamp: "2026-12-07T10:01:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t2",
      stepID: "s2",
      tool: "Bash",
      input: { command: "npm test -- int" },
      timestamp: "2026-12-07T10:01:01Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t2",
      stepID: "s2",
      output: "FAIL db.test.ts\nexit 1",
      isError: true,
    });
    grouper.push({
      type: "AssistantText",
      turnID: "t2",
      text: "Integration test failed.",
      isFinal: true,
    });
    grouper.push({
      type: "TurnCompleted",
      turnID: "t2",
      usage: { inputTokens: 10, outputTokens: 5, cacheRead: 0 },
      durationMs: 100,
    });

    const app = new ThrydApp({
      initialSession: grouper.getSession(),
      config: cfg,
      noColor: true,
      readOnly: true,
      nowMs: FIXED_NOW,
    });

    const initialText = app.renderToBuffer(90, 26).toPlainText();
    expect(initialText).toContain("[+] 1 step");
    expect(initialText).toContain("[-] 1 step");

    // Jump through highlights with ]h and [h
    for (const ev of parseKeyEvents("]h")) app.handleKey(ev);
    const afterNext1 = app.renderToBuffer(90, 26).toPlainText();
    expect(afterNext1).toContain("Highlight 1/2");

    for (const ev of parseKeyEvents("]h")) app.handleKey(ev);
    const afterNext2 = app.renderToBuffer(90, 26).toPlainText();
    expect(afterNext2).toContain("Highlight 2/2");

    for (const ev of parseKeyEvents("[h")) app.handleKey(ev);
    const afterPrev = app.renderToBuffer(90, 26).toPlainText();
    expect(afterPrev).toContain("Highlight 1/2");
  });

  it("supports right/left arrows (and l/h) to expand/collapse and auto-enters INSERT on empty live sessions", () => {
    const emptyLive = new ThrydApp({
      noColor: true,
      backend: {
        sendPrompt: () => undefined,
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: FIXED_NOW,
    });
    expect(emptyLive.getMode()).toBe("INSERT");
    const welcome = emptyLive.renderToBuffer(90, 16).toPlainText();
    expect(welcome).toContain("driving claude CLI underneath");
    expect(welcome).toContain("highlighted INSERT bar");

    const app = loadSampleApp();
    app.renderToBuffer(80, 24);
    // Move to [+] subthread and expand with Right arrow
    app.handleKey({ key: "j", ctrl: false, alt: false, shift: false, raw: "j" });
    app.handleKey({ key: "right", ctrl: false, alt: false, shift: false, raw: "\x1b[C" });
    expect(app.renderToBuffer(80, 24).toPlainText()).toContain("[-] 4 steps");

    // Move onto a child step and press Left arrow to collapse parent stage cleanly
    app.handleKey({ key: "j", ctrl: false, alt: false, shift: false, raw: "j" });
    app.handleKey({ key: "left", ctrl: false, alt: false, shift: false, raw: "\x1b[D" });
    expect(app.renderToBuffer(80, 24).toPlainText()).toContain("[+] 4 steps");
  });

  it("sanitizes terminal escape sequences (OSC 52 / CSI / control chars) and expands tabs in ScreenBuffer", () => {
    const evil = "\x1b]52;c;YWJj\x07\x1b[31mhello\t\x00world\x1b[0m";
    expect(sanitizeTerminalText(evil)).toBe("hello  world");

    const buf = new ScreenBuffer(40, 3);
    buf.writeText(0, 0, evil);
    expect(buf.getRowText(0).trimEnd()).toBe("hello  world");
    const ansiOut = buf.diffFrom(null);
    expect(ansiOut).not.toContain("]52;");
    expect(ansiOut).not.toContain("\x00");
  });

  it("never hijacks typing in INSERT when a permission arrives, and queues parallel permission requests", () => {
    const responses: Array<{ requestID: string; allow: boolean }> = [];
    const app = new ThrydApp({
      noColor: true,
      backend: {
        sendPrompt: () => undefined,
        sendPermissionResponse: (d) => responses.push({ requestID: d.requestID, allow: d.allow }),
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: FIXED_NOW,
    });
    // Empty live session starts in INSERT; user begins typing a follow-up prompt
    expect(app.getMode()).toBe("INSERT");
    for (const ev of parseKeyEvents("wait ")) app.handleKey(ev);

    app.pushEvent({
      type: "UserPrompt",
      turnID: "t1",
      text: "Run commands",
      timestamp: "2026-12-07T10:00:00Z",
    });
    app.pushEvent({
      type: "PermissionAsk",
      turnID: "t1",
      stepID: "s1",
      requestID: "req-1",
      tool: "Bash",
      input: { command: "rm -rf build" },
    });
    app.pushEvent({
      type: "PermissionAsk",
      turnID: "t1",
      stepID: "s2",
      requestID: "req-2",
      tool: "Write",
      input: { file_path: "out.txt" },
    });

    // Must stay in INSERT so typing "always" does NOT approve Bash for the session!
    expect(app.getMode()).toBe("INSERT");
    for (const ev of parseKeyEvents("always")) app.handleKey(ev);
    expect(responses).toHaveLength(0);

    // Pressing Esc exits INSERT straight into APPROVAL for req-1
    app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });
    expect(app.getMode()).toBe("APPROVAL");

    // Stray keys like 'u' (undo) are swallowed in APPROVAL mode
    app.handleKey({ key: "u", ctrl: false, alt: false, shift: false, raw: "u" });
    expect(app.getMode()).toBe("APPROVAL");
    expect(responses).toHaveLength(0);

    // Deny req-1 -> automatically advances to queued req-2
    app.handleKey({ key: "n", ctrl: false, alt: false, shift: false, raw: "n" });
    expect(responses).toEqual([{ requestID: "req-1", allow: false }]);
    expect(app.getMode()).toBe("APPROVAL");

    // Allow req-2 -> returns to NORMAL
    app.handleKey({ key: "y", ctrl: false, alt: false, shift: false, raw: "y" });
    expect(responses).toEqual([
      { requestID: "req-1", allow: false },
      { requestID: "req-2", allow: true },
    ]);
    expect(app.getMode()).toBe("NORMAL");
  });

  it("enforces [[permissions]] policies, opens Quick-Peek file preview (p), and renders actionable Session Insights (Alt+I)", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "thryd-tui-prefs-"));
    const tempCfgPath = join(tmpDir, "config.toml");
    try {
      const cfg = structuredClone(DEFAULT_CONFIG);
      cfg.permissions = [
        { name: "Allow tests", action: "allow", match_tool: "Bash", pattern: "^npm test$" },
        {
          name: "Block force push",
          action: "deny",
          match_tool: "Bash",
          pattern: "git push --force",
        },
      ];
      const responses: Array<{ requestID: string; allow: boolean }> = [];
      const app = new ThrydApp({
        initialSession: {
          sessionID: "tui-v02",
          backend: "claude",
          model: "claude-sonnet-4-6",
          cwd: tmpDir,
          turns: [],
          totalUsage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
          totalCostUSD: 0,
        },
        config: cfg,
        configPath: tempCfgPath,
        noColor: true,
        backend: {
          sendPrompt: () => undefined,
          sendPermissionResponse: (d) => responses.push({ requestID: d.requestID, allow: d.allow }),
          interrupt: () => undefined,
          close: () => undefined,
        },
        nowMs: FIXED_NOW,
      });

      app.pushEvent({
        type: "UserPrompt",
        turnID: "t1",
        text: "Edit src/auth/session.ts and run tests",
        timestamp: "2026-12-10T10:00:00Z",
      });
      app.pushEvent({
        type: "ToolCall",
        turnID: "t1",
        stepID: "s1",
        tool: "Read",
        input: { file_path: "src/auth/session.ts" },
      });
      app.pushEvent({
        type: "ToolResult",
        turnID: "t1",
        stepID: "s1",
        output: "export function refresh() { return true; }",
        isError: false,
      });
      // Auto-allowed by [[permissions]]
      app.pushEvent({
        type: "PermissionAsk",
        turnID: "t1",
        stepID: "s2",
        requestID: "req-allow",
        tool: "Bash",
        input: { command: "npm test" },
      });
      // Auto-denied by [[permissions]]
      app.pushEvent({
        type: "PermissionAsk",
        turnID: "t1",
        stepID: "s3",
        requestID: "req-deny",
        tool: "Bash",
        input: { command: "git push --force" },
      });
      expect(responses).toEqual([
        { requestID: "req-allow", allow: true },
        { requestID: "req-deny", allow: false },
      ]);

      // Quick-Peek file viewer (p) falls back cleanly to transcript content & closes on Esc
      app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });
      app.renderToBuffer(90, 24);
      app.handleKey({ key: "p", ctrl: false, alt: false, shift: false, raw: "p" });
      const peekScreen = app.renderToBuffer(90, 24).toPlainText();
      expect(peekScreen).toContain("Peek: src/auth/session.ts");
      expect(peekScreen).toContain("export function refresh()");
      app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });

      // Quick-Peek detects binary files cleanly without rendering garbage
      const binFile = join(tmpDir, "logo.bin");
      writeFileSync(binFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
      app.executeCommand("peek logo.bin");
      const binScreen = app.renderToBuffer(90, 24).toPlainText();
      expect(binScreen).toContain("Binary file detected");
      app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });

      // Quick-Peek caps huge files at 256 KB
      const bigFile = join(tmpDir, "huge.log");
      writeFileSync(bigFile, "log line\n".repeat(40_000), "utf8");
      app.executeCommand("peek huge.log");
      const bigScreen = app.renderToBuffer(90, 24).toPlainText();
      expect(bigScreen).toContain("Peek: huge.log");
      app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });

      // Quick-Peek blocks path traversal outside the workspace root
      app.executeCommand("peek ../outside-secret.txt");
      const outsideScreen = app.renderToBuffer(90, 24).toPlainText();
      expect(outsideScreen).not.toContain("Peek: ../outside-secret.txt");

      // Session Insights overlay (Alt+I) opens cleanly
      app.handleKey({ key: "i", ctrl: false, alt: true, shift: false, raw: "\x1bi" });
      const insightsScreen = app.renderToBuffer(100, 24).toPlainText();
      expect(insightsScreen).toContain("SESSION INSIGHTS");
      app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });

      // Human-friendly Preferences View (Alt+P) cycles categories cleanly into isolated temp config.toml
      app.handleKey({ key: "p", ctrl: false, alt: true, shift: false, raw: "\x1bp" });
      const prefsBefore = app.renderToBuffer(100, 24).toPlainText();
      expect(prefsBefore).toContain("PREFERENCES");
      expect(prefsBefore).toContain("Read-only inspection");
      expect(prefsBefore).toContain("ASK ME");
      app.handleKey({ key: "enter", ctrl: false, alt: false, shift: false, raw: "\r" });
      const prefsAfter = app.renderToBuffer(100, 24).toPlainText();
      expect(prefsAfter).toContain("AUTO-ALLOW");
      expect(existsSync(tempCfgPath)).toBe(true);
      app.handleKey({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });

      // Per-turn token outlier badge surfaces on turns exceeding 35k input tokens
      app.pushEvent({
        type: "TurnCompleted",
        turnID: "t1",
        usage: { inputTokens: 48_000, outputTokens: 500, cacheRead: 0 },
        durationMs: 1500,
      });
      const outlierScreen = app.renderToBuffer(100, 24).toPlainText();
      expect(outlierScreen).toContain("48k tok");
    } finally {
      try {
        rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Ignore transient Windows handle lock on temp dir cleanup
      }
    }
  });
});
