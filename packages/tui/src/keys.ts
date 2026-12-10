export interface MouseEvent {
  button: "left" | "middle" | "right" | "wheelUp" | "wheelDown";
  x: number; // 0-based column
  y: number; // 0-based row
  release: boolean;
  drag?: boolean;
}

export interface KeyEvent {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  raw: string;
  mouse?: MouseEvent;
  paste?: string;
}

const CTRL_MAP: Record<number, string> = {
  1: "a",
  2: "b",
  3: "c",
  4: "d",
  5: "e",
  6: "f",
  7: "g",
  8: "backspace",
  9: "tab",
  10: "enter",
  11: "k",
  12: "l",
  13: "enter",
  14: "n",
  15: "o",
  16: "p",
  17: "q",
  18: "r",
  19: "s",
  20: "t",
  21: "u",
  22: "v",
  23: "w",
  24: "x",
  25: "y",
  26: "z",
};

/** Parse raw stdin buffer chunks into normalized KeyEvents (including SGR mouse & bracketed paste). */
export function parseKeyEvents(data: string): KeyEvent[] {
  const events: KeyEvent[] = [];
  let i = 0;

  while (i < data.length) {
    // Bracketed paste: \x1b[200~ ... \x1b[201~
    if (data.startsWith("\x1b[200~", i)) {
      const end = data.indexOf("\x1b[201~", i + 6);
      if (end !== -1) {
        const paste = data.slice(i + 6, end);
        events.push({ key: "paste", ctrl: false, alt: false, shift: false, raw: paste, paste });
        i = end + 6;
        continue;
      }
    }

    // SGR mouse: \x1b[<b;x;yM or m
    if (data.startsWith("\x1b[<", i)) {
      const m = /^<(\d+);(\d+);(\d+)([Mm])/.exec(data.slice(i + 2));
      if (m) {
        const code = Number.parseInt(m[1]!, 10);
        const x = Number.parseInt(m[2]!, 10) - 1;
        const y = Number.parseInt(m[3]!, 10) - 1;
        const release = m[4] === "m";
        const drag = (code & 32) !== 0;
        const baseBtn = code & 3;
        let button: MouseEvent["button"] = "left";
        if (code === 64) button = "wheelUp";
        else if (code === 65) button = "wheelDown";
        else if (baseBtn === 1) button = "middle";
        else if (baseBtn === 2) button = "right";
        const fullLen = 2 + m[0].length;
        // Ignore pure hover motion with no button held (baseBtn === 3 && drag)
        if (!(drag && baseBtn === 3)) {
          events.push({
            key: "mouse",
            ctrl: false,
            alt: false,
            shift: false,
            raw: data.slice(i, i + fullLen),
            mouse: { button, x, y, release, drag },
          });
        }
        i += fullLen;
        continue;
      }
    }

    // CSI escape sequences
    if (data[i] === "\x1b" && data[i + 1] === "[") {
      const csi = /^([0-9;]*)([A-Za-z~])/.exec(data.slice(i + 2));
      if (csi) {
        const params = csi[1] ?? "";
        const final = csi[2]!;
        const modParts = params.split(";");
        const mod = modParts.length > 1 ? Number.parseInt(modParts[1] ?? "1", 10) : 1;
        const shift = (mod - 1) % 2 === 1;
        const alt = ((mod - 1) >> 1) % 2 === 1;
        const ctrl = ((mod - 1) >> 2) % 2 === 1;

        let key = final;
        if (final === "A") key = "up";
        else if (final === "B") key = "down";
        else if (final === "C") key = "right";
        else if (final === "D") key = "left";
        else if (final === "H") key = "home";
        else if (final === "F") key = "end";
        else if (final === "Z") {
          key = "tab";
        } else if (final === "~") {
          const code = modParts[0];
          if (code === "5") key = "pageup";
          else if (code === "6") key = "pagedown";
          else if (code === "3") key = "delete";
          else if (code === "1" || code === "7") key = "home";
          else if (code === "4" || code === "8") key = "end";
          else if (code === "11") key = "f1";
        } else if (final === "u" && modParts[0]) {
          // Kitty / CSI u keyboard protocol (e.g. Shift+Enter 13;2u, Ctrl+Shift+F 102;6u / 70;6u)
          const cp = Number.parseInt(modParts[0], 10);
          if (cp === 13) key = "enter";
          else if (cp >= 32 && cp <= 126) key = String.fromCharCode(cp).toLowerCase();
        } else if (final === "P") {
          key = "f1";
        }

        const fullLen = 2 + csi[0].length;
        events.push({
          key,
          ctrl,
          alt,
          shift: shift || final === "Z",
          raw: data.slice(i, i + fullLen),
        });
        i += fullLen;
        continue;
      }
    }

    // SS3 F1 (\x1bOP)
    if (data.startsWith("\x1bOP", i)) {
      events.push({ key: "f1", ctrl: false, alt: false, shift: false, raw: "\x1bOP" });
      i += 3;
      continue;
    }

    // Alt + key (\x1b followed by char)
    if (data[i] === "\x1b" && i + 1 < data.length) {
      const next = data[i + 1]!;
      const key = next === "\r" || next === "\n" ? "enter" : next;
      events.push({ key, ctrl: false, alt: true, shift: false, raw: `\x1b${next}` });
      i += 2;
      continue;
    }

    const code = data.charCodeAt(i);
    if (code === 27) {
      events.push({ key: "escape", ctrl: false, alt: false, shift: false, raw: "\x1b" });
      i++;
      continue;
    }
    if (code === 127) {
      events.push({ key: "backspace", ctrl: false, alt: false, shift: false, raw: data[i]! });
      i++;
      continue;
    }
    if (code === 9) {
      events.push({ key: "tab", ctrl: false, alt: false, shift: false, raw: "\t" });
      i++;
      continue;
    }
    if (code === 13 || code === 10) {
      events.push({ key: "enter", ctrl: false, alt: false, shift: false, raw: data[i]! });
      i++;
      continue;
    }
    if (code >= 1 && code <= 26) {
      const mapped = CTRL_MAP[code] ?? String.fromCharCode(code + 96);
      events.push({
        key: mapped,
        ctrl: mapped !== "backspace" && mapped !== "tab" && mapped !== "enter",
        alt: false,
        shift: false,
        raw: data[i]!,
      });
      i++;
      continue;
    }

    const ch = data[i]!;
    events.push({
      key: ch,
      ctrl: false,
      alt: false,
      shift: ch.length === 1 && ch >= "A" && ch <= "Z",
      raw: ch,
    });
    i++;
  }

  return events;
}
