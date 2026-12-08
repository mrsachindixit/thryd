import { compileSafeRegex } from "./config.js";
import type { StepNode, ThreadTurn } from "./types.js";

export interface SearchHit {
  turnIndex: number;
  turnID: string;
  target: "prompt" | "step" | "reply";
  stepID?: string;
  lineIndex: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

function stepSearchableText(step: StepNode): string[] {
  const lines: string[] = [step.title];
  if (step.input !== undefined && step.input !== null) {
    const raw = typeof step.input === "string" ? step.input : JSON.stringify(step.input, null, 2);
    if (raw && raw !== "{}") {
      lines.push(...raw.split(/\r?\n/));
    }
  }
  if (step.output) {
    lines.push(...step.output.split(/\r?\n/));
  }
  return lines;
}

function collectStepHits(turn: ThreadTurn, step: StepNode, regex: RegExp, hits: SearchHit[]): void {
  const lines = stepSearchableText(step);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    regex.lastIndex = 0;
    const m = regex.exec(line);
    if (m) {
      hits.push({
        turnIndex: turn.index,
        turnID: turn.id,
        target: "step",
        stepID: step.id,
        lineIndex: i,
        lineText: line,
        matchStart: m.index,
        matchEnd: m.index + Math.max(1, m[0].length),
      });
    }
  }
  for (const child of step.children) {
    collectStepHits(turn, child, regex, hits);
  }
}

/**
 * Search across all prompts, replies, thinking, tool inputs, and tool outputs.
 */
export function searchTurns(
  turns: readonly ThreadTurn[],
  query: string,
  options?: { isRegex?: boolean; caseSensitive?: boolean },
): SearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const flags = options?.caseSensitive ? "" : "i";
  const regex = options?.isRegex
    ? compileSafeRegex(trimmed, flags)
    : new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);

  if (!regex) return [];

  const hits: SearchHit[] = [];
  for (const turn of turns) {
    const promptLines = turn.prompt.split(/\r?\n/);
    for (let i = 0; i < promptLines.length; i++) {
      const line = promptLines[i] ?? "";
      regex.lastIndex = 0;
      const m = regex.exec(line);
      if (m) {
        hits.push({
          turnIndex: turn.index,
          turnID: turn.id,
          target: "prompt",
          lineIndex: i,
          lineText: line,
          matchStart: m.index,
          matchEnd: m.index + Math.max(1, m[0].length),
        });
      }
    }

    for (const step of turn.steps) {
      collectStepHits(turn, step, regex, hits);
    }

    const replyLines = turn.reply.split(/\r?\n/);
    for (let i = 0; i < replyLines.length; i++) {
      const line = replyLines[i] ?? "";
      regex.lastIndex = 0;
      const m = regex.exec(line);
      if (m) {
        hits.push({
          turnIndex: turn.index,
          turnID: turn.id,
          target: "reply",
          lineIndex: i,
          lineText: line,
          matchStart: m.index,
          matchEnd: m.index + Math.max(1, m[0].length),
        });
      }
    }
  }
  return hits;
}

/** Filter turns matching a query (file path, tool name, or text anywhere in turn). */
export function filterTurns(turns: readonly ThreadTurn[], query: string): ThreadTurn[] {
  const trimmed = query.trim();
  if (!trimmed) return [...turns];
  const hits = searchTurns(turns, trimmed, { isRegex: true, caseSensitive: false });
  const matchingIds = new Set(hits.map((h) => h.turnID));
  return turns.filter((t) => matchingIds.has(t.id));
}

export interface FuzzyTurnCandidate {
  turn: ThreadTurn;
  score: number;
}

/** Simple subsequence + substring fuzzy scorer for Ctrl+P turn picker. */
export function fuzzyMatchTurns(turns: readonly ThreadTurn[], query: string): FuzzyTurnCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return turns.map((turn, idx) => ({ turn, score: turns.length - idx }));
  }

  const results: FuzzyTurnCandidate[] = [];
  for (const turn of turns) {
    const haystack =
      `${turn.prompt}\n${turn.reply}\n${turn.steps.map((s) => s.title).join(" ")}`.toLowerCase();
    const exactIdx = haystack.indexOf(q);
    if (exactIdx !== -1) {
      results.push({ turn, score: 1000 - exactIdx });
      continue;
    }

    let qi = 0;
    let gaps = 0;
    for (let i = 0; i < haystack.length && qi < q.length; i++) {
      if (haystack[i] === q[qi]) {
        qi++;
      } else if (qi > 0) {
        gaps++;
      }
    }
    if (qi === q.length) {
      results.push({ turn, score: Math.max(1, 500 - gaps) });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}
