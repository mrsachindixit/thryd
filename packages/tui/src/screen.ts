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
    this.cells[y * this.width + x] = { ch, styleKey: makeStyleKey(style) };
  }

  writeText(x: number, y: number, text: string, style?: TextStyle, maxWidth?: number): number {
    if (y < 0 || y >= this.height) return 0;
    const styleKey = makeStyleKey(style);
    const limit = maxWidth !== undefined ? Math.min(this.width, x + maxWidth) : this.width;
    let col = x;

    for (const ch of text) {
      if (col >= limit) break;
      if (ch === "\n" || ch === "\r") continue;
      if (col >= 0) {
        this.cells[y * this.width + col] = { ch, styleKey };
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
