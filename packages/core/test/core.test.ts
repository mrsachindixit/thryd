import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AgentEvent,
  TurnGrouper,
  applyHighlights,
  buildContextHandoffPrompt,
  buildDesignJourney,
  buildJourneyLlmPrompt,
  buildPrDescription,
  buildQuickfixList,
  buildSessionAudit,
  buildSessionInsights,
  checkForUpdates,
  compareSemver,
  compileSafeRegex,
  createGitSnapshot,
  cyclePermissionAction,
  detectSessionLoops,
  evaluatePermissionPolicy,
  exportHtml,
  exportJourneyMarkdown,
  exportMarkdown,
  filterTurns,
  formatInsightsMarkdown,
  formatStepSummary,
  fuzzyMatchTurns,
  gcGitSnapshots,
  getHighlightedSteps,
  getPerFileTreeDiff,
  getPermissionCategoryAction,
  getPinnedSteps,
  getTreeDiff,
  groupEvents,
  inferModelTier,
  parseCommandString,
  parseConfigToml,
  redactText,
  resetPermissionCategories,
  resolveWindowsCmdShim,
  revertSingleFileDiff,
  revertTurnDiff,
  searchSessionFiles,
  searchTurns,
  serializeConfigToml,
  setPermissionCategoryAction,
  shouldAutoExpandTurn,
} from "../src/index.js";

