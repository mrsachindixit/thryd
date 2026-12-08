import { type HighlightRule, compileSafeRegex } from "./config.js";
import type { HighlightMatch, StepNode, ThreadSession, ThreadTurn } from "./types.js";

interface CompiledRule {
  rule: HighlightRule;
  toolRegex: RegExp | null;
  patternRegex: RegExp;
}

const compiledCache = new WeakMap<readonly HighlightRule[], CompiledRule[]>();

function getCompiledRules(rules: readonly HighlightRule[]): CompiledRule[] {
  const cached = compiledCache.get(rules);
  if (cached) return cached;
  const compiled: CompiledRule[] = [];
  for (const rule of rules) {
    const patternRegex = compileSafeRegex(rule.pattern);
    if (!patternRegex) continue;
    const toolRegex = rule.match_tool ? compileSafeRegex(`^(?:${rule.match_tool})$`, "i") : null;
    compiled.push({ rule, toolRegex, patternRegex });
  }
  compiledCache.set(rules, compiled);
  return compiled;
}

function stepInputText(input: unknown): string {
  if (typeof input === "string") return input;
  if (input === null || input === undefined) return "";
  if (typeof input === "object" && !Array.isArray(input)) {
    const rec = input as Record<string, unknown>;
    const fast =
      (typeof rec.command === "string" && rec.command) ||
      (typeof rec.CommandLine === "string" && rec.CommandLine) ||
      (typeof rec.file_path === "string" && rec.file_path) ||
      (typeof rec.path === "string" && rec.path) ||
      (typeof rec.Path === "string" && rec.Path) ||
      (typeof rec.filePath === "string" && rec.filePath) ||
      (typeof rec.cmd === "string" && rec.cmd);
    if (fast && Object.keys(rec).length <= 3) {
      return fast;
    }
  }
  try {
    return JSON.stringify(input);
  } catch {
    return String(input);
  }
}

function applyCompiledToStep(step: StepNode, compiled: readonly CompiledRule[]): void {
  const matches: HighlightMatch[] = [];
  let pinned = false;
  let inputStr: string | null = null;

  for (const { rule, toolRegex, patternRegex } of compiled) {
    if (toolRegex && !toolRegex.test(step.toolName) && !toolRegex.test(step.kind)) {
      continue;
    }

    if (inputStr === null) {
      inputStr = stepInputText(step.input);
    }

    const matched =
      patternRegex.test(inputStr) ||
      patternRegex.test(step.title) ||
      (rule.match_output ? patternRegex.test(step.output) : false);

    if (matched) {
      matches.push({
        ruleName: rule.name,
        color: rule.color,
        pinWhenCollapsed: rule.pin_when_collapsed,
        bell: Boolean(rule.bell),
        autoExpand: Boolean(rule.auto_expand),
      });
      if (rule.pin_when_collapsed) {
        pinned = true;
      }
    }
  }

  step.highlights = matches;
  step.pinned = pinned;

  for (const child of step.children) {
    applyCompiledToStep(child, compiled);
  }
}

/** Evaluate highlight rules against a single StepNode (and recursively its children). */
export function applyHighlightsToStep(step: StepNode, rules: readonly HighlightRule[]): void {
  applyCompiledToStep(step, getCompiledRules(rules));
}

/** Apply watchlist highlight rules to every step in a turn. */
export function applyHighlightsToTurn(turn: ThreadTurn, rules: readonly HighlightRule[]): void {
  const compiled = getCompiledRules(rules);
  for (const step of turn.steps) {
    applyCompiledToStep(step, compiled);
  }
}

/** Apply watchlist highlight rules to every turn in a session. */
export function applyHighlights(session: ThreadSession, rules: readonly HighlightRule[]): void {
  const compiled = getCompiledRules(rules);
  for (const turn of session.turns) {
    for (const step of turn.steps) {
      applyCompiledToStep(step, compiled);
    }
  }
}

/** Return all pinned steps in a turn (in traversal order). */
export function getPinnedSteps(turn: ThreadTurn): StepNode[] {
  const result: StepNode[] = [];
  const visit = (steps: StepNode[]): void => {
    for (const s of steps) {
      if (s.pinned) result.push(s);
      if (s.children.length > 0) visit(s.children);
    }
  };
  visit(turn.steps);
  return result;
}

/** Return all steps matching at least one highlight rule in a turn (in traversal order). */
export function getHighlightedSteps(turn: ThreadTurn): StepNode[] {
  const result: StepNode[] = [];
  const visit = (steps: StepNode[]): void => {
    for (const s of steps) {
      if (s.highlights.length > 0) result.push(s);
      if (s.children.length > 0) visit(s.children);
    }
  };
  visit(turn.steps);
  return result;
}

/** True if any step (or nested child) in the turn matched a rule with `auto_expand = true`. */
export function shouldAutoExpandTurn(turn: ThreadTurn): boolean {
  const visit = (steps: StepNode[]): boolean => {
    for (const s of steps) {
      if (s.highlights.some((h) => h.autoExpand)) return true;
      if (s.children.length > 0 && visit(s.children)) return true;
    }
    return false;
  };
  return visit(turn.steps);
}
