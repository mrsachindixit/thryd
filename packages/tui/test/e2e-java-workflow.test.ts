import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, parseConfigToml } from "@thryd/core";
import { describe, expect, it } from "vitest";
import { ThrydApp, parseKeyEvents } from "../src/index.js";

function typeKeys(app: ThrydApp, seq: string): void {
  for (const ev of parseKeyEvents(seq)) {
    app.handleKey(ev);
  }
}

describe("End-to-end Java Hello World workflow, custom highlights, prompt bar & /commands", () => {
  const JAVA_WATCHLIST_TOML = `
[ui]
auto_collapse = true
show_line_numbers = true
theme = "catppuccin-mocha"

[[highlights]]
name = "Java Source Files"
match_tool = "Write|Edit"
pattern = "HelloWorld\\\\.java"
color = "yellow"
pin_when_collapsed = true

[[highlights]]
name = "Java Build & Run"
match_tool = "Bash"
pattern = "(javac|java\\\\s+)"
color = "green"
pin_when_collapsed = true

[[highlights]]
name = "Java Compile Errors"
match_tool = "Bash"
match_output = true
pattern = "(error:|Exception|exit [1-9])"
color = "red"
pin_when_collapsed = true
auto_expand = true
bell = true
`;

  it("renders a distinctly highlighted INSERT prompt bar on empty live sessions", () => {
    const prevColorTerm = process.env.COLORTERM;
    const prevNoColor = process.env.NO_COLOR;
    process.env.COLORTERM = "truecolor";
    process.env.NO_COLOR = "";

    try {
      const app = new ThrydApp({
        config: structuredClone(DEFAULT_CONFIG),
        noColor: false,
        backend: {
          sendPrompt: () => undefined,
          interrupt: () => undefined,
          close: () => undefined,
        },
        nowMs: Date.parse("2026-12-09T09:00:00Z"),
      });

      expect(app.getMode()).toBe("INSERT");
      const buf = app.renderToBuffer(96, 20);
      const plain = buf.toPlainText();
      expect(plain).toContain("INSERT");
      expect(plain).toContain("▸");
      expect(plain).toContain("█");
      expect(plain).toContain("Type a prompt, or / for commands");
      expect(plain).toContain("[Ctrl+D] quit");

      // Verify the prompt row uses its own distinct teal-indigo inputBg (different from canvas AND selectedBg!)
      const promptY = 20 - 2;
      const pillCell = buf.getCell(3, promptY);
      const barCell = buf.getCell(20, promptY);
      const canvasCell = buf.getCell(20, 3);
      expect(pillCell?.styleKey).toContain("\x1b[7m"); // inverted emerald INSERT pill
      expect(barCell?.styleKey).toContain("\x1b[48;2;20;42;56m"); // distinct deep teal inputBg
      expect(barCell?.styleKey).not.toBe(canvasCell?.styleKey);

      // Verify Esc docks the prompt bar cleanly in NORMAL mode with visible quit hint & Tab jump
      typeKeys(app, "\x1b");
      const normalText = app.renderToBuffer(96, 20).toPlainText();
      expect(normalText).toContain("Press Tab or i (or click here) to type a prompt");
      expect(normalText).toContain("[Alt+Q] quit");

      // Verify Tab cleanly toggles focus between Chat (NORMAL) and Prompt (INSERT)
      typeKeys(app, "\t");
      expect(app.getMode()).toBe("INSERT");
      typeKeys(app, "\t");
      expect(app.getMode()).toBe("NORMAL");

      // Verify cursor movement (←/→/Home/End/Ctrl+W) & safe Ctrl+C clearing inside INSERT mode
      typeKeys(app, "ihello wrold");
      typeKeys(app, "\x1b[D\x1b[D\x1b[D\x7f\x1b[Cor"); // fix typo via arrows -> "hello world"
      typeKeys(app, "\x03"); // 1st Ctrl+C clears unsent text instead of quitting!
      expect(app.getMode()).toBe("INSERT");
      expect(app.renderToBuffer(96, 20).toPlainText()).toContain("Cleared input");

      // Verify long multi-sentence prompt auto-expands vertically across multiple wrapped lines
      // instead of horizontally clipping sentence 1, AND shows Draft preview when docked!
      const longPrompt =
        "Please create a HelloWorld.java class with a clean main method, compile it using javac, and verify the output prints correctly across multiple lines.";
      typeKeys(app, longPrompt);
      const expandedBuf = app.renderToBuffer(80, 22);
      const expandedText = expandedBuf.toPlainText();
      expect(expandedText).toContain("Please create a HelloWorld.java");
      expect(expandedText).toContain("across multiple lines.");
      // Count rows painted with inputBg -> must be >= 2 rows (auto-expanded!)
      let inputBgRows = 0;
      for (let y = 0; y < 22; y++) {
        if (expandedBuf.getCell(20, y)?.styleKey.includes("\x1b[48;2;20;42;56m")) {
          inputBgRows++;
        }
      }
      expect(inputBgRows).toBeGreaterThanOrEqual(2);

      // Switching to NORMAL preserves the unsent draft visibly
      typeKeys(app, "\x1b");
      expect(app.renderToBuffer(80, 22).toPlainText()).toContain('Draft: "Please create');
    } finally {
      process.env.COLORTERM = prevColorTerm;
      process.env.NO_COLOR = prevNoColor;
    }
  });

  it("facilitates full HelloWorld.java create/compile/run with custom highlights, navigation, search, quickfix, marks & export", () => {
    const config = parseConfigToml(JAVA_WATCHLIST_TOML);
    const sentPrompts: string[] = [];
    const permissionDecisions: Array<{ requestID: string; allow: boolean }> = [];

    const app = new ThrydApp({
      config,
      noColor: true,
      readOnly: false,
      gitInfo: { isRepo: true, branch: "feat/java-hello", dirty: true },
      backend: {
        sendPrompt: (text) => sentPrompts.push(text),
        sendPermissionResponse: (d) => permissionDecisions.push(d),
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: Date.parse("2026-12-09T09:05:00Z"),
    });

    // 1. Live session starts directly in INSERT mode — type prompt & press Enter
    expect(app.getMode()).toBe("INSERT");
    typeKeys(app, "Create HelloWorld.java, compile it with javac, and run it\r");
    expect(sentPrompts).toEqual(["Create HelloWorld.java, compile it with javac, and run it"]);
    expect(app.getMode()).toBe("NORMAL");

    // 2. Backend streams Turn 1: thinking, Write HelloWorld.java, PermissionAsk, Bash javac/java, final reply
    app.pushEvent({
      type: "SessionStarted",
      sessionID: "java-demo",
      backend: "claude",
      model: "claude-sonnet",
      cwd: "/workspace/java-demo",
    });
    app.pushEvent({
      type: "UserPrompt",
      turnID: "turn-1",
      text: "Create HelloWorld.java, compile it with javac, and run it",
      timestamp: "2026-12-09T09:00:00Z",
    });
    app.pushEvent({
      type: "Thinking",
      turnID: "turn-1",
      stepID: "step-think-1",
      text: "I will create src/HelloWorld.java, compile with javac, and run java HelloWorld.",
      timestamp: "2026-12-09T09:00:01Z",
    });
    app.pushEvent({
      type: "ToolCall",
      turnID: "turn-1",
      stepID: "step-write-1",
      tool: "Write",
      input: {
        file_path: "src/HelloWorld.java",
        content:
          'public class HelloWorld {\n  public static void main(String[] args) {\n    System.out.println("Hello, World!");\n  }\n}\n',
      },
      timestamp: "2026-12-09T09:00:02Z",
    });
    app.pushEvent({
      type: "ToolResult",
      turnID: "turn-1",
      stepID: "step-write-1",
      output: "Created src/HelloWorld.java",
      isError: false,
    });

    // Inline permission approval card for running javac/java
    app.pushEvent({
      type: "PermissionAsk",
      turnID: "turn-1",
      stepID: "perm-javac",
      tool: "Bash",
      input: { command: "javac src/HelloWorld.java && java -cp src HelloWorld" },
      requestID: "req-javac-1",
    });
    expect(app.getMode()).toBe("APPROVAL");
    expect(app.renderToBuffer(96, 24).toPlainText()).toContain("APPROVAL REQUIRED: Bash");

    // Approve once with 'y' (passes updatedInput for Claude --permission-prompt-tool stdio)
    typeKeys(app, "y");
    expect(permissionDecisions).toEqual([
      {
        requestID: "req-javac-1",
        allow: true,
        updatedInput: { command: "javac src/HelloWorld.java && java -cp src HelloWorld" },
      },
    ]);
    expect(app.getMode()).toBe("NORMAL");

    app.pushEvent({
      type: "ToolCall",
      turnID: "turn-1",
      stepID: "step-bash-1",
      tool: "Bash",
      input: { command: "javac src/HelloWorld.java && java -cp src HelloWorld" },
      timestamp: "2026-12-09T09:00:04Z",
    });
    app.pushEvent({
      type: "ToolResult",
      turnID: "turn-1",
      stepID: "step-bash-1",
      output: "Hello, World!",
      isError: false,
      exitCode: 0,
    });
    app.pushEvent({
      type: "AssistantText",
      turnID: "turn-1",
      text: "Created `src/HelloWorld.java`, compiled it with `javac`, and ran it — printed `Hello, World!`.",
      isFinal: true,
      timestamp: "2026-12-09T09:00:06Z",
    });
    app.pushEvent({
      type: "TurnCompleted",
      turnID: "turn-1",
      usage: { inputTokens: 600, outputTokens: 120, cacheRead: 200 },
      costUSD: 0.01,
      durationMs: 6000,
    });

    // 3. Verify Turn 1 auto-collapsed AND custom Java watchlist rules pinned BOTH steps above the fold!
    const turn1View = app.renderToBuffer(100, 26).toPlainText();
    expect(turn1View).toContain("[+] 3 steps");
    expect(turn1View).toContain("★ Write src/HelloWorld.java");
    expect(turn1View).toContain("★ Bash: javac src/HelloWorld.java && java -cp src HelloWorld");
    expect(turn1View).toContain("[PINNED]");

    // 4. Test arrow-key expand/collapse (→ and ←)
    typeKeys(app, "gg"); // focus Turn 1
    typeKeys(app, "\x1b[C"); // Right arrow expands Turn 1
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("[-] 3 steps");
    typeKeys(app, "\x1b[D"); // Left arrow collapses Turn 1 back
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("[+] 3 steps");

    // 5. Jump through custom highlights using ]h and inspect pinned output drawer with Enter!
    typeKeys(app, "]h");
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("Highlight 1/2: Java Source Files");
    typeKeys(app, "]h");
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("Highlight 2/2: Java Build & Run");
    typeKeys(app, "\r"); // Enter on pinned Bash row opens detail drawer showing "Hello, World!"
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("Hello, World!");
    typeKeys(app, "\x1b"); // Esc closes drawer

    // 6. Deep regex search inside collapsed output finds "Hello, World!" and auto-expands
    typeKeys(app, "/Hello, World!\r");
    const searchView = app.renderToBuffer(100, 26).toPlainText();
    expect(searchView).toContain("Match 1/");
    expect(searchView).toContain("[-] 3 steps");

    // 7. Turn 2 triggers a compile error -> rule has auto_expand = true -> Turn 2 stays expanded!
    app.pushEvent({
      type: "UserPrompt",
      turnID: "turn-2",
      text: "Add a greeting helper method",
      timestamp: "2026-12-09T09:02:00Z",
    });
    app.pushEvent({
      type: "ToolCall",
      turnID: "turn-2",
      stepID: "step-bash-2",
      tool: "Bash",
      input: { command: "javac src/HelloWorld.java" },
      timestamp: "2026-12-09T09:02:02Z",
    });
    app.pushEvent({
      type: "ToolResult",
      turnID: "turn-2",
      stepID: "step-bash-2",
      output: "src/HelloWorld.java:4: error: ';' expected\nexit 1",
      isError: true,
      exitCode: 1,
    });
    app.pushEvent({
      type: "AssistantText",
      turnID: "turn-2",
      text: "Caught a missing semicolon in `HelloWorld.java`.",
      isFinal: true,
    });
    app.pushEvent({
      type: "TurnCompleted",
      turnID: "turn-2",
      usage: { inputTokens: 300, outputTokens: 80, cacheRead: 0 },
      durationMs: 2000,
    });

    // While scrolled up on Turn 1 from search, new Turn 2 activity shows the follow indicator;
    // pressing G jumps to Turn 2 (resuming follow mode), where Java Compile Errors auto-expanded it!
    expect(app.renderToBuffer(100, 28).toPlainText()).toContain("▼ new activity");
    typeKeys(app, "G");
    const turn2View = app.renderToBuffer(100, 28).toPlainText();
    expect(turn2View).toContain("[-] 1 step"); // Auto-expanded by Java Compile Errors rule!

    // 8. Quickfix drawer (:copen) indexes both src/HelloWorld.java AND the compile error
    app.executeCommand("copen");
    const qfView = app.renderToBuffer(100, 26).toPlainText();
    expect(qfView).toContain("Quickfix");
    expect(qfView).toContain("src/HelloWorld.java");
    typeKeys(app, "\x1b");

    // 9. Persistent Vim mark + :filter + Markdown/HTML export
    typeKeys(app, "ma");
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("Mark 'a' set");

    app.executeCommand("filter semicolon");
    expect(app.renderToBuffer(100, 26).toPlainText()).toContain("filter: semicolon");
    app.executeCommand("filter");

    const dir = mkdtempSync(join(tmpdir(), "thryd-java-e2e-"));
    try {
      const mdPath = join(dir, "hello-java.md");
      app.executeCommand(`w ${mdPath}`);
      const md = readFileSync(mdPath, "utf8");
      expect(md).toContain("HelloWorld.java");
      expect(md).toContain("<details>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("shows live /command autocomplete popup and keeps /thryd-* separate from native CLI /commands", () => {
    const sentPrompts: string[] = [];
    const app = new ThrydApp({
      config: structuredClone(DEFAULT_CONFIG),
      noColor: true,
      readOnly: false,
      backend: {
        sendPrompt: (text) => sentPrompts.push(text),
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: Date.parse("2026-12-09T09:10:00Z"),
    });

    // Simulate Claude system/init reporting custom slash commands
    app.pushEvent({
      type: "SessionStarted",
      sessionID: "claude-live",
      backend: "claude",
      model: "claude-sonnet",
      cwd: "/repo",
      slashCommands: ["/compact", "/review", "/deploy-check"],
    });

    // 1. Typing `/` in INSERT mode pops up live autocomplete menu listing Claude & /thryd-* commands
    typeKeys(app, "/");
    const menuView = app.renderToBuffer(96, 24).toPlainText();
    expect(menuView).toContain("Slash commands");
    expect(menuView).toContain("/compact");
    expect(menuView).toContain("/deploy-check");

    // 2. Typing `/thryd-help` runs local thryd help overlay without spending tokens
    typeKeys(app, "thryd-help\r");
    expect(sentPrompts).toHaveLength(0);
    expect(app.renderToBuffer(96, 24).toPlainText()).toContain("thryd Keybindings");
    typeKeys(app, "\x1b");

    // 3. `/thryd-theme nord` switches theme locally without calling backend
    typeKeys(app, "i/thryd-theme nord\r");
    expect(sentPrompts).toHaveLength(0);
    expect(app.renderToBuffer(96, 24).toPlainText()).toContain("Theme: nord");

    // 4. `/login` warns user clearly to run host CLI directly once (never sent to LLM)
    typeKeys(app, "i/login\r");
    expect(sentPrompts).toHaveLength(0);
    expect(app.renderToBuffer(96, 24).toPlainText()).toContain(
      "Run 'claude' directly once for /login",
    );

    // 5. Native CLI commands (`/help`, `/compact`, `/deploy-check`) pass straight through!
    typeKeys(app, "i/help\r");
    typeKeys(app, "i/compact\r");
    typeKeys(app, "i/deploy-check\r");
    expect(sentPrompts).toEqual(["/help", "/compact", "/deploy-check"]);
  });

  it("supports Top Menu Bar (Sessions, Commands, Tools, View, Help, Quit) via Alt shortcuts and mouse clicks", async () => {
    const sentPrompts: string[] = [];
    const nativeHandoffs: Array<{ backend: string; cmd?: string }> = [];
    let quitCalled = false;
    let switchedToId = "";
    let newSessionCalled = false;
    let switchedBackend = "";

    const app = new ThrydApp({
      config: structuredClone(DEFAULT_CONFIG),
      noColor: true,
      readOnly: false,
      availableBackends: ["claude", "agy", "opencode"],
      workspaceFiles: ["src/HelloWorld.java", "src/auth/session.ts", "README.md"],
      availableSessions: [
        {
          sessionID: "sess-claude-1",
          backend: "claude",
          cwd: "/workspace",
          filePath: "/tmp/claude-1.jsonl",
          title: "Refactor auth middleware",
          updatedAt: Date.parse("2026-12-09T09:00:00Z"),
        },
        {
          sessionID: "sess-agy-2",
          backend: "agy",
          cwd: "/workspace",
          filePath: "/tmp/agy-2.jsonl",
          title: "Fix Spring Boot startup",
          updatedAt: Date.parse("2026-12-09T08:30:00Z"),
        },
      ],
      onNewSession: async () => {
        newSessionCalled = true;
        return {
          sessionID: "sess-new-1",
          backend: "claude",
          model: "claude-sonnet",
          cwd: "/workspace",
          turns: [],
          totalUsage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
          totalCostUSD: 0,
        };
      },
      onSwitchSession: async (sess) => {
        switchedToId = sess.sessionID;
        return {
          sessionID: sess.sessionID,
          backend: sess.backend as "claude" | "agy",
          model: "claude-sonnet",
          cwd: sess.cwd,
          turns: [],
          totalUsage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
          totalCostUSD: 0,
        };
      },
      onSwitchBackend: async (next) => {
        switchedBackend = next;
        return {
          session: {
            sessionID: `new-${next}`,
            backend: next,
            model: next,
            cwd: "/workspace",
            turns: [],
            totalUsage: { inputTokens: 0, outputTokens: 0, cacheRead: 0 },
            totalCostUSD: 0,
          },
          backend: {
            sendPrompt: (text) => sentPrompts.push(text),
            interrupt: () => undefined,
            close: () => undefined,
          },
        };
      },
      onOpenNativeCli: (backend, cmd) => nativeHandoffs.push({ backend, cmd }),
      onQuit: () => {
        quitCalled = true;
      },
      backend: {
        sendPrompt: (text) => sentPrompts.push(text),
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: Date.parse("2026-12-09T09:15:00Z"),
    });

    app.pushEvent({
      type: "SessionStarted",
      sessionID: "live-menu",
      backend: "claude",
      model: "claude-sonnet",
      cwd: "/workspace",
    });

    // 1. Top menu bar renders at row y = 1 with active CLI session count & all everyday menus (including Journey!)
    const baseText = app.renderToBuffer(114, 24).toPlainText();
    const row1 = baseText.split("\n")[1] ?? "";
    expect(row1).toContain("Sessions (1)");
    expect(row1).toContain("Journey");
    expect(row1).toContain("Search");
    expect(row1).toContain("★ Highlights");
    expect(row1).toContain("Commands▾");
    expect(row1).toContain("Mode▾");
    expect(row1).toContain("Tools▾");
    expect(row1).toContain("View▾");
    expect(row1).toContain("Help");
    expect(row1).toContain("Quit");

    // 2. Alt+S opens same-backend Sessions Picker (+ New claude session + Refactor auth middleware, no agy clutter!)
    typeKeys(app, "\x1bs");
    const claudeOnlyView = app.renderToBuffer(106, 24).toPlainText();
    expect(claudeOnlyView).toContain("claude Sessions (1)");
    expect(claudeOnlyView).toContain("+ New claude session");
    expect(claudeOnlyView).toContain("Refactor auth middleware");
    expect(claudeOnlyView).not.toContain("Fix Spring Boot startup");
    const newRowIdx = claudeOnlyView.split("\n").findIndex((l) => l.includes("+ New claude"));
    const newCol = claudeOnlyView.split("\n")[newRowIdx]!.indexOf("+ New") + 2;
    typeKeys(app, `\x1b[<0;${newCol};${newRowIdx + 1}M`);
    await Promise.resolve();
    expect(newSessionCalled).toBe(true);

    // Re-open Sessions and click the existing claude session with mouse to resume it live
    typeKeys(app, "\x1bs");
    const sessView2 = app.renderToBuffer(106, 24).toPlainText();
    const claudeRowIdx = sessView2.split("\n").findIndex((l) => l.includes("Refactor auth"));
    const claudeCol = sessView2.split("\n")[claudeRowIdx]!.indexOf("Refactor") + 2;
    typeKeys(app, `\x1b[<0;${claudeCol};${claudeRowIdx + 1}M`);
    await Promise.resolve();
    expect(switchedToId).toBe("sess-claude-1");

    // 3. Alt+C opens Commands dropdown showing /usage and clicking dispatches to backend
    typeKeys(app, "\x1bc");
    const cmdView = app.renderToBuffer(106, 24).toPlainText();
    expect(cmdView).toContain("claude Commands");
    expect(cmdView).toContain("/usage");
    const lines = cmdView.split("\n");
    const usageLineIdx = lines.findIndex((l) => l.includes("/usage"));
    expect(usageLineIdx).toBeGreaterThan(2);
    const usageCol = lines[usageLineIdx]!.indexOf("/usage") + 1;
    const usageRow = usageLineIdx + 1;
    typeKeys(app, `\x1b[<0;${usageCol};${usageRow}M`);
    expect(sentPrompts).toContain("/usage");

    // 4. Alt+T opens Tools dropdown, Right arrow cycles to View dropdown (showing Switch CLI -> agy!)
    typeKeys(app, "\x1bt");
    expect(app.renderToBuffer(106, 24).toPlainText()).toContain("Copy focused reply / output");
    typeKeys(app, "\x1b[C"); // Right arrow -> View dropdown
    const viewMenu = app.renderToBuffer(106, 24).toPlainText();
    expect(viewMenu).toContain("View & Themes");
    expect(viewMenu).toContain("Switch CLI -> agy");
    typeKeys(app, "\r"); // Switch CLI -> agy
    await Promise.resolve();
    expect(switchedBackend).toBe("agy");
    expect(app.getSession().backend).toBe("agy");

    // 5. Typing /plugin triggers seamless native CLI hand-off (without spending tokens)
    typeKeys(app, "/plugin\r");
    expect(nativeHandoffs).toEqual([{ backend: "agy", cmd: "/plugin" }]);

    // 6. Typing @Hello in INSERT mode pops up @ Files workspace autocomplete and Tab inserts it cleanly!
    typeKeys(app, "iExplain @Hello");
    const atView = app.renderToBuffer(106, 24).toPlainText();
    expect(atView).toContain("@ Files");
    expect(atView).toContain("@src/HelloWorld.java");
    typeKeys(app, "\t"); // Tab inserts "@src/HelloWorld.java " without submitting!
    expect(app.getMode()).toBe("INSERT");
    expect(app.renderToBuffer(106, 24).toPlainText()).toContain("Explain @src/HelloWorld.java");
    typeKeys(app, "\x1b");

    // 7. Clicking "Help" on row y = 1 (1-based row 2) toggles Help overlay
    app.renderToBuffer(114, 24);
    const helpCol = row1.indexOf("Help") + 2;
    typeKeys(app, `\x1b[<0;${helpCol};2M`);
    expect(app.renderToBuffer(114, 24).toPlainText()).toContain("Everyday & Visual Controls");
    typeKeys(app, "\x1b");

    // 8. Clicking "Quit" on row y = 1 (1-based row 2) quits cleanly
    const quitCol = row1.indexOf("Quit") + 2;
    typeKeys(app, `\x1b[<0;${quitCol};2M`);
    expect(quitCalled).toBe(true);
  });

  it("supports interactive ★ Highlights manager, Permission Mode switcher, collapsible @agent replies, scrollbar, Ctrl+F & q quit", () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-ux-"));
    const cfgPath = join(dir, "config.toml");
    const modeChanges: string[] = [];
    let quitCalled = false;

    try {
      const app = new ThrydApp({
        config: structuredClone(DEFAULT_CONFIG),
        configPath: cfgPath,
        noColor: true,
        readOnly: false,
        onQuit: () => {
          quitCalled = true;
        },
        backend: {
          sendPrompt: () => undefined,
          setPermissionMode: (m) => modeChanges.push(m),
          interrupt: () => undefined,
          close: () => undefined,
        },
        nowMs: Date.parse("2026-12-09T09:30:00Z"),
      });

      app.pushEvent({
        type: "SessionStarted",
        sessionID: "ux-live",
        backend: "claude",
        model: "claude-sonnet",
        cwd: "/workspace",
      });
      app.pushEvent({
        type: "UserPrompt",
        turnID: "t1",
        text: "Explain permissions in detail",
        timestamp: "2026-12-09T09:29:00Z",
      });
      const longReply = Array.from(
        { length: 22 },
        (_, i) => `Line ${i + 1}: Claude permission explanation detail for HelloWorld.java.`,
      ).join("\n");
      app.pushEvent({
        type: "AssistantText",
        turnID: "t1",
        text: longReply,
        isFinal: true,
      });
      app.pushEvent({
        type: "TurnCompleted",
        turnID: "t1",
        usage: { inputTokens: 200, outputTokens: 250, cacheRead: 0 },
        durationMs: 1200,
      });

      // Exit INSERT mode cleanly
      typeKeys(app, "\x1b");

      // 1. Long reply overflows 18-row viewport -> interactive right-edge scrollbar (▲ / █ / ▼) appears!
      const scrolledText = app.renderToBuffer(96, 18).toPlainText();
      expect(scrolledText).toContain("▲");
      expect(scrolledText).toContain("▼");
      expect(scrolledText).toContain("█");

      // 2. Collapse Claude's long reply directly with ← / Enter on @claude!
      typeKeys(app, "gg"); // focus @you
      typeKeys(app, "j"); // focus @claude reply
      typeKeys(app, "\x1b[D"); // Left arrow collapses reply!
      const foldedReply = app.renderToBuffer(96, 18).toPlainText();
      expect(foldedReply).toContain("[+] @claude");
      expect(foldedReply).toContain("(22 lines)");
      typeKeys(app, "\x1b[C"); // Right arrow expands reply back!
      expect(app.renderToBuffer(96, 18).toPlainText()).toContain("Line 1: Claude permission");

      // 3. Ctrl+F opens Search immediately
      typeKeys(app, "\x06");
      expect(app.getMode()).toBe("SEARCH");
      typeKeys(app, "\x1b");

      // 4. Interactive ★ Highlights manager (Alt+L -> add rule -> saved to config.toml!)
      typeKeys(app, "\x1bl");
      expect(app.renderToBuffer(96, 22).toPlainText()).toContain("★ Watchlist Highlights");
      typeKeys(app, "aHelloWorld\rJava Hello\r\r");
      expect(readFileSync(cfgPath, "utf8")).toContain('name = "Java Hello"');
      expect(readFileSync(cfgPath, "utf8")).toContain('pattern = "HelloWorld"');
      typeKeys(app, "\x1b");

      // 5. Permission Mode dropdown (Alt+M -> select Auto-accept file writes & edits)
      typeKeys(app, "\x1bm");
      const modeView = app.renderToBuffer(96, 22).toPlainText();
      expect(modeView).toContain("Permission Mode [default]");
      expect(modeView).toContain("Auto-accept file writes & edits");
      typeKeys(app, "\x1b[B\r"); // Down + Enter -> acceptEdits
      expect(modeChanges).toEqual(["acceptEdits"]);

      // 6. Bare 'q' in a live session does NOT accidentally quit — shows clear exit hint instead;
      //    explicit '/q' in view (NORMAL) mode quits cleanly!
      typeKeys(app, "q");
      expect(quitCalled).toBe(false);
      expect(app.renderToBuffer(96, 22).toPlainText()).toContain("/q");
      typeKeys(app, "/q\r");
      expect(quitCalled).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("tints inline code spans and fenced code blocks inside @agent replies", () => {
    const prevColorTerm = process.env.COLORTERM;
    const prevNoColor = process.env.NO_COLOR;
    process.env.COLORTERM = "truecolor";
    process.env.NO_COLOR = "";

    try {
      const app = new ThrydApp({
        config: structuredClone(DEFAULT_CONFIG),
        noColor: false,
        readOnly: true,
        nowMs: Date.parse("2026-12-09T09:20:00Z"),
      });

      app.pushEvent({
        type: "SessionStarted",
        sessionID: "code-tint",
        backend: "claude",
        model: "claude-sonnet",
        cwd: "/workspace",
      });
      app.pushEvent({
        type: "UserPrompt",
        turnID: "t1",
        text: "Show a tiny Java snippet",
        timestamp: "2026-12-09T09:19:00Z",
      });
      app.pushEvent({
        type: "AssistantText",
        turnID: "t1",
        text: "Run `javac Main.java`:\n```java\nSystem.out.println(42);\n```",
        isFinal: true,
      });
      app.pushEvent({
        type: "TurnCompleted",
        turnID: "t1",
        usage: { inputTokens: 100, outputTokens: 40, cacheRead: 0 },
        durationMs: 1000,
      });

      const buf = app.renderToBuffer(90, 20);
      const lines = buf.toPlainText().split("\n");
      const inlineRow = lines.findIndex((l) => l.includes("`javac Main.java`"));
      const codeRow = lines.findIndex((l) => l.includes("System.out.println(42);"));
      expect(inlineRow).toBeGreaterThan(0);
      expect(codeRow).toBeGreaterThan(inlineRow);

      const plainCell = buf.getCell(lines[inlineRow]!.indexOf("Run"), inlineRow);
      const inlineCodeCell = buf.getCell(lines[inlineRow]!.indexOf("javac"), inlineRow);
      const fencedCodeCell = buf.getCell(lines[codeRow]!.indexOf("System"), codeRow);

      // Both inline code and fenced code use diffHunk tinting (different fg from normal prose)
      expect(inlineCodeCell?.styleKey).not.toBe(plainCell?.styleKey);
      expect(fencedCodeCell?.styleKey).not.toBe(plainCell?.styleKey);
    } finally {
      process.env.COLORTERM = prevColorTerm;
      process.env.NO_COLOR = prevNoColor;
    }
  });

  it("supports live click-and-drag text selection + auto-copy without folding, plus colorful IDE menu bar", () => {
    const prevColorTerm = process.env.COLORTERM;
    const prevNoColor = process.env.NO_COLOR;
    process.env.COLORTERM = "truecolor";
    process.env.NO_COLOR = "";

    try {
      const app = new ThrydApp({
        config: structuredClone(DEFAULT_CONFIG),
        noColor: false,
        readOnly: true,
        nowMs: Date.parse("2026-12-09T09:30:00Z"),
      });

      app.pushEvent({
        type: "SessionStarted",
        sessionID: "drag-copy",
        backend: "claude",
        model: "claude-sonnet",
        cwd: "/workspace",
      });
      app.pushEvent({
        type: "UserPrompt",
        turnID: "t1",
        text: "Say hello",
        timestamp: "2026-12-09T09:29:00Z",
      });
      app.pushEvent({
        type: "AssistantText",
        turnID: "t1",
        text: "Hello from Claude Code inside thryd!\nSecond line of output.",
        isFinal: true,
      });
      app.pushEvent({
        type: "TurnCompleted",
        turnID: "t1",
        usage: { inputTokens: 50, outputTokens: 20, cacheRead: 0 },
        durationMs: 500,
      });

      const buf = app.renderToBuffer(96, 20);
      const lines = buf.toPlainText().split("\n");
      const menuRow = lines[1]!;

      // 1. Verify elevated VS Code/Eclipse menu bar background & distinct semantic menu colors
      const sessCell = buf.getCell(menuRow.indexOf("Sessions"), 1);
      const searchCell = buf.getCell(menuRow.indexOf("Search"), 1);
      const cmdCell = buf.getCell(menuRow.indexOf("Commands"), 1);
      const toolsCell = buf.getCell(menuRow.indexOf("Tools"), 1);
      expect(sessCell?.styleKey).toContain("\x1b[48;2;31;58;95m"); // Sessions blue pill
      expect(searchCell?.styleKey).toContain("\x1b[48;2;37;39;58m"); // Elevated menuBg
      expect(searchCell?.styleKey).not.toBe(cmdCell?.styleKey);
      expect(cmdCell?.styleKey).not.toBe(toolsCell?.styleKey);

      // 2. Click-and-drag across "Hello from Claude Code" highlights in VS Code selection blue
      //    and copies on release WITHOUT collapsing the reply!
      const replyLineIdx = lines.findIndex((l) => l.includes("Hello from Claude Code"));
      expect(replyLineIdx).toBeGreaterThan(2);
      const x1 = lines[replyLineIdx]!.indexOf("Hello") + 1; // 1-based SGR
      const x2 = lines[replyLineIdx]!.indexOf("Code") + 4;
      const y = replyLineIdx + 1;
      typeKeys(app, `\x1b[<0;${x1};${y}M`); // mouse down
      typeKeys(app, `\x1b[<32;${x2};${y}M`); // drag motion
      const duringDrag = app.renderToBuffer(96, 20);
      expect(duringDrag.getCell(x1, replyLineIdx)?.styleKey).toContain("\x1b[48;2;38;79;120m");
      typeKeys(app, `\x1b[<0;${x2};${y}m`); // release -> auto-copies, does NOT fold!
      const afterDragText = app.renderToBuffer(96, 20).toPlainText();
      expect(afterDragText).toContain("✓ Copied");
      expect(afterDragText).toContain("Hello from Claude Code"); // Still expanded!

      // 3. Single click (press + release at same cell) on @claude header folds it cleanly!
      const headerIdx = lines.findIndex((l) => l.includes("@claude"));
      const hx = lines[headerIdx]!.indexOf("@claude") + 1;
      const hy = headerIdx + 1;
      typeKeys(app, `\x1b[<0;${hx};${hy}M\x1b[<0;${hx};${hy}m`);
      expect(app.renderToBuffer(96, 20).toPlainText()).toContain("[+] @claude");
    } finally {
      process.env.COLORTERM = prevColorTerm;
      process.env.NO_COLOR = prevNoColor;
    }
  });

  it("opens Design Journey overlay (Alt+J), supports 1-line annotations, jump-to-turn, and optional LLM polish", () => {
    const sentPrompts: string[] = [];
    const app = new ThrydApp({
      config: structuredClone(DEFAULT_CONFIG),
      noColor: true,
      readOnly: false,
      backend: {
        sendPrompt: (t) => sentPrompts.push(t),
        interrupt: () => undefined,
        close: () => undefined,
      },
      nowMs: Date.parse("2026-12-09T10:10:00Z"),
    });

    app.pushEvent({
      type: "SessionStarted",
      sessionID: "journey-live",
      backend: "claude",
      model: "claude-sonnet",
      cwd: "/workspace",
    });
    app.pushEvent({
      type: "UserPrompt",
      turnID: "t1",
      text: "Create HelloWorld.java",
      timestamp: "2026-12-09T10:05:00Z",
    });
    app.pushEvent({
      type: "AssistantText",
      turnID: "t1",
      text: "Created HelloWorld.java.",
      isFinal: true,
    });
    app.pushEvent({
      type: "UserPrompt",
      turnID: "t2",
      text: "Actually instead of System.out, let's use a Logger class",
      timestamp: "2026-12-09T10:06:00Z",
    });
    app.pushEvent({
      type: "AssistantText",
      turnID: "t2",
      text: "Refactored to java.util.logging.Logger.",
      isFinal: true,
    });

    // Exit INSERT mode, then click "Journey" directly on the top menu bar to open the dedicated view!
    typeKeys(app, "\x1b");
    const preView = app.renderToBuffer(110, 24).toPlainText();
    const jCol = preView.split("\n")[1]!.indexOf("Journey") + 2;
    typeKeys(app, `\x1b[<0;${jCol};2M`);
    const jView = app.renderToBuffer(110, 24).toPlainText();
    expect(jView).toContain("DESIGN JOURNEY");
    expect(jView).toContain("GOAL");
    expect(jView).toContain("Create HelloWorld.java");

    // Add a 1-line human annotation with 'a' -> type note -> Enter
    typeKeys(app, "aKeep zero external logging deps\r");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain(
      "Note: Keep zero external logging deps",
    );

    // Move down to Turn #2 milestone and press Enter -> jumps to Turn #2 with breadcrumb!
    typeKeys(app, "\x1b[B\r");
    const afterJump = app.renderToBuffer(110, 24).toPlainText();
    expect(afterJump).toContain("From Journey -> Turn #2");

    // Re-open Journey (Alt+J) -> 2-way sync automatically highlights Turn #2 (◆ Turn #2)!
    typeKeys(app, "\x1bj");
    const syncedJourney = app.renderToBuffer(110, 24).toPlainText();
    expect(syncedJourney).toContain("◆ Turn #2");

    // Arrow-key navigation across the entire top menu bar: Journey -> Insights -> Search -> Highlights -> Commands -> back to Journey!
    typeKeys(app, "\x1b[C");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain("SESSION INSIGHTS");
    typeKeys(app, "\x1b[C");
    expect(app.getMode()).toBe("SEARCH");
    typeKeys(app, "\x1b[C");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain("★ Watchlist Highlights");
    typeKeys(app, "\x1b[C");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain("claude Commands");
    typeKeys(app, "\x1b[D");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain("★ Watchlist Highlights");
    typeKeys(app, "\x1b[D");
    expect(app.getMode()).toBe("SEARCH");
    typeKeys(app, "\x1b[D");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain("SESSION INSIGHTS");
    typeKeys(app, "\x1b[D");
    expect(app.renderToBuffer(110, 24).toPlainText()).toContain("DESIGN JOURNEY");

    // Press 's' to send the distilled Design Journey to the active CLI for optional PR polish
    typeKeys(app, "s");
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]).toContain("Design Journey");
    expect(sentPrompts[0]).toContain("Keep zero external logging deps");
  });
});
