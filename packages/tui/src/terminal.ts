import { execFile } from "node:child_process";
import type { ScreenBuffer } from "./screen.js";

/** Copy text using OSC 52 and native OS clipboard fallback. */
export function copyToClipboard(text: string): void {
  // OSC 52
  const b64 = Buffer.from(text, "utf8").toString("base64");
  if (process.stdout.isTTY) {
    process.stdout.write(`\x1b]52;c;${b64}\x07`);
  }

  // Native fallback
  const cmd =
    process.platform === "win32"
      ? { bin: "clip", args: [] }
      : process.platform === "darwin"
        ? { bin: "pbcopy", args: [] }
        : { bin: "xclip", args: ["-selection", "clipboard"] };

  try {
    const child = execFile(cmd.bin, cmd.args, { windowsHide: true }, () => undefined);
    child.stdin?.write(text);
    child.stdin?.end();
  } catch {
    // OSC 52 already attempted
  }
}

/** Ring terminal bell and send OSC 9 notification for watchlist bell rules. */
export function sendNotification(title: string): void {
  if (process.stdout.isTTY) {
    process.stdout.write(`\x07\x1b]9;${title}\x07`);
  }
}

export class TerminalHost {
  private prevBuffer: ScreenBuffer | null = null;
  private active = false;
  private onInputCallback: ((chunk: string) => void) | null = null;
  private onResizeCallback: ((width: number, height: number) => void) | null = null;
  private cleanupBound: () => void;
  private dataBound: (buf: Buffer) => void;
  private resizeBound: () => void;

  constructor() {
    this.cleanupBound = () => this.stop();
    this.dataBound = (buf: Buffer) => {
      this.onInputCallback?.(buf.toString("utf8"));
    };
    this.resizeBound = () => {
      const { width, height } = this.getSize();
      this.prevBuffer = null;
      this.onResizeCallback?.(width, height);
    };
  }

  getSize(): { width: number; height: number } {
    return {
      width: Math.max(40, process.stdout.columns || 100),
      height: Math.max(12, process.stdout.rows || 30),
    };
  }

  start(onInput: (chunk: string) => void, onResize: (width: number, height: number) => void): void {
    if (this.active) return;
    this.active = true;
    this.onInputCallback = onInput;
    this.onResizeCallback = onResize;

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.on("data", this.dataBound);
    process.stdout.on("resize", this.resizeBound);
    if (process.platform !== "win32") {
      process.on("SIGWINCH", this.resizeBound);
    }
    process.on("exit", this.cleanupBound);

    // Enter alternate screen, hide cursor, enable SGR mouse + bracketed paste
    process.stdout.write("\x1b[?1049h\x1b[?25l\x1b[?1000;1006h\x1b[?2004h\x1b[2J\x1b[H");
  }

  render(next: ScreenBuffer): void {
    if (!this.active) return;
    const diff = next.diffFrom(this.prevBuffer);
    process.stdout.write(diff);
    this.prevBuffer = next;
  }

  /** Temporarily suspend alternate screen & raw mode to launch $EDITOR. */
  suspendForExternal(fn: () => void): void {
    if (!this.active) {
      fn();
      return;
    }
    process.stdout.write("\x1b[?2004l\x1b[?1000;1006l\x1b[?25h\x1b[?1049l");
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
    try {
      fn();
    } finally {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
      }
      process.stdout.write("\x1b[?1049h\x1b[?25l\x1b[?1000;1006h\x1b[?2004h");
      this.prevBuffer = null;
    }
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    process.stdin.off("data", this.dataBound);
    process.stdout.off("resize", this.resizeBound);
    if (process.platform !== "win32") {
      process.off("SIGWINCH", this.resizeBound);
    }
    process.off("exit", this.cleanupBound);

    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // ignore
      }
    }
    process.stdin.pause();
    process.stdout.write("\x1b[?2004l\x1b[?1000;1006l\x1b[?25h\x1b[0m\x1b[?1049l");
  }
}
