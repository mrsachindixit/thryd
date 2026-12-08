import type { StepNode, ThreadTurn } from "./types.js";

export interface QuickfixEntry {
  kind: "file" | "error";
  turnIndex: number;
  turnID: string;
  stepID: string;
  label: string;
  filePath?: string;
  line?: number;
  detail: string;
}

function extractFileLocation(input: unknown): { filePath?: string; line?: number } {
  if (!input || typeof input !== "object") return {};
  const rec = input as Record<string, unknown>;
  const filePath =
    (typeof rec.file_path === "string" && rec.file_path) ||
    (typeof rec.path === "string" && rec.path) ||
    (typeof rec.filePath === "string" && rec.filePath) ||
    undefined;
  const line =
    typeof rec.offset === "number"
      ? rec.offset
      : typeof rec.line === "number"
        ? rec.line
        : undefined;
  return { filePath, line };
}

function collectFromStep(turn: ThreadTurn, step: StepNode, out: QuickfixEntry[]): void {
  const isFailure = step.isError || (step.exitCode !== undefined && step.exitCode !== 0);
  if (isFailure) {
    const firstErrLine =
      step.output.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "Command/tool failed";
    out.push({
      kind: "error",
      turnIndex: turn.index,
      turnID: turn.id,
      stepID: step.id,
      label: `[Turn ${turn.index + 1}] ERR ${step.title}`,
      detail: firstErrLine,
    });
  }

  if (step.kind === "read" || step.kind === "edit" || step.kind === "write") {
    const loc = extractFileLocation(step.input);
    if (loc.filePath) {
      out.push({
        kind: "file",
        turnIndex: turn.index,
        turnID: turn.id,
        stepID: step.id,
        label: `[Turn ${turn.index + 1}] ${step.toolName} ${loc.filePath}`,
        filePath: loc.filePath,
        line: loc.line,
        detail: step.title,
      });
    }
  }

  for (const child of step.children) {
    collectFromStep(turn, child, out);
  }
}

/** Build a Vim-style quickfix index of errors and touched files across turns. */
export function buildQuickfixList(turns: readonly ThreadTurn[]): QuickfixEntry[] {
  const entries: QuickfixEntry[] = [];
  for (const turn of turns) {
    for (const step of turn.steps) {
      collectFromStep(turn, step, entries);
    }
  }
  return entries;
}
