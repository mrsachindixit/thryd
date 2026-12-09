import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { type AgentEvent, resolveExecutable } from "@thryd/core";
import { type ClaudeParserState, createClaudeParserState, parseClaudeRecord } from "./parser.js";

export interface ClaudeBridgeOptions {
  cwd: string;
  resumeSessionID?: string;
  claudeBin?: string;
  model?: string;
  permissionMode?: string;
  extraArgs?: string[];
}

export interface PermissionDecision {
  requestID: string;
  allow: boolean;
  message?: string;
  updatedInput?: unknown;
}

/**
 * Bidirectional streaming bridge to `claude -p --output-format stream-json --input-format stream-json`.
 */
export class ClaudeBridge extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private parserState: ClaudeParserState = createClaudeParserState();
  private options: ClaudeBridgeOptions;
  private closed = false;

  constructor(options: ClaudeBridgeOptions) {
    super();
    this.options = options;
  }

  start(): void {
    const bin = this.options.claudeBin ?? "claude";
    const extra = this.options.extraArgs ?? [];
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--input-format",
      "stream-json",
      "--verbose",
      "--permission-prompts",
      "host",
      "--include-partial-messages",
      "--forward-subagent-text",
    ];
    // Route tool permission prompts over stdio control_request/control_response so
    // thryd's inline APPROVAL card works for Write/Edit/Bash instead of silent auto-deny.
    if (!extra.includes("--permission-prompt-tool")) {
      args.push("--permission-prompt-tool", "stdio");
    }
    if (this.options.permissionMode && !extra.includes("--permission-mode")) {
      args.push("--permission-mode", this.options.permissionMode);
      if (
        this.options.permissionMode === "bypassPermissions" &&
        !extra.includes("--allow-dangerously-skip-permissions")
      ) {
        args.push("--allow-dangerously-skip-permissions");
      }
    }
    if (this.options.model && !extra.includes("--model")) {
      args.push("--model", this.options.model);
    }
    if (this.options.resumeSessionID) {
      args.push("--resume", this.options.resumeSessionID);
    }
    if (extra.length > 0) {
      args.push(...extra);
    }

    const resolved = resolveExecutable(bin);
    this.proc = spawn(resolved.command, [...resolved.prefixArgs, ...args], {
      cwd: this.options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });

    const rl = createInterface({ input: this.proc.stdout, crlfDelay: Number.POSITIVE_INFINITY });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        const events = parseClaudeRecord(parsed, this.parserState);
        for (const ev of events) {
          this.emit("event", ev satisfies AgentEvent);
        }
      } catch {
        // Ignore non-JSON noise lines
      }
    });

    let stderrBuf = "";
    this.proc.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
    });

    this.proc.on("error", (err) => {
      this.emit("event", {
        type: "Error",
        turnID: this.parserState.currentTurnID ?? undefined,
        message: `Failed to spawn claude: ${err.message}`,
        fatal: true,
      } satisfies AgentEvent);
    });

    this.proc.on("exit", (code, signal) => {
      if (!this.closed && code !== 0 && code !== null) {
        this.emit("event", {
          type: "Error",
          turnID: this.parserState.currentTurnID ?? undefined,
          message: stderrBuf.trim() || `claude exited with code ${code} (${signal ?? ""})`,
          fatal: true,
        } satisfies AgentEvent);
      }
      this.emit("exit", code, signal);
    });
  }

  sendPrompt(text: string): void {
    if (!this.proc || this.closed) return;
    const turnID = `turn-${++this.parserState.turnCounter}`;
    this.parserState.currentTurnID = turnID;
    this.emit("event", {
      type: "UserPrompt",
      turnID,
      text,
      timestamp: new Date().toISOString(),
    } satisfies AgentEvent);

    const payload = JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [{ type: "text", text }],
      },
    });
    this.proc.stdin.write(`${payload}\n`);
  }

  sendPermissionResponse(decision: PermissionDecision): void {
    if (!this.proc || this.closed) return;
    const payload = JSON.stringify({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: decision.requestID,
        response: decision.allow
          ? { behavior: "allow", updatedInput: decision.updatedInput ?? {} }
          : { behavior: "deny", message: decision.message ?? "Denied by user in thryd" },
      },
    });
    this.proc.stdin.write(`${payload}\n`);
  }

  /** Dynamically switch Claude Code's permission mode mid-session via stream-json control_request. */
  setPermissionMode(mode: string): void {
    if (!this.proc || this.closed) return;
    const payload = JSON.stringify({
      type: "control_request",
      request_id: `mode-${Date.now()}`,
      request: {
        subtype: "set_permission_mode",
        mode,
      },
    });
    this.proc.stdin.write(`${payload}\n`);
  }

  interrupt(): void {
    if (!this.proc || this.closed) return;
    try {
      const payload = JSON.stringify({
        type: "control_request",
        request_id: `int-${Date.now()}`,
        request: {
          subtype: "interrupt",
        },
      });
      this.proc.stdin.write(`${payload}\n`);
    } catch {
      this.proc.kill("SIGINT");
    }
  }

  close(): void {
    this.closed = true;
    if (this.proc) {
      try {
        this.proc.stdin.end();
      } catch {
        // ignore
      }
      this.proc.kill("SIGTERM");
      this.proc = null;
    }
  }
}
