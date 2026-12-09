import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import type { AgentEvent } from "@thryd/core";
import { type PiParserState, createPiParserState, parsePiRecord } from "./parser.js";

export interface PiBridgeOptions {
  cwd: string;
  piBin?: string;
  sessionFile?: string;
  extraArgs?: string[];
}

/**
 * Bidirectional JSONL RPC bridge for `pi --mode rpc`.
 * Uses strict `\n`-delimited framing per Pi's RPC specification.
 */
export class PiBridge extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private state: PiParserState = createPiParserState();
  private options: PiBridgeOptions;
  private reqCounter = 0;
  private closed = false;
  private lineBuffer = "";

  constructor(options: PiBridgeOptions) {
    super();
    this.options = options;
  }

  start(): void {
    const bin = this.options.piBin ?? "pi";
    const args = ["--mode", "rpc"];
    if (this.options.sessionFile) {
      args.push("--session", this.options.sessionFile);
    }
    if (this.options.extraArgs) {
      args.push(...this.options.extraArgs);
    }

    // On Windows, invoke via cmd.exe with shell:false to run .cmd shims without Node DEP0190 warnings
    const isWin = process.platform === "win32";
    const spawnBin = isWin ? (process.env.ComSpec ?? "cmd.exe") : bin;
    const spawnArgs = isWin ? ["/d", "/c", bin, ...args] : args;

    this.proc = spawn(spawnBin, spawnArgs, {
      cwd: this.options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });

    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.lineBuffer += chunk.toString("utf8");
      let nlIdx = this.lineBuffer.indexOf("\n");
      while (nlIdx !== -1) {
        const line = this.lineBuffer.slice(0, nlIdx).replace(/\r$/, "").trim();
        this.lineBuffer = this.lineBuffer.slice(nlIdx + 1);
        if (line) {
          try {
            const parsed = JSON.parse(line) as unknown;
            for (const ev of parsePiRecord(parsed, this.state)) {
              this.emit("event", ev satisfies AgentEvent);
            }
          } catch {
            // ignore non-JSON lines
          }
        }
        nlIdx = this.lineBuffer.indexOf("\n");
      }
    });

    let stderr = "";
    this.proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      const firstLine = text.trim().split(/\r?\n/)[0]?.trim();
      if (firstLine && /warning|error|no models|unauthorized|login/i.test(firstLine)) {
        this.emit("event", {
          type: "Error",
          turnID: this.state.currentTurnID ?? undefined,
          message: `pi: ${firstLine}`,
          fatal: false,
        } satisfies AgentEvent);
      }
    });

    this.proc.on("error", (err) => {
      this.emit("event", {
        type: "Error",
        turnID: this.state.currentTurnID ?? undefined,
        message: `Failed to spawn pi: ${err.message}`,
        fatal: true,
      } satisfies AgentEvent);
    });

    this.proc.on("exit", (code, signal) => {
      if (!this.closed && code !== 0 && code !== null) {
        this.emit("event", {
          type: "Error",
          turnID: this.state.currentTurnID ?? undefined,
          message: stderr.trim() || `pi exited with code ${code} (${signal ?? ""})`,
          fatal: true,
        } satisfies AgentEvent);
      }
      this.emit("exit", code, signal);
    });
  }

  sendPrompt(text: string): void {
    if (!this.proc || this.closed) return;
    const turnID = `turn-${++this.state.turnCounter}`;
    this.state.currentTurnID = turnID;
    this.emit("event", {
      type: "UserPrompt",
      turnID,
      text,
      timestamp: new Date().toISOString(),
    } satisfies AgentEvent);

    const cmd = JSON.stringify({
      id: `req-${++this.reqCounter}`,
      type: "prompt",
      message: text,
    });
    this.proc.stdin.write(`${cmd}\n`);
  }

  sendPermissionResponse(decision: { requestID: string; allow: boolean; message?: string }): void {
    if (!this.proc || this.closed) return;
    const cmd = JSON.stringify({
      type: "extension_ui_response",
      id: decision.requestID,
      confirmed: decision.allow,
      cancelled: !decision.allow,
    });
    this.proc.stdin.write(`${cmd}\n`);
  }

  interrupt(): void {
    if (!this.proc || this.closed) return;
    const cmd = JSON.stringify({
      id: `req-${++this.reqCounter}`,
      type: "abort",
    });
    this.proc.stdin.write(`${cmd}\n`);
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
