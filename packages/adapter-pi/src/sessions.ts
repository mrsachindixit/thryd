import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export interface PiSessionMeta {
  sessionID: string;
  filePath: string;
  cwd: string;
  title: string;
  updatedAt: number;
  backend: "pi";
}

/**
 * Default directory where Pi Coding Agent stores `.jsonl` session transcripts.
 * Respects `PI_CODING_AGENT_DIR` if set, otherwise `~/.pi/agent/sessions`.
 */
export function getPiSessionsDir(): string {
  const envDir = process.env.PI_CODING_AGENT_DIR;
  if (envDir) return join(envDir, "sessions");
  return join(homedir(), ".pi", "agent", "sessions");
}

function readPiSessionHeader(filePath: string): { sessionID: string; cwd: string; title: string } {
  let sessionID = basename(filePath, ".jsonl");
  let cwd = "";
  let title = "";
  try {
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        if ((obj.type === "session" || obj.type === "session_start") && !cwd) {
          if (typeof obj.id === "string" && obj.id) sessionID = obj.id;
          if (typeof obj.cwd === "string") cwd = obj.cwd;
        }
        if (!title && obj.type === "user_message" && typeof obj.text === "string") {
          title = obj.text.slice(0, 80);
        }
        if (
          !title &&
          obj.type === "message" &&
          obj.message &&
          typeof obj.message === "object" &&
          (obj.message as { role?: string }).role === "user"
        ) {
          const content = (obj.message as { content?: unknown }).content;
          if (typeof content === "string") {
            title = content.slice(0, 80);
          } else if (Array.isArray(content)) {
            const firstText = content.find((c): c is { text: string } =>
              Boolean(c && typeof c === "object" && (c as { type?: string }).type === "text"),
            );
            if (firstText?.text) title = firstText.text.slice(0, 80);
          }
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

function collectJsonlFiles(dir: string, maxDepth = 2): string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        results.push(full);
      } else if (entry.isDirectory() && maxDepth > 0) {
        results.push(...collectJsonlFiles(full, maxDepth - 1));
      }
    }
  } catch {
    // ignore unreadable directories
  }
  return results;
}

/**
 * Discover existing Pi Coding Agent `.jsonl` transcripts (read-only).
 */
export function listPiSessions(
  filterCwd?: string,
  sessionsDir = getPiSessionsDir(),
): PiSessionMeta[] {
  const files = collectJsonlFiles(sessionsDir, 2);
  const normalizedFilter = filterCwd ? filterCwd.replace(/\\/g, "/").toLowerCase() : undefined;
  const sessions: PiSessionMeta[] = [];

  for (const filePath of files) {
    try {
      const stat = statSync(filePath);
      const { sessionID, cwd, title } = readPiSessionHeader(filePath);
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
        backend: "pi",
      });
    } catch {
      // ignore unreadable files
    }
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return sessions;
}