describe("@thryd/core", () => {
  it("groups events into turns, nests subagents, and preserves unknown tools as other", () => {
    const events: AgentEvent[] = [
      {
        type: "SessionStarted",
        sessionID: "s1",
        backend: "claude",
        model: "claude-sonnet",
        cwd: "/repo",
      },
      {
        type: "UserPrompt",
        turnID: "t1",
        text: "Fix auth bug",
        timestamp: "2026-12-07T10:00:00Z",
      },
      {
        type: "Thinking",
        turnID: "t1",
        stepID: "st1",
        text: "Need to inspect auth file",
        timestamp: "2026-12-07T10:00:01Z",
      },
      {
        type: "ToolCall",
        turnID: "t1",
        stepID: "st2",
        tool: "Task",
        input: { description: "Search callers" },
        timestamp: "2026-12-07T10:00:02Z",
      },
      {
        type: "ToolCall",
        turnID: "t1",
        stepID: "st2_child",
        parentStepID: "st2",
        tool: "Grep",
        input: { pattern: "refresh" },
        timestamp: "2026-12-07T10:00:03Z",
      },
      {
        type: "ToolResult",
        turnID: "t1",
        stepID: "st2_child",
        output: "src/http.ts:44",
        isError: false,
      },
      {
        type: "ToolResult",
        turnID: "t1",
        stepID: "st2",
        output: "1 caller found",
        isError: false,
      },
      {
        type: "ToolCall",
        turnID: "t1",
        stepID: "st3",
        tool: "CustomFutureTool",
        input: { foo: "bar" },
        timestamp: "2026-12-07T10:00:04Z",
      },
      {
        type: "ToolResult",
        turnID: "t1",
        stepID: "st3",
        output: "ok",
        isError: false,
      },
      {
        type: "AssistantText",
        turnID: "t1",
        text: "All fixed.",
        isFinal: true,
        timestamp: "2026-12-07T10:00:05Z",
      },
      {
        type: "TurnCompleted",
        turnID: "t1",
        usage: { inputTokens: 100, outputTokens: 50, cacheRead: 25 },
        costUSD: 0.01,
        durationMs: 5000,
      },
    ];

    const session = groupEvents(events);
    expect(session.turns).toHaveLength(1);
    const turn = session.turns[0]!;
    expect(turn.steps).toHaveLength(3);
    expect(turn.steps[1]!.kind).toBe("subagent");
    expect(turn.steps[1]!.children).toHaveLength(1);
    expect(turn.steps[1]!.children[0]!.output).toBe("src/http.ts:44");
    expect(turn.steps[2]!.kind).toBe("other");
    expect(turn.reply).toBe("All fixed.");
    expect(turn.status).toBe("done");
    expect(session.totalUsage.inputTokens).toBe(100);
    expect(session.totalCostUSD).toBeCloseTo(0.01);
    expect(formatStepSummary(turn)).toContain("3 steps");
  });

  it("parses fixtures/config.toml and applies watchlist highlights & pins", () => {
    const toml = readFileSync(join(process.cwd(), "fixtures", "config.toml"), "utf8");
    const cfg = parseConfigToml(toml);
    expect(cfg.ui.auto_collapse).toBe(true);
    expect(cfg.ui.theme).toBe("catppuccin-mocha");
    expect(cfg.highlights.length).toBe(4);
    expect(cfg.redact.patterns.length).toBe(2);

    const grouper = new TurnGrouper();
    grouper.push({
      type: "UserPrompt",
      turnID: "t1",
      text: "Run tests",
      timestamp: "2026-12-07T10:00:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t1",
      stepID: "s1",
      tool: "Bash",
      input: { command: "npm test -- session.test.ts" },
      timestamp: "2026-12-07T10:00:01Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t1",
      stepID: "s1",
      output: "FAIL src/auth/session.test.ts\nexit 1",
      isError: true,
      exitCode: 1,
    });
    const session = grouper.getSession();
    applyHighlights(session, cfg.highlights);
    const pinned = getPinnedSteps(session.turns[0]!);
    expect(pinned).toHaveLength(1);
    expect(pinned[0]!.highlights.map((h) => h.ruleName)).toEqual([
      "Test Suites",
      "Failures & Errors",
    ]);
  });

  it("supports deep search, filtering, fuzzy matching, quickfix, redaction, and export", () => {
    const grouper = new TurnGrouper({ sessionID: "exp-1", backend: "claude" });
    grouper.push({
      type: "UserPrompt",
      turnID: "t1",
      text: "Check auth",
      timestamp: "2026-12-07T10:00:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t1",
      stepID: "s1",
      tool: "Edit",
      input: { file_path: "src/auth/session.ts", old_string: "a", new_string: "refreshPromise" },
      timestamp: "2026-12-07T10:00:01Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t1",
      stepID: "s2",
      tool: "Bash",
      input: { command: "npm test" },
      timestamp: "2026-12-07T10:00:02Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t1",
      stepID: "s2",
      output: "Error: boom\nAPI_KEY=sk-1234567890abcdefghijklmnop",
      isError: true,
      exitCode: 1,
    });
    grouper.push({
      type: "AssistantText",
      turnID: "t1",
      text: "Updated session.ts",
      isFinal: true,
    });

    const session = grouper.getSession();
    const hits = searchTurns(session.turns, "refreshPromise");
    expect(hits.some((h) => h.target === "step" && h.stepID === "s1")).toBe(true);
    expect(filterTurns(session.turns, "session\\.ts")).toHaveLength(1);
    expect(filterTurns(session.turns, "nonexistent")).toHaveLength(0);
    expect(fuzzyMatchTurns(session.turns, "auth")).toHaveLength(1);

    const qf = buildQuickfixList(session.turns);
    expect(qf.some((e) => e.kind === "error")).toBe(true);
    expect(qf.some((e) => e.kind === "file" && e.filePath === "src/auth/session.ts")).toBe(true);

    const redacted = redactText("API_KEY=secret123 sk-1234567890abcdefghijklmnop", {
      patterns: ["(?i)api[_-]?key\\s*[:=]\\s*\\S+", "sk-[A-Za-z0-9_-]{20,}"],
    });
    expect(redacted).not.toContain("secret123");
    expect(redacted).not.toContain("sk-1234567890");

    const md = exportMarkdown(session, {
      redact: true,
      redactPatterns: ["(?i)api[_-]?key\\s*[:=]\\s*\\S+", "sk-[A-Za-z0-9_-]{20,}"],
    });
    expect(md).toContain("<details>");
    expect(md).toContain("[REDACTED]");

    const html = exportHtml(session, { redact: true });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain('<details class="subthread">');
    expect(html).toContain("[REDACTED]");
    expect(html).not.toContain("sk-1234567890");
  });

  it("snapshots, diffs, detects conflicts on revert, and prunes refs in a git repo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-git-test-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: dir });
      execFileSync("git", ["config", "core.autocrlf", "false"], { cwd: dir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
      execFileSync("git", ["config", "user.name", "Tester"], { cwd: dir });

      const filePath = join(dir, "app.txt");
      writeFileSync(filePath, "line1\nline2\nline3\n", "utf8");
      execFileSync("git", ["add", "app.txt"], { cwd: dir });
      execFileSync("git", ["commit", "-m", "init"], { cwd: dir });

      // Turn 1 modifies line1
      const t1Before = await createGitSnapshot(dir, "s1", "turn1", "before");
      writeFileSync(filePath, "line1-turn1\nline2\nline3\n", "utf8");
      const t1After = await createGitSnapshot(dir, "s1", "turn1", "after");
      expect(t1Before && t1After).toBeTruthy();

      const diff1 = await getTreeDiff(dir, t1Before!.tree, t1After!.tree);
      expect(diff1).toContain("-line1");
      expect(diff1).toContain("+line1-turn1");

      // Turn 2 modifies line1 again (conflict with reverting turn 1)
      writeFileSync(filePath, "line1-turn2\nline2\nline3\n", "utf8");
      const conflictRevert = await revertTurnDiff(dir, t1Before!.tree, t1After!.tree);
      expect(conflictRevert.ok).toBe(false);
      expect(conflictRevert.conflictMessage).toBeTruthy();
      expect(readFileSync(filePath, "utf8")).toContain("line1-turn2");

      // Restore turn1 state and revert cleanly
      writeFileSync(filePath, "line1-turn1\nline2\nline3\n", "utf8");
      const cleanRevert = await revertTurnDiff(dir, t1Before!.tree, t1After!.tree);
      expect(cleanRevert.ok).toBe(true);
      expect(readFileSync(filePath, "utf8")).toBe("line1\nline2\nline3\n");

      const deleted = await gcGitSnapshots(dir, 0);
      expect(deleted).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  it("parses auto_expand on highlight rules and detects turns that should auto-expand", () => {
    const cfg = parseConfigToml(
      readFileSync(join(process.cwd(), "fixtures", "config.toml"), "utf8"),
    );
    const failRule = cfg.highlights.find((h) => h.name === "Failures & Errors");
    const testRule = cfg.highlights.find((h) => h.name === "Test Suites");
    expect(failRule?.auto_expand).toBe(true);
    expect(testRule?.auto_expand).toBe(false);

    const grouper = new TurnGrouper();
    grouper.push({
      type: "UserPrompt",
      turnID: "t1",
      text: "Run tests",
      timestamp: "2026-12-08T10:00:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t1",
      stepID: "s1",
      tool: "Bash",
      input: { command: "npm test" },
      timestamp: "2026-12-08T10:00:01Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t1",
      stepID: "s1",
      output: "FAIL auth.test.ts\nexit 1",
      isError: true,
    });
    grouper.push({ type: "AssistantText", turnID: "t1", text: "1 test failed", isFinal: true });

    const sess = grouper.getSession();
    applyHighlights(sess, cfg.highlights);
    expect(getHighlightedSteps(sess.turns[0]!)).toHaveLength(1);
    expect(shouldAutoExpandTurn(sess.turns[0]!)).toBe(true);
  });

  it("distills a multi-turn session into a Design Journey with annotations, PR export, and LLM prompt", () => {
    const grouper = new TurnGrouper({ sessionID: "dj-1", backend: "claude", cwd: "/repo" });
    // Turn 1: Goal
    grouper.push({
      type: "UserPrompt",
      turnID: "t1",
      text: "Add rate limiting middleware",
      timestamp: "2026-12-09T10:00:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t1",
      stepID: "s1",
      tool: "Write",
      input: { file_path: "src/middleware/rate.ts" },
      timestamp: "2026-12-09T10:00:01Z",
    });
    grouper.push({
      type: "AssistantText",
      turnID: "t1",
      text: "Added initial Redis rate limiter.",
      isFinal: true,
    });
    // Turn 2: Routine read-only Q&A (should be skipped as noise!)
    grouper.push({
      type: "UserPrompt",
      turnID: "t2",
      text: "What port is default?",
      timestamp: "2026-12-09T10:01:00Z",
    });
    grouper.push({ type: "AssistantText", turnID: "t2", text: "Port 3000.", isFinal: true });
    // Turn 3: Design Pivot!
    grouper.push({
      type: "UserPrompt",
      turnID: "t3",
      text: "Actually instead of Redis, let's use an in-memory token bucket to keep zero deps",
      timestamp: "2026-12-09T10:02:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t3",
      stepID: "s3",
      tool: "Edit",
      input: { file_path: "src/middleware/rate.ts" },
      timestamp: "2026-12-09T10:02:01Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t3",
      stepID: "s3b",
      tool: "Bash",
      input: { command: "npm test" },
      timestamp: "2026-12-09T10:02:02Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t3",
      stepID: "s3b",
      output: "FAIL rate.test.ts",
      isError: true,
      exitCode: 1,
    });
    grouper.push({
      type: "AssistantText",
      turnID: "t3",
      text: "Switched to token bucket; one burst test failed.",
      isFinal: true,
    });
    // Turn 4: Verified Outcome
    grouper.push({
      type: "UserPrompt",
      turnID: "t4",
      text: "Fix the burst edge case and re-run tests",
      timestamp: "2026-12-09T10:03:00Z",
    });
    grouper.push({
      type: "ToolCall",
      turnID: "t4",
      stepID: "s4",
      tool: "Bash",
      input: { command: "npm test" },
      timestamp: "2026-12-09T10:03:01Z",
    });
    grouper.push({
      type: "ToolResult",
      turnID: "t4",
      stepID: "s4",
      output: "PASS (12 passed)",
      isError: false,
      exitCode: 0,
    });
    grouper.push({
      type: "AssistantText",
      turnID: "t4",
      text: "Fixed burst math and all 12 tests pass.",
      isFinal: true,
    });

    const session = grouper.getSession();
    const journey = buildDesignJourney(session, {
      t3: "Chose zero-dependency token bucket over Redis",
    });

    expect(journey.totalTurns).toBe(4);
    expect(journey.milestones.map((m) => m.turnID)).toEqual(["t1", "t3", "t4"]); // Turn 2 noise filtered out!
    expect(journey.milestones[0]!.kind).toBe("goal");
    expect(journey.milestones[1]!.annotation).toBe("Chose zero-dependency token bucket over Redis");
    expect(journey.milestones[2]!.kind).toBe("outcome");
    expect(journey.filesModified).toEqual(["src/middleware/rate.ts"]);
    expect(journey.testsFailed).toBe(1);
    expect(journey.testsPassed).toBe(1);

    const md = exportJourneyMarkdown(session, journey, { redact: true });
    expect(md).toContain("# Design Journey");
    expect(md).toContain("Chose zero-dependency token bucket over Redis");
    expect(md).toContain("src/middleware/rate.ts");

    const prompt = buildJourneyLlmPrompt(session, journey);
    expect(prompt).toContain("Key Decisions & Trade-offs");
    expect(prompt).toContain("Chose zero-dependency token bucket over Redis");
  });

  it("redacts external paths outside projectRoot and common secret formats by default", () => {
    const fakeGh = `${"ghp"}_${"A1b2C3d4E5f6G7h8I9j0K1l2"}`;
    const fakeAws = `${"AKIA"}${"IOSFODNN7EXAMPLE"}`;
    const fakePem = `${"-----BEGIN RSA"} PRIVATE KEY-----\nabc123\n${"-----END RSA"} PRIVATE KEY-----`;
    const raw = [
      'Config: {"api_key": "super_secret_99"}',
      `Tokens: ${fakeGh} ${fakeAws} Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9`,
      "Paths: /etc/passwd /Users/alice/private.txt /workspace/myproj/src/index.ts",
      fakePem,
    ].join("\n");

    const cleaned = redactText(raw, { projectRoot: "/workspace/myproj" });
    expect(cleaned).not.toContain("super_secret_99");
    expect(cleaned).not.toContain(fakeGh);
    expect(cleaned).not.toContain(fakeAws);
    expect(cleaned).not.toContain("eyJhbGciOiJIUzI1Ni");
    expect(cleaned).not.toContain("/etc/passwd");
    expect(cleaned).not.toContain("/Users/alice/private.txt");
    expect(cleaned).not.toContain("abc123");
    expect(cleaned).toContain("<REDACTED_PATH>");
    expect(cleaned).toContain("src/index.ts");
  });

  it("supports git snapshot and undo when started from a subdirectory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thryd-git-subdir-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: dir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
      execFileSync("git", ["config", "user.name", "Tester"], { cwd: dir });

      const subDir = join(dir, "packages", "sub");
      mkdirSync(subDir, { recursive: true });
      const filePath = join(subDir, "index.ts");
      writeFileSync(filePath, "export const v = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "init"], { cwd: dir });

      const before = await createGitSnapshot(subDir, "sub-s1", "turn1", "before");
      writeFileSync(filePath, "export const v = 2;\n", "utf8");
      const after = await createGitSnapshot(subDir, "sub-s1", "turn1", "after");
      expect(before && after).toBeTruthy();

      const revert = await revertTurnDiff(subDir, before!.tree, after!.tree);
      expect(revert.ok).toBe(true);
      expect(readFileSync(filePath, "utf8")).toContain("export const v = 1;");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("parses editor command strings and unwraps Windows npm .cmd shims safely", () => {
    expect(parseCommandString("code -w --reuse-window")).toEqual({
      cmd: "code",
      baseArgs: ["-w", "--reuse-window"],
    });
    expect(parseCommandString('"/opt/my editor/bin" --wait')).toEqual({
      cmd: "/opt/my editor/bin",
      baseArgs: ["--wait"],
    });

    const dir = mkdtempSync(join(tmpdir(), "thryd-shim-test-"));
    try {
      const binDir = join(dir, "node_modules", "demo", "bin");
      mkdirSync(binDir, { recursive: true });
      const jsEntry = join(binDir, "cli.js");
      writeFileSync(jsEntry, "console.log('ok');\n", "utf8");
      const cmdPath = join(dir, "demo.cmd");
      writeFileSync(
        cmdPath,
        '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\demo\\bin\\cli.js" %*\r\n',
        "utf8",
      );
      const resolved = resolveWindowsCmdShim(cmdPath);
      expect(resolved).toBeTruthy();
      expect(resolved!.prefixArgs[0]).toBe(jsEntry);

      // Official Pi installer (%~dp0 without trailing backslash) & VS Code (%~dp0..\Code.exe)
      const piLauncher = join(dir, "pi-launcher.js");
      writeFileSync(piLauncher, "console.log('pi');\n", "utf8");
      const piCmd = join(dir, "pi.cmd");
      writeFileSync(piCmd, '@echo off\r\n"%node%" "%~dp0pi-launcher.js" %*\r\n', "utf8");
      const piResolved = resolveWindowsCmdShim(piCmd);
      expect(piResolved).toBeTruthy();
      expect(piResolved!.prefixArgs[0]).toBe(piLauncher);

      const codeExe = join(dir, "Code.exe");
      writeFileSync(codeExe, "stub", "utf8");
      const subBin = join(dir, "bin");
      mkdirSync(subBin, { recursive: true });
      const codeCmd = join(subBin, "code.cmd");
      writeFileSync(codeCmd, '@echo off\r\n"%~dp0..\\Code.exe" %*\r\n', "utf8");
      const codeResolved = resolveWindowsCmdShim(codeCmd);
      expect(codeResolved).toBeTruthy();
      expect(codeResolved!.command).toBe(codeExe);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("evaluates declarative [[permissions]] policy with deny > ask > allow priority and round-trips TOML", () => {
    const toml = `
[[permissions]]
name = "Allow bash tests"
action = "allow"
match_tool = "Bash"
pattern = "^(npm test|git)"

[[permissions]]
name = "Block force push"
action = "deny"
match_tool = "Bash"
pattern = "git push --force"

[[permissions]]
name = "Ask on migrations"
action = "ask"
match_tool = "Edit|Write"
pattern = "migrations/"
`;
    const cfg = parseConfigToml(toml);
    expect(cfg.permissions).toHaveLength(3);

    // Deny always beats allow even when both match (`git push --force` matches `^git`)
    const blocked = evaluatePermissionPolicy(
      "Bash",
      { command: "git push --force origin main" },
      cfg.permissions,
    );
    expect(blocked?.action).toBe("deny");

    const allowed = evaluatePermissionPolicy("Bash", { command: "npm test" }, cfg.permissions);
    expect(allowed?.action).toBe("allow");

    const asked = evaluatePermissionPolicy(
      "Edit",
      { file_path: "db/migrations/001.sql" },
      cfg.permissions,
    );
    expect(asked?.action).toBe("ask");

    expect(evaluatePermissionPolicy("Bash", { command: "curl example.com" }, cfg.permissions)).toBe(
      null,
    );

    const roundTripped = parseConfigToml(serializeConfigToml(cfg));
    expect(roundTripped.permissions).toHaveLength(3);

    // Human-friendly Preferences categories override safely and preserve custom rules
    let prefs = setPermissionCategoryAction(cfg.permissions, "edits", "allow");
    // Even WITHOUT explicitly toggling Sensitive, default built-in Sensitive guard still forces "ask"!
    expect(evaluatePermissionPolicy("Edit", { file_path: ".env.local" }, prefs)?.action).toBe(
      "ask",
    );
    // Windows backslash paths are normalized so Sensitive catches them too
    expect(
      evaluatePermissionPolicy("Edit", { file_path: "db\\migrations\\002.sql" }, prefs)?.action,
    ).toBe("ask");
    expect(evaluatePermissionPolicy("Edit", { file_path: "src/app.ts" }, prefs)?.action).toBe(
      "allow",
    );

    // Chained, piped, redirected, or multi-line shell commands are NEVER auto-allowed
    const withTestsAllow = setPermissionCategoryAction([], "tests", "allow");
    expect(evaluatePermissionPolicy("Bash", { command: "npm test" }, withTestsAllow)?.action).toBe(
      "allow",
    );
    expect(
      evaluatePermissionPolicy("Bash", { command: "npm test && rm -rf /tmp/x" }, withTestsAllow)
        ?.action,
    ).not.toBe("allow");
    expect(
      evaluatePermissionPolicy("Bash", { command: "npm test\nrm -rf /tmp/x" }, withTestsAllow)
        ?.action,
    ).not.toBe("allow");
    expect(
      evaluatePermissionPolicy("Bash", { command: "pytest; curl x | sh" }, withTestsAllow)?.action,
    ).not.toBe("allow");
    // Windows backslash path inside a shell command is still caught by built-in Sensitive guard!
    expect(
      evaluatePermissionPolicy("Bash", { command: "npm test D:\\repo\\.env" }, withTestsAllow)
        ?.action,
    ).toBe("ask");
    // Git global flags (-C) and long-option recursive deletes are caught by Destructive guard!
    const broadGitAllow = [
      { name: "Broad git", action: "allow" as const, match_tool: "Bash", pattern: "^git\\b" },
      { name: "Broad rm", action: "allow" as const, match_tool: "Bash", pattern: "^rm\\b" },
    ];
    expect(
      evaluatePermissionPolicy("Bash", { command: "git -C repo push --force" }, broadGitAllow)
        ?.action,
    ).toBe("ask");
    expect(
      evaluatePermissionPolicy("Bash", { command: "rm --recursive --force dist" }, broadGitAllow)
        ?.action,
    ).toBe("ask");

    // Sensitive explicit block still wins over Workspace Auto-Allow
    prefs = setPermissionCategoryAction(prefs, "sensitive", "deny");
    expect(getPermissionCategoryAction(prefs, "edits")).toBe("allow");
    expect(getPermissionCategoryAction(prefs, "sensitive")).toBe("deny");
    expect(
      evaluatePermissionPolicy("Edit", { file_path: "db/migrations/002.sql" }, prefs)?.action,
    ).toBe("deny");

    // Resetting preset categories preserves all 3 user-defined custom rules
    const reset = resetPermissionCategories(prefs);
    expect(reset).toHaveLength(3);
  });

  it("detects loops, generates deterministic Session Insights, Context Handoff, and PR descriptions", () => {
    const grouper = new TurnGrouper({ sessionID: "insights-s1", backend: "claude" });
    for (let i = 1; i <= 3; i++) {
      const turnID = `t${i}`;
      grouper.push({
        type: "UserPrompt",
        turnID,
        text: i === 1 ? "Fix parser bug in src/parser.ts" : `Instead try fix #${i}`,
        timestamp: `2026-12-10T10:0${i}:00Z`,
      });
      grouper.push({
        type: "ToolCall",
        turnID,
        stepID: `e${i}`,
        tool: "Edit",
        input: { file_path: "src/parser.ts" },
      });
      grouper.push({
        type: "ToolCall",
        turnID,
        stepID: `b${i}`,
        tool: "Bash",
        input: { command: "javac Main.java" },
      });
      grouper.push({
        type: "ToolResult",
        turnID,
        stepID: `b${i}`,
        output: "Compile error",
        isError: true,
        exitCode: 1,
      });
      grouper.push({
        type: "TurnCompleted",
        turnID,
        usage: { inputTokens: i === 3 ? 48_000 : 10_000, outputTokens: 400, cacheRead: 0 },
        durationMs: 2000,
      });
    }

    const session = grouper.getSession();
    const loops = detectSessionLoops(session);
    expect(loops.some((l) => l.kind === "edit-loop" && l.target === "src/parser.ts")).toBe(true);
    expect(loops.some((l) => l.kind === "command-retry")).toBe(true);
    expect(loops.some((l) => l.kind === "context-spike")).toBe(true);

    const cfg = parseConfigToml("");
    const report = buildSessionInsights(session, cfg, {
      manualApprovals: [
        { tool: "Bash", target: "javac Main.java", count: 3 },
        { tool: "Bash", target: "rm -rf dist", count: 4 },
      ],
    });
    expect(report.insights.some((i) => i.category === "loop")).toBe(true);
    const permInsight = report.insights.find(
      (i) => i.category === "permission" && i.applyAction?.kind === "add_permission",
    );
    expect(permInsight).toBeTruthy();
    // Exact anchored rule for safe command; NEVER suggests auto-allow for destructive `rm -rf`!
    expect(permInsight!.applyAction?.rule.pattern).toBe("^javac Main\\.java$");
    expect(report.insights.some((i) => i.title.includes("rm -rf"))).toBe(false);
    expect(report.insights.some((i) => i.category === "context")).toBe(true);
    expect(report.insights.some((i) => i.category === "prompting")).toBe(true);
    expect(
      report.insights.some(
        (i) => i.category === "watchlist" && i.applyAction?.kind === "add_highlight",
      ),
    ).toBe(true);

    const md = formatInsightsMarkdown(report);
    expect(md).toContain("# Session Insights");

    const journey = buildDesignJourney(session, { t2: "Keep parser zero-dependency" });
    const handoff = buildContextHandoffPrompt(session, journey);
    expect(handoff).toContain("Original Goal");
    expect(handoff).toContain("Keep parser zero-dependency");
    expect(handoff).toContain("src/parser.ts");

    const pr = buildPrDescription(session, journey, { diffStat: " src/parser.ts | 10 +++++-----" });
    expect(pr).toContain("## Summary");
    expect(pr).toContain("## Key Decisions (Design Journey)");
    expect(pr).toContain("## Verification");

    // Zero-maintenance Model-Tier inference & coaching + positive reinforcement praise
    expect(inferModelTier("claude-haiku-4-5")).toBe("light");
    expect(inferModelTier("gemini-2.5-flash")).toBe("light");
    expect(inferModelTier("claude-sonnet-4-6")).toBe("standard");
    expect(inferModelTier("claude-opus-4-6")).toBe("heavy");
    expect(inferModelTier("deepseek-v4-pro")).toBe("heavy");

    const cleanGrouper = new TurnGrouper({
      sessionID: "clean-s1",
      backend: "claude",
      model: "claude-opus-4-6",
    });
    cleanGrouper.push({ type: "UserPrompt", turnID: "c1", text: "Fix typo in README" });
    cleanGrouper.push({
      type: "ToolCall",
      turnID: "c1",
      stepID: "cs1",
      tool: "Edit",
      input: { file_path: "README.md" },
    });
    cleanGrouper.push({
      type: "TurnCompleted",
      turnID: "c1",
      usage: { inputTokens: 4000, outputTokens: 200, cacheRead: 0 },
      durationMs: 1000,
    });
    cleanGrouper.push({ type: "UserPrompt", turnID: "c2", text: "Format README table" });
    cleanGrouper.push({
      type: "TurnCompleted",
      turnID: "c2",
      usage: { inputTokens: 5000, outputTokens: 150, cacheRead: 0 },
      durationMs: 900,
    });
    const cleanReport = buildSessionInsights(cleanGrouper.getSession(), cfg);
    expect(cleanReport.insights.some((i) => i.category === "praise")).toBe(true);
    expect(cleanReport.insights.some((i) => i.category === "model")).toBe(true);
  });

  it("checks semver updates explicitly (mock fetch), searches cross-session transcripts, builds session audits, and reverts single files cleanly", async () => {
    // 1. Update check (never runs in background; explicit user-triggered only)
    expect(compareSemver("0.2.0", "0.1.0")).toBeGreaterThan(0);
    expect(compareSemver("0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.2.0")).toBeLessThan(0);

    const mockUpdateAvailable = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ version: "0.2.0" }),
    })) as unknown as typeof fetch;
    const upd = await checkForUpdates("0.1.0", { fetchFn: mockUpdateAvailable });
    expect(upd.status).toBe("update-available");
    expect(upd.latestVersion).toBe("0.2.0");
    expect(upd.message).toContain("npm install -g thryd-cli@latest");

    const mockUpToDate = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ version: "0.2.0" }),
    })) as unknown as typeof fetch;
    const same = await checkForUpdates("0.2.0", { fetchFn: mockUpToDate });
    expect(same.status).toBe("up-to-date");

    const mockErr = (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch;
    const failed = await checkForUpdates("0.2.0", { fetchFn: mockErr });
    expect(failed.status).toBe("error");

    // 2. ContextCompacted divider tagging in TurnGrouper
    const compGrouper = new TurnGrouper({ sessionID: "comp-1", backend: "claude" });
    compGrouper.push({ type: "UserPrompt", turnID: "t1", text: "Start work" });
    compGrouper.push({
      type: "TurnCompleted",
      turnID: "t1",
      usage: { inputTokens: 40_000, outputTokens: 200, cacheRead: 0 },
      durationMs: 1000,
    });
    compGrouper.push({ type: "ContextCompacted", summary: "context compacted (40k tok)" });
    compGrouper.push({ type: "UserPrompt", turnID: "t2", text: "Continue after compact" });
    const compSession = compGrouper.getSession();
    expect(compSession.turns[0]!.compactedBefore).toBeUndefined();
    expect(compSession.turns[1]!.compactedBefore).toBe(true);
    expect(compSession.turns[1]!.compactionNote).toBe("context compacted (40k tok)");

    // 3. Cross-Session Global Search across local transcripts + single-file git audit & revert
    const dir = mkdtempSync(join(tmpdir(), "thryd-audit-gsearch-"));
    try {
      const f1 = join(dir, "s1.jsonl");
      const f2 = join(dir, "s2.jsonl");
      writeFileSync(
        f1,
        '{"type":"user","message":{"role":"user","content":"Implement webhook signature verification"}}\n',
        "utf8",
      );
      writeFileSync(
        f2,
        '{"type":"assistant","content":"Fixed webhook retry jitter in src/net/retry.ts"}\n',
        "utf8",
      );
      const hits = searchSessionFiles(
        [
          { sessionID: "s1", title: "Webhooks", backend: "claude", path: f1, updatedAt: 200 },
          { sessionID: "s2", title: "Retry", backend: "agy", path: f2, updatedAt: 100 },
        ],
        "webhook",
      );
      expect(hits).toHaveLength(2);
      expect(hits[0]!.backend).toBe("claude");
      expect(hits[1]!.backend).toBe("agy");

      // Single-file conflict-checked revert in a real git repo (leaves sibling file intact!)
      execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], {
        cwd: dir,
        stdio: "ignore",
      });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "a.ts"), "export const a = 1;\n", "utf8");
      writeFileSync(join(dir, "b.ts"), "export const b = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });

      const before = await createGitSnapshot(dir, "audit-sess", "t1", "before");
      writeFileSync(join(dir, "a.ts"), "export const a = 2;\n", "utf8");
      writeFileSync(join(dir, "b.ts"), "export const b = 2;\n", "utf8");
      const after = await createGitSnapshot(dir, "audit-sess", "t1", "after");
      expect(before && after).toBeTruthy();
      expect(after!.tree).not.toBe(before!.tree);

      const singleDiff = await getPerFileTreeDiff(dir, before!.tree, after!.tree, "a.ts");
      expect(singleDiff).toContain("export const a = 2;");
      expect(singleDiff).not.toContain("export const b = 2;");

      const rev = await revertSingleFileDiff(dir, before!.tree, after!.tree, "a.ts");
      expect(rev.ok).toBe(true);
      expect(readFileSync(join(dir, "a.ts"), "utf8").replace(/\r\n/g, "\n")).toBe(
        "export const a = 1;\n",
      );
      // Sibling file b.ts MUST remain untouched!
      expect(readFileSync(join(dir, "b.ts"), "utf8").replace(/\r\n/g, "\n")).toBe(
        "export const b = 2;\n",
      );

      // Audit builder aggregates files cleanly
      const auditGrouper = new TurnGrouper({
        sessionID: "audit-sess",
        backend: "claude",
        cwd: dir,
      });
      auditGrouper.push({ type: "UserPrompt", turnID: "t1", text: "Update a.ts and b.ts" });
      auditGrouper.push({
        type: "ToolCall",
        turnID: "t1",
        stepID: "e1",
        tool: "Edit",
        input: { file_path: "a.ts", old_string: "a = 1", new_string: "a = 2" },
      });
      auditGrouper.push({
        type: "ToolCall",
        turnID: "t1",
        stepID: "e2",
        tool: "Edit",
        input: { file_path: "b.ts", old_string: "b = 1", new_string: "b = 2" },
      });
      const sess = auditGrouper.getSession();
      sess.turns[0]!.gitSnapshot = { beforeTree: before!.tree, afterTree: after!.tree };
      const audit = buildSessionAudit(sess);
      expect(audit.map((x) => x.filePath).sort()).toEqual(["a.ts", "b.ts"]);
      expect(audit[0]!.beforeTree).toBe(before!.tree);

      // Security invariants: default empty rules STILL enforce sensitive/destructive guards,
      // PowerShell tool, git push --delete/-d, git diff --output, Grep ~/.ssh, and restricted cycling
      expect(evaluatePermissionPolicy("Bash", { command: "rm -rf /tmp/x" }, [])?.action).toBe(
        "ask",
      );
      expect(evaluatePermissionPolicy("Read", { file_path: ".env" }, [])?.action).toBe("ask");
      expect(
        evaluatePermissionPolicy("PowerShell", { command: "Remove-Item -Recurse C:\\tmp" }, [])
          ?.action,
      ).toBe("ask");
      const broadGitAllow = [
        { name: "allow git", action: "allow" as const, match_tool: "^Bash$", pattern: "^git\\b" },
      ];
      expect(
        evaluatePermissionPolicy(
          "Bash",
          { command: "git push --delete origin main" },
          broadGitAllow,
        )?.action,
      ).toBe("ask");
      expect(
        evaluatePermissionPolicy("Bash", { command: "git push -d origin main" }, broadGitAllow)
          ?.action,
      ).toBe("ask");
      const roAllow = setPermissionCategoryAction([], "readonly", "allow");
      expect(
        evaluatePermissionPolicy("Bash", { command: "git diff --output=pwn.txt" }, roAllow),
      ).toBeNull();
      expect(evaluatePermissionPolicy("Grep", { path: "~/.ssh" }, roAllow)?.action).toBe("ask");
      expect(cyclePermissionAction("ask", 1, "sensitive")).toBe("deny");
      expect(cyclePermissionAction("deny", 1, "destructive")).toBe("ask");

      // Per-file git undo: metacharacter filenames ([ab].ts vs a.ts), hostile git config, subfolder cwd, outside path, binary file
      execFileSync("git", ["config", "color.ui", "always"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["config", "diff.noprefix", "true"], { cwd: dir, stdio: "ignore" });
      mkdirSync(join(dir, "sub"), { recursive: true });
      writeFileSync(join(dir, "sub", "a.ts"), "export const litA = 1;\n", "utf8");
      writeFileSync(join(dir, "sub", "[ab].ts"), "export const bracket = 1;\n", "utf8");
      writeFileSync(join(dir, "img.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
      execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "add edge files"], { cwd: dir, stdio: "ignore" });

      const snapB = await createGitSnapshot(dir, "audit-edge", "t2", "before");
      writeFileSync(join(dir, "sub", "a.ts"), "export const litA = 2;\n", "utf8");
      writeFileSync(join(dir, "sub", "[ab].ts"), "export const bracket = 2;\n", "utf8");
      writeFileSync(join(dir, "img.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x99]));
      const snapA = await createGitSnapshot(dir, "audit-edge", "t2", "after");

      // Revert ONLY [ab].ts from subfolder cwd -> sub/a.ts MUST stay modified (no glob expansion!)
      const litRev = await revertSingleFileDiff(
        join(dir, "sub"),
        snapB!.tree,
        snapA!.tree,
        "[ab].ts",
      );
      expect(litRev.ok).toBe(true);
      expect(readFileSync(join(dir, "sub", "[ab].ts"), "utf8").replace(/\r\n/g, "\n")).toBe(
        "export const bracket = 1;\n",
      );
      expect(readFileSync(join(dir, "sub", "a.ts"), "utf8").replace(/\r\n/g, "\n")).toBe(
        "export const litA = 2;\n",
      );
      // Outside repo path rejected cleanly
      const outRev = await revertSingleFileDiff(dir, snapB!.tree, snapA!.tree, "../outside.ts");
      expect(outRev.ok).toBe(false);
      // Binary file returns clear message instead of misleading conflict
      const binRev = await revertSingleFileDiff(dir, snapB!.tree, snapA!.tree, "img.bin");
      expect(binRev.ok).toBe(false);
      expect(binRev.conflictMessage?.toLowerCase()).toContain("binary");

      // Global search: Windows backslash path, snippet secret redaction, ReDoS guard, accurate tail line number
      const fakeTok = ["sk", "ant", "api03", "GLOBALLEAK123456789012"].join("-");
      const winJsonl = join(dir, "win.jsonl");
      const filler = `${'{"type":"assistant","content":"padding line filler text here"}\n'.repeat(8)}`;
      writeFileSync(
        winJsonl,
        `${filler}{"type":"user","content":"Inspect C:\\\\WS\\\\proj\\\\app.ts with ${fakeTok}"}\n`,
        "utf8",
      );
      const winHits = searchSessionFiles(
        [{ sessionID: "w1", title: "Win", backend: "claude", path: winJsonl, updatedAt: 300 }],
        "C:\\WS\\proj",
        { maxBytesPerFile: 160 },
      );
      expect(winHits).toHaveLength(1);
      expect(winHits[0]!.lineNumber).toBe(9);
      expect(winHits[0]!.snippet).not.toContain("GLOBALLEAK");
      expect(compileSafeRegex("(a+)+b")).toBeNull();
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // ignore Windows handle lock
      }
    }
  }, 30_000);
});
