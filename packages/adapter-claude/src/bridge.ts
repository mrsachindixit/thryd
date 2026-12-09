import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import type { AgentEvent } from "@thryd/core";
import { type ClaudeParserState, createClaudeParserState, parseClaudeRecord } from "./parser.js";

export interface ClaudeBridgeOptions {
  cwd: string;
  resumeSessionID?: string;
  claudeBin?: string;
  extraArgs?: string[];
}

export interface PermissionDecision {
  requestID: string;
  allow: boolean;
  message?: string;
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
    if (this.options.resumeSessionID) {
      args.push("--resume", this.options.resumeSessionID);
    }
    if (this.options.extraArgs) {
      args.push(...this.options.extraArgs);
    }

    this.proc = spawn(bin, args, {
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
      request_id: decision.requestID,
      response: decision.allow
        ? { behavior: "allow" }
        : { behavior: "deny", message: decision.message ?? "Denied by user in thryd" },
    });
    this.proc.stdin.write(`${payload}\n`);
  }

  interrupt(): void {
    if (!this.proc || this.closed) return;
    try {
      const payload = JSON.stringify({
        type: "control_request",
        subtype: "interrupt",
        request_id: `int-${Date.now()}`,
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
