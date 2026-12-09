import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";

export interface ResolvedExecutable {
  command: string;
  prefixArgs: string[];
}

/**
 * Parse an npm-generated Windows `.cmd` shim and extract the underlying `.exe`
 * or Node.js entrypoint so we can spawn it directly with `shell: false` —
 * avoiding `cmd.exe` argument-escaping hazards (BatBadBut / `%VAR%` expansion).
 */
export function resolveWindowsCmdShim(cmdPath: string): ResolvedExecutable | null {
  try {
    const raw = readFileSync(cmdPath, "utf8");
    const baseDir = dirname(cmdPath);

    // Pattern 1: "%dp0%\...\something.exe" or "%~dp0..\Code.exe"
    const exeMatch = raw.match(/"%(?:~dp0|dp0%)\\?([^"]+\.exe)"/i);
    if (exeMatch?.[1]) {
      const target = resolve(baseDir, exeMatch[1].replace(/\\/g, "/"));
      if (existsSync(target)) {
        return { command: target, prefixArgs: [] };
      }
    }

    // Pattern 2: "%_prog%" "%dp0%\...\cli.js" or "%node%" "%~dp0pi-launcher.js"
    const jsMatch = raw.match(/"%(?:~dp0|dp0%)\\?([^"]+\.(?:cjs|mjs|js))"/i);
    if (jsMatch?.[1]) {
      const script = resolve(baseDir, jsMatch[1].replace(/\\/g, "/"));
      if (existsSync(script)) {
        const localNode = join(baseDir, "node.exe");
        return {
          command: existsSync(localNode) ? localNode : process.execPath,
          prefixArgs: [script],
        };
      }
    }
  } catch {
    // Fall through if shim cannot be read
  }
  return null;
}

const resolvedCache = new Map<string, ResolvedExecutable>();

/**
 * Resolve a CLI command name into a direct executable + prefix args suitable
 * for `spawn(command, [...prefixArgs, ...args], { shell: false })`.
 *
 * On POSIX, returns `{ command: bin, prefixArgs: [] }` directly.
 * On Windows, resolves `.exe` directly or unwraps `.cmd` shims (`%dp0%` and `%~dp0`)
 * into their underlying `.exe` or `node.exe <script.js>` so untrusted arguments never pass
 * through `cmd.exe`. Results are cached per command name.
 */
export function resolveExecutable(bin: string): ResolvedExecutable {
  if (process.platform !== "win32") {
    return { command: bin, prefixArgs: [] };
  }
  const cached = resolvedCache.get(bin);
  if (cached) return cached;

  const store = (res: ResolvedExecutable): ResolvedExecutable => {
    resolvedCache.set(bin, res);
    return res;
  };

  // If caller already passed an explicit path to a .cmd shim, unwrap it directly
  const ext = extname(bin).toLowerCase();
  if ((ext === ".cmd" || ext === ".bat") && existsSync(bin)) {
    const unwrapped = resolveWindowsCmdShim(bin);
    if (unwrapped) return store(unwrapped);
  }
  if (ext === ".exe" && existsSync(bin)) {
    return store({ command: bin, prefixArgs: [] });
  }

  try {
    const output = execFileSync("where", [bin], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const candidates = output
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    // Prefer native .exe first
    const exe = candidates.find((c) => c.toLowerCase().endsWith(".exe") && existsSync(c));
    if (exe) {
      return store({ command: exe, prefixArgs: [] });
    }

    // Otherwise unwrap .cmd / .bat shim directly to target .exe or node.exe + script
    for (const c of candidates) {
      const lower = c.toLowerCase();
      if ((lower.endsWith(".cmd") || lower.endsWith(".bat")) && existsSync(c)) {
        const unwrapped = resolveWindowsCmdShim(c);
        if (unwrapped) return store(unwrapped);
      }
    }
  } catch {
    // Not found via where; let spawn surface ENOENT cleanly
  }

  return { command: bin, prefixArgs: [] };
}

/**
 * Split a `$VISUAL` / `$EDITOR` command string (e.g. `code -w`, `"/opt/editor/bin" --wait`)
 * into `{ cmd, baseArgs }` safely without invoking a shell.
 */
export function parseCommandString(raw: string): { cmd: string; baseArgs: string[] } {
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) tokens.push(cur);
  const [cmd = "", ...baseArgs] = tokens;
  return { cmd, baseArgs };
}
