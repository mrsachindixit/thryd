import type { StepNode, ThreadSession } from "./types.js";

export interface SessionAuditFile {
  filePath: string;
  edits: number;
  writes: number;
  reads: number;
  addedLines: number;
  removedLines: number;
  turnIndices: number[];
  lastTurnIndex: number;
  /** First/last git snapshot trees available across turns touching this file (for net diff & per-file undo). */
  beforeTree?: string;
  afterTree?: string;
}

function flattenSteps(steps: readonly StepNode[]): StepNode[] {
  const out: StepNode[] = [];
  for (const s of steps) {
    out.push(s);
    if (s.children.length > 0) out.push(...flattenSteps(s.children));
  }
  return out;
}

function countLines(s: string): number {
  if (!s) return 0;
  return s.split(/\r?\n/).length;
}

function extractStepFile(step: StepNode): string | undefined {
  if (!step.input || typeof step.input !== "object") return undefined;
  const obj = step.input as Record<string, unknown>;
  const raw = obj.file_path ?? obj.filePath ?? obj.path ?? obj.Path ?? obj.TargetFile;
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/^"+|"+$/g, "").trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Build an End-of-Session Net Audit index of every file created or modified
 * across all turns in the session, with edit counts, line deltas, and git snapshot bounds.
 */
export function buildSessionAudit(session: ThreadSession): SessionAuditFile[] {
  const byFile = new Map<string, SessionAuditFile>();

  for (const turn of session.turns) {
    const flat = flattenSteps(turn.steps);
    for (const step of flat) {
      if (step.kind !== "edit" && step.kind !== "write" && step.kind !== "read") continue;
      const fp = extractStepFile(step);
      if (!fp) continue;

      let entry = byFile.get(fp);
      if (!entry) {
        entry = {
          filePath: fp,
          edits: 0,
          writes: 0,
          reads: 0,
          addedLines: 0,
          removedLines: 0,
          turnIndices: [],
          lastTurnIndex: turn.index,
        };
        byFile.set(fp, entry);
      }

      if (step.kind === "read") {
        entry.reads++;
        continue;
      }

      if (step.kind === "edit") entry.edits++;
      else entry.writes++;

      if (!entry.turnIndices.includes(turn.index)) {
        entry.turnIndices.push(turn.index);
      }
      entry.lastTurnIndex = turn.index;

      if (step.input && typeof step.input === "object") {
        const obj = step.input as Record<string, unknown>;
        const oldStr =
          typeof obj.old_string === "string"
            ? obj.old_string
            : typeof obj.Target === "string"
              ? obj.Target
              : "";
        const newStr =
          typeof obj.new_string === "string"
            ? obj.new_string
            : typeof obj.Replacement === "string"
              ? obj.Replacement
              : typeof obj.content === "string"
                ? obj.content
                : typeof obj.Content === "string"
                  ? obj.Content
                  : "";
        entry.removedLines += countLines(oldStr);
        entry.addedLines += countLines(newStr);
      }

      if (turn.gitSnapshot?.beforeTree && !entry.beforeTree) {
        entry.beforeTree = turn.gitSnapshot.beforeTree;
      }
      if (turn.gitSnapshot?.afterTree) {
        entry.afterTree = turn.gitSnapshot.afterTree;
      }
    }
  }

  // Only include files that were actually modified/written (sorted by most recently touched)
  return Array.from(byFile.values())
    .filter((f) => f.edits > 0 || f.writes > 0)
    .sort((a, b) => b.lastTurnIndex - a.lastTurnIndex || a.filePath.localeCompare(b.filePath));
}
