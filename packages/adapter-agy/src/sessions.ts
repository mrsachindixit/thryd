import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { extractAgyUserPrompt } from "./parser.js";

export interface AgySessionMeta {
  sessionID: string;
  filePath: string;
  cwd: string;
  title: string;
  updatedAt: number;
  backend: "agy";
}

/**
 * Default directory where Antigravity CLI (`agy`) stores conversation brains and transcripts.
 * Respects `AGY_BRAIN_DIR` if set, otherwise `~/.gemini/antigravity-cli/brain`.
 */
export function getAgyBrainDir(): string {
  if (process.env.AGY_BRAIN_DIR) return process.env.AGY_BRAIN_DIR;
  return join(homedir(), ".gemini", "antigravity-cli", "brain");
}

function readAgyTranscriptTitle(filePath: string, fallbackID: string): string {
  try {
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        if (obj.type === "USER_INPUT" && typeof obj.content === "string") {
          const clean = extractAgyUserPrompt(obj.content);
          if (clean) return clean.slice(0, 80);
        }
      } catch {
        // ignore bad line
      }
    }
  } catch {
    // ignore unreadable file
  }
  return fallbackID;
}

/**
 * Discover existing Antigravity CLI (`agy`) conversation transcripts (read-only).
 */
export function listAgySessions(
  _filterCwd?: string,
  brainDir = getAgyBrainDir(),
): AgySessionMeta[] {
  if (!existsSync(brainDir)) return [];
  const sessions: AgySessionMeta[] = [];

  let convDirs: string[] = [];
  try {
    convDirs = readdirSync(brainDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }

  for (const convID of convDirs) {
    const transcriptPath = join(brainDir, convID, ".system_generated", "logs", "transcript.jsonl");
    if (!existsSync(transcriptPath)) continue;
    try {
      const stat = statSync(transcriptPath);
      const title = readAgyTranscriptTitle(transcriptPath, convID);
      sessions.push({
        sessionID: convID,
        filePath: transcriptPath,
        cwd: "",
        title,
        updatedAt: stat.mtimeMs,
        backend: "agy",
      });
    } catch {
      // ignore unreadable transcripts
    }
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return sessions;
}
