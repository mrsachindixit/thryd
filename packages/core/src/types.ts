export type BackendName = "claude" | "pi" | "opencode" | "agy";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
}

export type AgentEvent =
  | {
      type: "SessionStarted";
      sessionID: string;
      backend: BackendName;
      model: string;
      cwd: string;
      slashCommands?: string[];
    }
  | {
      type: "UserPrompt";
      turnID: string;
      text: string;
      timestamp: string;
    }
  | {
      type: "Thinking";
      turnID: string;
      stepID: string;
      parentStepID?: string;
      text: string;
      timestamp: string;
    }
  | {
      type: "ToolCall";
      turnID: string;
      stepID: string;
      parentStepID?: string;
      tool: string;
      input: unknown;
      timestamp: string;
    }
  | {
      type: "ToolResult";
      turnID: string;
      stepID: string;
      output: string;
      isError: boolean;
      exitCode?: number;
      durationMs?: number;
    }
  | {
      type: "PermissionAsk";
      turnID: string;
      stepID: string;
      tool: string;
      input: unknown;
      requestID: string;
    }
  | {
      type: "AssistantText";
      turnID: string;
      parentStepID?: string;
      text: string;
      isFinal: boolean;
      timestamp?: string;
    }
  | {
      type: "TurnCompleted";
      turnID: string;
      usage: TokenUsage;
      costUSD?: number;
      durationMs: number;
      status?: "done" | "error" | "interrupted";
      timestamp?: string;
    }
  | {
      type: "ContextCompacted";
      summary?: string;
      timestamp?: string;
    }
  | {
      type: "Error";
      turnID?: string;
      message: string;
      fatal: boolean;
    };

export type StepKind =
  | "thinking"
  | "read"
  | "edit"
  | "write"
  | "bash"
  | "search"
  | "mcp"
  | "subagent"
  | "other";

export type TurnStatus = "running" | "done" | "error" | "interrupted";

export interface HighlightMatch {
  ruleName: string;
  color: string;
  pinWhenCollapsed: boolean;
  bell: boolean;
  autoExpand?: boolean;
}

export interface StepNode {
  id: string;
  kind: StepKind;
  toolName: string;
  title: string;
  input: unknown;
  output: string;
  isError: boolean;
  exitCode?: number;
  durationMs?: number;
  startedAt: string;
  children: StepNode[];
  pinned: boolean;
  highlights: HighlightMatch[];
}

export interface GitSnapshotRef {
  beforeRef?: string;
  afterRef?: string;
  beforeTree?: string;
  afterTree?: string;
}

export interface PendingPermission {
  requestID: string;
  stepID: string;
  tool: string;
  input: unknown;
}

export interface ThreadTurn {
  id: string;
  index: number;
  prompt: string;
  steps: StepNode[];
  reply: string;
  status: TurnStatus;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  usage: TokenUsage;
  costUSD?: number;
  errorMessage?: string;
  pendingPermission?: PendingPermission;
  pendingPermissions?: PendingPermission[];
  gitSnapshot?: GitSnapshotRef;
  compactedBefore?: boolean;
  compactionNote?: string;
}

export interface ThreadSession {
  sessionID: string;
  backend: BackendName;
  model: string;
  cwd: string;
  turns: ThreadTurn[];
  totalUsage: TokenUsage;
  totalCostUSD: number;
}

export interface StepSummaryCounts {
  total: number;
  thinking: number;
  read: number;
  edit: number;
  write: number;
  bash: number;
  search: number;
  mcp: number;
  subagent: number;
  other: number;
  errors: number;
  durationMs: number;
}
