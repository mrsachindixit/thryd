import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { type AgentEvent, resolveExecutable } from "@thryd/core";
import { type AgyParserState, createAgyParserState, parseAgyRecord } from "./parser.js";

export interface AgyBridgeOptions {
  cwd: string;
  agyBin?: string;
  resumeSessionID?: string;
  model?: string;
  mode?: "accept-edits" | "auto" | "plan";
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  extraArgs?: string[];
}

/**
 * Bidirectional streaming JSON bridge for Antigravity CLI:
 * `agy -p --input-format stream-json --output-format stream-json`
 */
export class AgyBridge extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private parserState: AgyParserState = createAgyParserState();
  private options: AgyBridgeOptions;
  private closed = false;

  constructor(options: AgyBridgeOptions) {
    super();
    this.options = options;
    this.parserState.cwd = options.cwd;
    if (options.resumeSessionID) {
      this.parserState.sessionID = options.resumeSessionID;
    }
    if (options.model) {
      this.parserState.model = options.model;
    }
  }

  start(): void {
    const bin = this.options.agyBin ?? "agy";
    // Per agy CLI docs: `--input-format stream-json` MUST be paired with `--output-format stream-json`
    // and MUST NOT pass `-p`. Default to `--mode=accept-edits` so headless file edits don't block on TTY review.
    const args = ["--input-format=stream-json", "--output-format=stream-json"];
    if (this.options.resumeSessionID) {
      args.push(`--resume=${this.options.resumeSessionID}`);
    }
    if (this.options.model) {
      args.push(`--model=${this.options.model}`);
    }
    const mode = this.options.mode ?? "accept-edits";
    args.push(`--mode=${mode}`);
    if (this.options.effort) {
      args.push(`--effort=${this.options.effort}`);
    }
    if (this.options.extraArgs) {
      args.push(...this.options.extraArgs);
    }

    // Keep windowsHide: false with piped stdio on Windows so agy.exe inherits the parent
    // terminal's console instead of detaching (CREATE_NO_WINDOW causes agy's internal child
    // helpers to allocate a brief visible desktop console window on Windows).
    const resolved = resolveExecutable(bin);
    this.proc = spawn(resolved.command, [...resolved.prefixArgs, ...args], {
      cwd: this.options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: false,
    });

    const rl = createInterface({ input: this.proc.stdout, crlfDelay: Number.POSITIVE_INFINITY });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        for (const ev of parseAgyRecord(parsed, this.parserState)) {
          this.emit("event", ev satisfies AgentEvent);
        }
      } catch {
        // ignore non-JSON lines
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
        message: `Failed to spawn agy: ${err.message}`,
        fatal: true,
      } satisfies AgentEvent);
    });

    this.proc.on("exit", (code, signal) => {
      if (!this.closed && code !== 0 && code !== null) {
        this.emit("event", {
          type: "Error",
          turnID: this.parserState.currentTurnID ?? undefined,
          message: stderrBuf.trim() || `agy exited with code ${code} (${signal ?? ""})`,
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
      event: "user",
      message: {
        content: text,
      },
    });
    this.proc.stdin.write(`${payload}\n`);
  }

  interrupt(): void {
    if (!this.proc || this.closed) return;
    try {
      this.proc.kill("SIGINT");
    } catch {
      // ignore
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
