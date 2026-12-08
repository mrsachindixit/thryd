import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export interface ClaudeSessionMeta {
  sessionID: string;
  filePath: string;
  cwd: string;
  title: string;
  updatedAt: number;
  backend: "claude";
}

export function getClaudeProjectsDir(): string {
  return join(homedir(), ".claude", "projects");
}

function readHeadSnippet(filePath: string): { cwd: string; title: string } {
  try {
    const raw = readFileSync(filePath, "utf8");
    let cwd = "";
    let title = "";
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        if (!cwd && typeof obj.cwd === "string") cwd = obj.cwd;
        if (obj.type === "summary" && typeof obj.summary === "string") {
          title = obj.summary;
        }
        if (!title && obj.type === "user" && obj.message && typeof obj.message === "object") {
          const msg = obj.message as Record<string, unknown>;
          if (typeof msg.content === "string") {
            title = msg.content.slice(0, 80);
          } else if (Array.isArray(msg.content)) {
            const firstText = msg.content.find((c): c is { text: string } =>
              Boolean(c && typeof c === "object" && (c as { type?: string }).type === "text"),
            );
            if (firstText?.text) title = firstText.text.slice(0, 80);
          }
        }
        if (cwd && title) break;
      } catch {
        // ignore bad line
      }
    }
    return { cwd, title: title || basename(filePath, ".jsonl") };
  } catch {
    return { cwd: "", title: basename(filePath, ".jsonl") };
  }
}

/**
 * Discover existing Claude Code `.jsonl` sessions from `~/.claude/projects/` (read-only).
 */
export function listClaudeSessions(
  filterCwd?: string,
  projectsDir = getClaudeProjectsDir(),
): ClaudeSessionMeta[] {
  if (!existsSync(projectsDir)) return [];
  const sessions: ClaudeSessionMeta[] = [];
  const normalizedFilter = filterCwd ? filterCwd.replace(/\\/g, "/").toLowerCase() : undefined;

  let projectDirs: string[] = [];
  try {
    projectDirs = readdirSync(projectsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => join(projectsDir, d.name));
  } catch {
    return [];
  }

  for (const dir of projectDirs) {
    let files: string[] = [];
    try {
      files = readdirSync(dir)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => join(dir, f));
    } catch {
      continue;
    }

    for (const filePath of files) {
      try {
        const stat = statSync(filePath);
        const { cwd, title } = readHeadSnippet(filePath);
        if (normalizedFilter && cwd) {
          const normCwd = cwd.replace(/\\/g, "/").toLowerCase();
          if (normCwd !== normalizedFilter) continue;
        }
        sessions.push({
          sessionID: basename(filePath, ".jsonl"),
          filePath,
          cwd,
          title,
          updatedAt: stat.mtimeMs,
          backend: "claude",
        });
      } catch {
        // ignore unreadable files
      }
    }
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return sessions;
}
