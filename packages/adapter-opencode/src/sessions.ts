import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export interface OpenCodeSessionMeta {
  sessionID: string;
  filePath: string;
  cwd: string;
  title: string;
  updatedAt: number;
  backend: "opencode";
}

/**
 * Default directory where OpenCode stores local session transcripts/exports.
 * Respects `OPENCODE_SESSIONS_DIR`, otherwise `~/.local/share/opencode/sessions`
 * (or `%LOCALAPPDATA%/opencode/sessions` on Windows).
 */
export function getOpenCodeSessionsDir(): string {
  if (process.env.OPENCODE_SESSIONS_DIR) return process.env.OPENCODE_SESSIONS_DIR;
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, "opencode", "sessions");
  }
  return join(homedir(), ".local", "share", "opencode", "sessions");
}

function readOpenCodeSessionHeader(filePath: string): {
  sessionID: string;
  cwd: string;
  title: string;
} {
  let sessionID = basename(filePath).replace(/\.(jsonl|json)$/i, "");
  let cwd = "";
  let title = "";
  try {
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        const props =
          obj.properties && typeof obj.properties === "object"
            ? (obj.properties as Record<string, unknown>)
            : obj;
        const info =
          props.info && typeof props.info === "object"
            ? (props.info as Record<string, unknown>)
            : props;

        if (typeof info.id === "string" && info.id && obj.type === "session.created") {
          sessionID = info.id;
        }
        if (!cwd && typeof info.directory === "string") cwd = info.directory;
        if (!cwd && typeof info.cwd === "string") cwd = info.cwd;
        if (!title && typeof info.title === "string") title = info.title.slice(0, 80);
        if (!title && obj.type === "text") {
          const part = obj.part as { text?: string } | undefined;
          if (typeof part?.text === "string") title = part.text.slice(0, 80);
        }
        if (cwd && title) break;
      } catch {
        // ignore invalid line
      }
    }
  } catch {
    // ignore unreadable file
  }
  return { sessionID, cwd, title: title || sessionID };
}

/**
 * Discover local OpenCode `.jsonl` session transcripts (read-only).
 */
export function listOpenCodeSessions(
  filterCwd?: string,
  sessionsDir = getOpenCodeSessionsDir(),
): OpenCodeSessionMeta[] {
  if (!existsSync(sessionsDir)) return [];
  const normalizedFilter = filterCwd ? filterCwd.replace(/\\/g, "/").toLowerCase() : undefined;
  const sessions: OpenCodeSessionMeta[] = [];

  let entries: string[] = [];
  try {
    entries = readdirSync(sessionsDir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => join(sessionsDir, f));
  } catch {
    return [];
  }

  for (const filePath of entries) {
    try {
      const stat = statSync(filePath);
      const { sessionID, cwd, title } = readOpenCodeSessionHeader(filePath);
      if (normalizedFilter && cwd) {
        const normCwd = cwd.replace(/\\/g, "/").toLowerCase();
        if (normCwd !== normalizedFilter) continue;
      }
      sessions.push({
        sessionID,
        filePath,
        cwd,
        title,
        updatedAt: stat.mtimeMs,
        backend: "opencode",
      });
    } catch {
      // ignore unreadable files
    }
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return sessions;
}
