import { execFile, execFileSync } from "node:child_process";
import type { ScreenBuffer } from "./screen.js";

/** Read plain text from the OS clipboard (Windows PowerShell / macOS pbpaste / Linux xclip|wl-paste). */
export function pasteFromClipboard(): string {
  try {
    if (process.platform === "win32") {
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"],
        { encoding: "utf8", windowsHide: true, timeout: 2500 },
      );
      return out.replace(/\r\n/g, "\n").replace(/\n$/, "");
    }
    if (process.platform === "darwin") {
      return execFileSync("pbpaste", [], { encoding: "utf8", timeout: 2000 });
    }
    try {
      return execFileSync("xclip", ["-o", "-selection", "clipboard"], {
        encoding: "utf8",
        timeout: 2000,
      });
    } catch {
      return execFileSync("wl-paste", ["--no-newline"], { encoding: "utf8", timeout: 2000 });
    }
  } catch {
    return "";
  }
}

/** Copy text using OSC 52 and native OS clipboard (UTF-16LE BOM for Windows clip.exe). */
export function copyToClipboard(text: string): void {
  // OSC 52 (works over SSH/tmux/modern terminals)
  const b64 = Buffer.from(text, "utf8").toString("base64");
  if (process.stdout.isTTY) {
    process.stdout.write(`\x1b]52;c;${b64}\x07`);
  }

  // Native OS clipboard
  if (process.platform === "win32") {
    try {
      const utf16leBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
      execFileSync("clip", [], {
        input: utf16leBom,
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
        timeout: 1500,
      });
      return;
    } catch {
      // Fallback to async execFile if sync timed out or denied
    }
  }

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
  private mouseEnabled = true;
  private pasteBuffer: string | null = null;
  private onInputCallback: ((chunk: string) => void) | null = null;
  private onResizeCallback: ((width: number, height: number) => void) | null = null;
  private cleanupBound: () => void;
  private dataBound: (buf: Buffer) => void;
  private resizeBound: () => void;

  constructor() {
    this.cleanupBound = () => this.stop();
    this.dataBound = (buf: Buffer) => {
      const text = buf.toString("utf8");
      // Reassemble bracketed paste sequences that arrive split across stdin chunks
      if (this.pasteBuffer !== null) {
        this.pasteBuffer += text;
        const endIdx = this.pasteBuffer.indexOf("\x1b[201~");
        if (endIdx !== -1) {
          const complete = this.pasteBuffer.slice(0, endIdx + 6);
          const rest = this.pasteBuffer.slice(endIdx + 6);
          this.pasteBuffer = null;
          this.onInputCallback?.(complete);
          if (rest) this.onInputCallback?.(rest);
        }
        return;
      }
      const startIdx = text.indexOf("\x1b[200~");
      if (startIdx !== -1 && text.indexOf("\x1b[201~", startIdx + 6) === -1) {
        const before = text.slice(0, startIdx);
        if (before) this.onInputCallback?.(before);
        this.pasteBuffer = text.slice(startIdx);
        return;
      }
      this.onInputCallback?.(text);
    };
    this.resizeBound = () => {
      const { width, height } = this.getSize();
      this.prevBuffer = null;
      this.onResizeCallback?.(width, height);
    };
  }

  /** Toggle SGR mouse tracking (click + button-drag) so users can switch between clickable menus and raw terminal drag-select. */
  setMouseCapture(enabled: boolean): void {
    this.mouseEnabled = enabled;
    if (!this.active) return;
    process.stdout.write(enabled ? "\x1b[?1000;1002;1006h" : "\x1b[?1000;1002;1006l");
  }

  isMouseCaptureEnabled(): boolean {
    return this.mouseEnabled;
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

    // Enter alternate screen, hide cursor, enable SGR mouse (click + drag) + bracketed paste
    process.stdout.write("\x1b[?1049h\x1b[?25l\x1b[?1000;1002;1006h\x1b[?2004h\x1b[2J\x1b[H");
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
    process.stdout.write("\x1b[?2004l\x1b[?1000;1002;1006l\x1b[?25h\x1b[?1049l");
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
    try {
      fn();
    } finally {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
      }
      process.stdout.write(
        this.mouseEnabled
          ? "\x1b[?1049h\x1b[?25l\x1b[?1000;1002;1006h\x1b[?2004h"
          : "\x1b[?1049h\x1b[?25l\x1b[?2004h",
      );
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
    process.stdout.write("\x1b[?2004l\x1b[?1000;1002;1006l\x1b[?25h\x1b[0m\x1b[?1049l");
  }
}
