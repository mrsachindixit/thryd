import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import type { AgentEvent } from "@thryd/core";
import {
  type OpenCodeParserState,
  createOpenCodeParserState,
  parseOpenCodeRecord,
} from "./parser.js";

export interface OpenCodeBridgeOptions {
  cwd: string;
  opencodeBin?: string;
  sessionID?: string;
  model?: string;
  /** Optional running `opencode serve` base URL (e.g. `http://127.0.0.1:4096`) for SSE + permission responses. */
  serverUrl?: string;
  extraArgs?: string[];
}

/**
 * Process bridge driving `opencode run --format json` across turns
 * (with `--session` continuation after the first turn).
 */
export class OpenCodeBridge extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private state: OpenCodeParserState = createOpenCodeParserState();
  private options: OpenCodeBridgeOptions;
  private closed = false;

  constructor(options: OpenCodeBridgeOptions) {
    super();
    this.options = options;
    if (options.sessionID) {
      this.state.sessionID = options.sessionID;
    }
  }

  start(): void {
    this.emit("event", {
      type: "SessionStarted",
      sessionID: this.state.sessionID,
      backend: "opencode",
      model: this.options.model ?? "opencode",
      cwd: this.options.cwd,
    } satisfies AgentEvent);
    this.state.emittedSessionStart = true;
  }

  sendPrompt(text: string): void {
    if (this.closed) return;
    const bin = this.options.opencodeBin ?? "opencode";
    const turnID = `turn-${++this.state.turnCounter}`;
    this.state.currentTurnID = turnID;

    this.emit("event", {
      type: "UserPrompt",
      turnID,
      text,
      timestamp: new Date().toISOString(),
    } satisfies AgentEvent);

    const args = ["run", "--format", "json"];
    if (this.state.sessionID !== "opencode-session") {
      args.push("--session", this.state.sessionID);
    }
    if (this.options.model) {
      args.push("--model", this.options.model);
    }
    if (this.options.extraArgs) {
      args.push(...this.options.extraArgs);
    }
    args.push(text);

    // On Windows, invoke via cmd.exe with shell:false to run npm .cmd shims without Node DEP0190 warnings
    const isWin = process.platform === "win32";
    const spawnBin = isWin ? (process.env.ComSpec ?? "cmd.exe") : bin;
    const spawnArgs = isWin ? ["/d", "/c", bin, ...args] : args;

    this.proc = spawn(spawnBin, spawnArgs, {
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
        for (const ev of parseOpenCodeRecord(parsed, this.state)) {
          this.emit("event", ev satisfies AgentEvent);
        }
      } catch {
        // ignore non-JSON lines
      }
    });

    let stderr = "";
    this.proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    this.proc.on("error", (err) => {
      this.emit("event", {
        type: "Error",
        turnID,
        message: `Failed to spawn opencode: ${err.message}`,
        fatal: true,
      } satisfies AgentEvent);
    });

    this.proc.on("exit", (code) => {
      this.proc = null;
      if (!this.closed && code !== 0 && code !== null) {
        this.emit("event", {
          type: "Error",
          turnID,
          message: stderr.trim() || `opencode exited with code ${code}`,
          fatal: true,
        } satisfies AgentEvent);
      }
    });
  }

  sendPermissionResponse(decision: { requestID: string; allow: boolean; message?: string }): void {
    if (!this.options.serverUrl || this.closed) return;
    const base = this.options.serverUrl.replace(/\/+$/, "");
    const sessionID = encodeURIComponent(this.state.sessionID);
    const permID = encodeURIComponent(decision.requestID);
    void fetch(`${base}/session/${sessionID}/permissions/${permID}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ response: decision.allow ? "once" : "reject" }),
    }).catch(() => {
      // ignore network failure if server closed
    });
  }

  interrupt(): void {
    if (this.proc) {
      this.proc.kill("SIGINT");
    }
  }

  close(): void {
    this.closed = true;
    if (this.proc) {
      this.proc.kill("SIGTERM");
      this.proc = null;
    }
    this.emit("exit", 0, null);
  }
}
