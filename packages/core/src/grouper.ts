import type {
  AgentEvent,
  BackendName,
  StepKind,
  StepNode,
  StepSummaryCounts,
  ThreadSession,
  ThreadTurn,
  TokenUsage,
} from "./types.js";

/** Classify a raw tool name into a normalized StepKind. */
export function classifyToolKind(toolName: string): StepKind {
  const lower = toolName.toLowerCase();
  if (lower === "thinking") return "thinking";
  if (lower === "read" || lower === "read_file" || lower === "view_file" || lower === "cat") {
    return "read";
  }
  if (
    lower === "edit" ||
    lower === "multiedit" ||
    lower === "edit_file" ||
    lower === "str_replace" ||
    lower === "patch"
  ) {
    return "edit";
  }
  if (lower === "write" || lower === "write_file" || lower === "create_file") {
    return "write";
  }
  if (
    lower === "bash" ||
    lower === "shell" ||
    lower === "exec" ||
    lower === "run_command" ||
    lower === "powershell"
  ) {
    return "bash";
  }
  if (
    lower === "grep" ||
    lower === "glob" ||
    lower === "find" ||
    lower === "find_by_name" ||
    lower === "grep_search" ||
    lower === "search" ||
    lower === "search_web" ||
    lower === "ripgrep" ||
    lower === "websearch" ||
    lower === "webfetch"
  ) {
    return "search";
  }
  if (
    lower === "task" ||
    lower === "agent" ||
    lower === "subagent" ||
    lower === "invoke_subagent"
  ) {
    return "subagent";
  }
  if (lower.startsWith("mcp__") || lower.includes(":")) {
    return "mcp";
  }
  return "other";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstLine(text: string, maxLen = 72): string {
  const clean = text.replace(/\r?\n+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/** Build a concise human-readable title for a step. */
export function formatStepTitle(kind: StepKind, toolName: string, input: unknown): string {
  const rec = asRecord(input);
  if (kind === "thinking") {
    const text =
      typeof rec?.thinking === "string" ? rec.thinking : typeof input === "string" ? input : "";
    return text ? `Thinking: ${firstLine(text, 64)}` : "Thinking";
  }

  const filePath =
    (typeof rec?.file_path === "string" && rec.file_path) ||
    (typeof rec?.path === "string" && rec.path) ||
    (typeof rec?.Path === "string" && rec.Path) ||
    (typeof rec?.filePath === "string" && rec.filePath) ||
    "";

  if (kind === "read") {
    if (!filePath) return "Read";
    const offset =
      typeof rec?.offset === "number"
        ? rec.offset
        : typeof rec?.StartLine === "number"
          ? rec.StartLine
          : undefined;
    const limit = typeof rec?.limit === "number" ? rec.limit : undefined;
    const endLine = typeof rec?.EndLine === "number" ? rec.EndLine : undefined;
    if (offset !== undefined && endLine !== undefined) {
      return `Read ${filePath} (lines ${offset}-${endLine})`;
    }
    if (offset !== undefined && limit !== undefined) {
      return `Read ${filePath} (lines ${offset}-${offset + limit - 1})`;
    }
    return `Read ${filePath}`;
  }

  if (kind === "edit") {
    if (!filePath) return toolName;
    const oldStr =
      typeof rec?.old_string === "string"
        ? rec.old_string
        : typeof rec?.Target === "string"
          ? rec.Target
          : "";
    const newStr =
      typeof rec?.new_string === "string"
        ? rec.new_string
        : typeof rec?.Replacement === "string"
          ? rec.Replacement
          : "";
    if (oldStr || newStr) {
      const removed = oldStr ? oldStr.split(/\r?\n/).length : 0;
      const added = newStr ? newStr.split(/\r?\n/).length : 0;
      return `Edit ${filePath} (+${added} -${removed})`;
    }
    return `Edit ${filePath}`;
  }

  if (kind === "write") {
    return filePath ? `Write ${filePath}` : "Write";
  }

  if (kind === "bash") {
    const cmd =
      (typeof rec?.command === "string" && rec.command) ||
      (typeof rec?.CommandLine === "string" && rec.CommandLine) ||
      (typeof rec?.cmd === "string" && rec.cmd) ||
      (typeof input === "string" ? input : "");
    return cmd ? `Bash: ${firstLine(cmd, 68)}` : "Bash";
  }

  if (kind === "search") {
    const pattern =
      (typeof rec?.pattern === "string" && rec.pattern) ||
      (typeof rec?.query === "string" && rec.query) ||
      (typeof rec?.url === "string" && rec.url) ||
      "";
    return pattern ? `${toolName}: ${firstLine(pattern, 60)}` : toolName;
  }

  if (kind === "subagent") {
    const desc =
      (typeof rec?.description === "string" && rec.description) ||
      (typeof rec?.prompt === "string" && rec.prompt) ||
      "";
    return desc ? `Subagent: ${firstLine(desc, 60)}` : `Subagent (${toolName})`;
  }

  if (filePath) return `${toolName} ${filePath}`;
  return toolName || "Step";
}

function emptyUsage(): TokenUsage {
  return { inputTokens: 0, outputTokens: 0, cacheRead: 0 };
}

function findStepRecursive(steps: StepNode[], stepID: string): StepNode | undefined {
  for (const step of steps) {
    if (step.id === stepID) return step;
    if (step.children.length > 0) {
      const nested = findStepRecursive(step.children, stepID);
      if (nested) return nested;
    }
  }
  return undefined;
}

/** Stateful incremental grouper that turns normalized AgentEvents into ThreadTurns. */
export class TurnGrouper {
  private session: ThreadSession;
  private turnMap = new Map<string, ThreadTurn>();
  private pendingCompactionNote: string | null = null;
  private syntheticTurnCounter = 0;

  constructor(initial?: Partial<Pick<ThreadSession, "sessionID" | "backend" | "model" | "cwd">>) {
    this.session = {
      sessionID: initial?.sessionID ?? "session-0",
      backend: initial?.backend ?? "claude",
      model: initial?.model ?? "unknown",
      cwd: initial?.cwd ?? ".",
      turns: [],
      totalUsage: emptyUsage(),
      totalCostUSD: 0,
    };
  }

  getSession(): ThreadSession {
    return this.session;
  }

  private getOrCreateTurn(turnID: string | undefined, timestamp?: string): ThreadTurn {
    const resolvedID = turnID ?? this.session.turns[this.session.turns.length - 1]?.id;
    if (resolvedID) {
      const existing = this.turnMap.get(resolvedID);
      if (existing) return existing;
    }
    const id = resolvedID ?? `turn-auto-${++this.syntheticTurnCounter}`;
    const turn: ThreadTurn = {
      id,
      index: this.session.turns.length,
      prompt: "",
      steps: [],
      reply: "",
      status: "running",
      startedAt: timestamp ?? new Date().toISOString(),
      usage: emptyUsage(),
    };
    this.session.turns.push(turn);
    this.turnMap.set(id, turn);
    return turn;
  }

  private attachStep(turn: ThreadTurn, step: StepNode, parentStepID?: string): void {
    if (parentStepID) {
      const parent = findStepRecursive(turn.steps, parentStepID);
      if (parent) {
        parent.children.push(step);
        return;
      }
    }
    turn.steps.push(step);
  }

  push(event: AgentEvent): void {
    switch (event.type) {
      case "SessionStarted": {
        this.session.sessionID = event.sessionID || this.session.sessionID;
        this.session.backend = event.backend || this.session.backend;
        this.session.model = event.model || this.session.model;
        this.session.cwd = event.cwd || this.session.cwd;
        break;
      }

      case "ContextCompacted": {
        this.pendingCompactionNote = event.summary?.trim() || "context compacted";
        break;
      }

      case "UserPrompt": {
        const existing = this.turnMap.get(event.turnID);
        if (existing) {
          existing.prompt = event.text;
          existing.startedAt = event.timestamp || existing.startedAt;
        } else {
          const turn: ThreadTurn = {
            id: event.turnID,
            index: this.session.turns.length,
            prompt: event.text,
            steps: [],
            reply: "",
            status: "running",
            startedAt: event.timestamp,
            usage: emptyUsage(),
            ...(this.pendingCompactionNote
              ? { compactedBefore: true, compactionNote: this.pendingCompactionNote }
              : {}),
          };
          this.pendingCompactionNote = null;
          this.session.turns.push(turn);
          this.turnMap.set(event.turnID, turn);
        }
        break;
      }

      case "Thinking": {
        const turn = this.getOrCreateTurn(event.turnID, event.timestamp);
        const existing = findStepRecursive(turn.steps, event.stepID);
        if (existing) {
          existing.output = existing.output ? `${existing.output}${event.text}` : event.text;
          existing.title = formatStepTitle("thinking", "Thinking", existing.output);
        } else {
          const step: StepNode = {
            id: event.stepID,
            kind: "thinking",
            toolName: "Thinking",
            title: formatStepTitle("thinking", "Thinking", event.text),
            input: {},
            output: event.text,
            isError: false,
            startedAt: event.timestamp,
            children: [],
            pinned: false,
            highlights: [],
          };
          this.attachStep(turn, step, event.parentStepID);
        }
        break;
      }

      case "ToolCall": {
        const turn = this.getOrCreateTurn(event.turnID, event.timestamp);
        const kind = classifyToolKind(event.tool);
        const existing = findStepRecursive(turn.steps, event.stepID);
        if (existing) {
          existing.input = event.input;
          existing.title = formatStepTitle(kind, event.tool, event.input);
        } else {
          const step: StepNode = {
            id: event.stepID,
            kind,
            toolName: event.tool,
            title: formatStepTitle(kind, event.tool, event.input),
            input: event.input,
            output: "",
            isError: false,
            startedAt: event.timestamp,
            children: [],
            pinned: false,
            highlights: [],
          };
          this.attachStep(turn, step, event.parentStepID);
        }
        break;
      }

      case "ToolResult": {
        const turn = this.getOrCreateTurn(event.turnID);
        const step = findStepRecursive(turn.steps, event.stepID);
        if (step) {
          step.output = event.output;
          step.isError = event.isError;
          step.exitCode = event.exitCode;
          step.durationMs = event.durationMs;
          if (turn.pendingPermissions) {
            turn.pendingPermissions = turn.pendingPermissions.filter(
              (p) => p.stepID !== event.stepID,
            );
            turn.pendingPermission = turn.pendingPermissions[0];
          } else if (turn.pendingPermission?.stepID === event.stepID) {
            turn.pendingPermission = undefined;
          }
        } else {
          // Result without prior ToolCall (e.g., partial transcript) -> keep as 'other' step
          const orphan: StepNode = {
            id: event.stepID,
            kind: "other",
            toolName: "ToolResult",
            title: `ToolResult (${event.stepID})`,
            input: {},
            output: event.output,
            isError: event.isError,
            exitCode: event.exitCode,
            durationMs: event.durationMs,
            startedAt: turn.startedAt,
            children: [],
            pinned: false,
            highlights: [],
          };
          turn.steps.push(orphan);
        }
        break;
      }

      case "PermissionAsk": {
        const turn = this.getOrCreateTurn(event.turnID);
        const perm = {
          requestID: event.requestID,
          stepID: event.stepID,
          tool: event.tool,
          input: event.input,
        };
        if (!turn.pendingPermissions) {
          turn.pendingPermissions = [];
        }
        if (!turn.pendingPermissions.some((p) => p.requestID === perm.requestID)) {
          turn.pendingPermissions.push(perm);
        }
        turn.pendingPermission = turn.pendingPermissions[0];
        break;
      }

      case "AssistantText": {
        const turn = this.getOrCreateTurn(event.turnID, event.timestamp);
        if (event.parentStepID) {
          const parent = findStepRecursive(turn.steps, event.parentStepID);
          if (parent) {
            parent.output = parent.output ? `${parent.output}\n${event.text}` : event.text;
          }
          break;
        }
        if (event.isFinal) {
          turn.reply = event.text;
          if (turn.status === "running") {
            turn.status = "done";
          }
          if (event.timestamp) {
            turn.endedAt = event.timestamp;
          }
        } else {
          turn.reply = turn.reply ? `${turn.reply}${event.text}` : event.text;
        }
        break;
      }

      case "TurnCompleted": {
        const turn = this.getOrCreateTurn(event.turnID);
        turn.usage = {
          inputTokens: event.usage.inputTokens,
          outputTokens: event.usage.outputTokens,
          cacheRead: event.usage.cacheRead,
        };
        if (event.costUSD !== undefined) {
          turn.costUSD = event.costUSD;
        }
        turn.durationMs = event.durationMs;
        if (event.timestamp) {
          turn.endedAt = event.timestamp;
        } else if (!turn.endedAt && event.durationMs > 0 && turn.startedAt) {
          const startMs = Date.parse(turn.startedAt);
          if (Number.isFinite(startMs)) {
            turn.endedAt = new Date(startMs + event.durationMs).toISOString();
          }
        }
        turn.status = event.status ?? (turn.errorMessage ? "error" : "done");
        turn.pendingPermission = undefined;
        turn.pendingPermissions = undefined;
        this.recalculateTotals();
        break;
      }

      case "Error": {
        const turn = this.getOrCreateTurn(event.turnID);
        turn.errorMessage = event.message;
        if (event.fatal) {
          turn.status = "error";
        }
        turn.pendingPermission = undefined;
        turn.pendingPermissions = undefined;
        break;
      }
    }
  }

  private recalculateTotals(): void {
    const total = emptyUsage();
    let cost = 0;
    for (const turn of this.session.turns) {
      total.inputTokens += turn.usage.inputTokens;
      total.outputTokens += turn.usage.outputTokens;
      total.cacheRead += turn.usage.cacheRead;
      cost += turn.costUSD ?? 0;
    }
    this.session.totalUsage = total;
    this.session.totalCostUSD = cost;
  }
}

/** Group a complete sequence of normalized AgentEvents into a ThreadSession. */
export function groupEvents(
  events: readonly AgentEvent[],
  initial?: { sessionID?: string; backend?: BackendName; model?: string; cwd?: string },
): ThreadSession {
  const grouper = new TurnGrouper(initial);
  for (const event of events) {
    grouper.push(event);
  }
  return grouper.getSession();
}

/** Compute step counts across a turn (flat or recursive). */
export function summarizeTurnSteps(turn: ThreadTurn): StepSummaryCounts {
  const counts: StepSummaryCounts = {
    total: 0,
    thinking: 0,
    read: 0,
    edit: 0,
    write: 0,
    bash: 0,
    search: 0,
    mcp: 0,
    subagent: 0,
    other: 0,
    errors: 0,
    durationMs: turn.durationMs ?? 0,
  };

  for (const step of turn.steps) {
    counts.total++;
    counts[step.kind]++;
    if (step.isError || (step.exitCode !== undefined && step.exitCode !== 0)) {
      counts.errors++;
    }
  }

  if (!counts.durationMs && turn.startedAt && turn.endedAt) {
    const start = Date.parse(turn.startedAt);
    const end = Date.parse(turn.endedAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      counts.durationMs = end - start;
    }
  }

  return counts;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? `${count} ${singular}` : `${count} ${pluralForm}`;
}

/** Format a collapsed summary line like "4 steps · 1 read · 1 edit · 1 bash (10.0s)". */
export function formatStepSummary(turn: ThreadTurn): string {
  const c = summarizeTurnSteps(turn);
  const parts: string[] = [plural(c.total, "step")];
  if (c.read > 0) parts.push(plural(c.read, "read"));
  if (c.edit > 0) parts.push(plural(c.edit, "edit"));
  if (c.write > 0) parts.push(plural(c.write, "write"));
  if (c.bash > 0) parts.push(`${c.bash} bash`);
  if (c.search > 0) parts.push(plural(c.search, "search", "searches"));
  if (c.subagent > 0) parts.push(plural(c.subagent, "subagent"));
  if (c.mcp > 0) parts.push(`${c.mcp} mcp`);
  if (c.other > 0) parts.push(`${c.other} other`);
  if (c.errors > 0) parts.push(plural(c.errors, "error"));

  let line = parts.join(" · ");
  if (c.durationMs > 0) {
    line += ` (${(c.durationMs / 1000).toFixed(1)}s)`;
  }
  return line;
}
