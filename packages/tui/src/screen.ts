export interface TextStyle {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  inverse?: boolean;
}

export interface ScreenCell {
  ch: string;
  styleKey: string;
}

function makeStyleKey(style?: TextStyle): string {
  if (!style) return "";
  let key = "";
  if (style.bold) key += "\x1b[1m";
  if (style.dim) key += "\x1b[2m";
  if (style.inverse) key += "\x1b[7m";
  if (style.fg) key += style.fg;
  if (style.bg) key += style.bg;
  return key;
}

/**
 * Deterministic 2D character-cell screen buffer with line/cell differential ANSI output
 * and synchronized CSI 2026 updates.
 */
/**
 * Strip untrusted ANSI/OSC/DCS/C0/C1 terminal control sequences and expand tabs
 * so arbitrary agent output or crafted transcripts can never inject escape codes
 * into the user's terminal.
 */
export function sanitizeTerminalText(text: string): string {
  if (!text) return "";
  const len = text.length;
  let needsClean = false;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      needsClean = true;
      break;
    }
  }
  if (!needsClean) return text;
  let out = "";
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x1b) {
      // Skip ESC sequences: OSC (]), CSI ([), DCS/SOS/PM/APC (P, X, ^, _), or 2-byte ESC
      const next = i + 1 < len ? text.charCodeAt(i + 1) : -1;
      if (next === 0x5d) {
        // OSC: ESC ] ... (BEL or ESC \)
        i += 2;
        while (i < len) {
          const c = text.charCodeAt(i);
          if (c === 0x07) break;
          if (c === 0x1b && i + 1 < len && text.charCodeAt(i + 1) === 0x5c) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (next === 0x5b) {
        // CSI: ESC [ [0x30-0x3f]* [0x20-0x2f]* [0x40-0x7e]
        i += 2;
        while (i < len) {
          const c = text.charCodeAt(i);
          if (c >= 0x40 && c <= 0x7e) break;
          i++;
        }
        continue;
      }
      if (next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
        // DCS / SOS / PM / APC: terminated by ST (ESC \)
        i += 2;
        while (i < len) {
          if (text.charCodeAt(i) === 0x1b && i + 1 < len && text.charCodeAt(i + 1) === 0x5c) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (next >= 0x40 && next <= 0x5f) {
        i++;
      }
      continue;
    }
    if (code === 0x09) {
      out += "  ";
      continue;
    }
    if (code === 0x0a || code === 0x0d) {
      out += text[i]!;
      continue;
    }
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    out += text[i]!;
  }
  return out;
}

function sanitizeCellChar(ch: string): string {
  if (!ch || ch.length === 0) return " ";
  const code = ch.charCodeAt(0);
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
    return " ";
  }
  return ch;
}

export class ScreenBuffer {
  readonly width: number;
  readonly height: number;
  private cells: ScreenCell[];

  constructor(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.cells = Array.from({ length: this.width * this.height }, () => ({
      ch: " ",
      styleKey: "",
    }));
  }

  clear(style?: TextStyle): void {
    const styleKey = makeStyleKey(style);
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = { ch: " ", styleKey };
    }
  }

  fillRow(y: number, ch = " ", style?: TextStyle): void {
    if (y < 0 || y >= this.height) return;
    const styleKey = makeStyleKey(style);
    const start = y * this.width;
    for (let x = 0; x < this.width; x++) {
      this.cells[start + x] = { ch, styleKey };
    }
  }

  setCell(x: number, y: number, ch: string, style?: TextStyle): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    this.cells[y * this.width + x] = { ch: sanitizeCellChar(ch), styleKey: makeStyleKey(style) };
  }

  writeText(x: number, y: number, text: string, style?: TextStyle, maxWidth?: number): number {
    if (y < 0 || y >= this.height) return 0;
    const safe = sanitizeTerminalText(text);
    const styleKey = makeStyleKey(style);
    const limit = maxWidth !== undefined ? Math.min(this.width, x + maxWidth) : this.width;
    let col = x;

    for (const ch of safe) {
      if (col >= limit) break;
      if (ch === "\n" || ch === "\r") continue;
      if (col >= 0) {
        this.cells[y * this.width + col] = { ch: sanitizeCellChar(ch), styleKey };
      }
      col++;
    }
    return col - x;
  }

  getCell(x: number, y: number): ScreenCell | undefined {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return undefined;
    return this.cells[y * this.width + x];
  }

  getRowText(y: number): string {
    if (y < 0 || y >= this.height) return "";
    const start = y * this.width;
    let out = "";
    for (let x = 0; x < this.width; x++) {
      out += this.cells[start + x]!.ch;
    }
    return out;
  }

  /** Plain text snapshot (trimmed trailing spaces per line) for deterministic golden tests. */
  toPlainText(): string {
    const lines: string[] = [];
    for (let y = 0; y < this.height; y++) {
      lines.push(this.getRowText(y).replace(/\s+$/, ""));
    }
    return lines.join("\n");
  }

  /**
   * Compute minimal ANSI diff from `prev` (or full redraw if prev is null / resized).
   * Wraps updates in CSI 2026 synchronized output sequences.
   */
  diffFrom(prev: ScreenBuffer | null): string {
    const fullRedraw = !prev || prev.width !== this.width || prev.height !== this.height;
    let out = "\x1b[?2026h";
    let activeStyle = "";

    if (fullRedraw) {
      out += "\x1b[H\x1b[0m";
    }

    for (let y = 0; y < this.height; y++) {
      const rowOffset = y * this.width;
      let rowDirty = fullRedraw;
      if (!rowDirty && prev) {
        for (let x = 0; x < this.width; x++) {
          const a = this.cells[rowOffset + x]!;
          const b = prev.cells[rowOffset + x]!;
          if (a.ch !== b.ch || a.styleKey !== b.styleKey) {
            rowDirty = true;
            break;
          }
        }
      }
      if (!rowDirty) continue;

      out += `\x1b[${y + 1};1H`;
      for (let x = 0; x < this.width; x++) {
        const cell = this.cells[rowOffset + x]!;
        if (cell.styleKey !== activeStyle) {
          out += "\x1b[0m";
          if (cell.styleKey) {
            out += cell.styleKey;
          }
          activeStyle = cell.styleKey;
        }
        out += cell.ch;
      }
    }

    if (activeStyle) {
      out += "\x1b[0m";
    }
    out += "\x1b[?2026l";
    return out;
  }
}

/** Word-wrap text into lines of at most `maxWidth` characters. */
export function wrapText(text: string, maxWidth: number): string[] {
  const width = Math.max(8, maxWidth);
  const result: string[] = [];
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");

  for (const rawLine of rawLines) {
    if (rawLine.length <= width) {
      result.push(rawLine);
      continue;
    }
    let remaining = rawLine;
    while (remaining.length > width) {
      let breakAt = remaining.lastIndexOf(" ", width);
      if (breakAt <= Math.floor(width * 0.35)) {
        breakAt = width;
      }
      result.push(remaining.slice(0, breakAt).trimEnd());
      remaining = remaining.slice(breakAt).trimStart();
    }
    if (remaining.length > 0 || result.length === 0) {
      result.push(remaining);
    }
  }

  return result.length > 0 ? result : [""];
}
