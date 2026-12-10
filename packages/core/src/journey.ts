import { redactText } from "./redact.js";
import type { StepNode, ThreadSession } from "./types.js";

export type JourneyKind = "goal" | "decision" | "blocker" | "milestone" | "annotated" | "outcome";

export interface JourneyMilestone {
  turnIndex: number;
  turnID: string;
  kind: JourneyKind;
  badge: string;
  title: string;
  summary: string;
  reasons: string[];
  filesTouched: string[];
  annotation?: string;
  score: number;
}

export interface DesignJourney {
  sessionID: string;
  backend: string;
  model: string;
  totalTurns: number;
  milestones: JourneyMilestone[];
  filesModified: string[];
  testsPassed: number;
  testsFailed: number;
  totalTokens: number;
  totalCostUSD: number;
}

const DECISION_PIVOT_RE =
  /\b(instead|rather than|switch to|don'?t use|do not use|actually|let'?s use|prefer|revert|change to|replace with|approach|architecture|design|trade-?off|why not|stick to|separate|refactor)\b/i;

const TEST_CMD_RE =
  /\b(npm test|pnpm test|yarn test|pytest|go test|cargo test|vitest|jest|mvn test|gradle test|javac|ctest)\b/i;

const HIGH_IMPACT_FILE_RE =
  /(schema\.sql|migrations?\/|package\.json|tsconfig|dockerfile|docker-compose|\.github\/workflows\/|auth|security|config\.toml|router|middleware)/i;

function extractStepFilePath(step: StepNode): string | undefined {
  if (step.input && typeof step.input === "object" && !Array.isArray(step.input)) {
    const rec = step.input as Record<string, unknown>;
    const raw = rec.file_path ?? rec.path ?? rec.TargetFile ?? rec.filePath ?? rec.AbsolutePath;
    if (typeof raw === "string" && raw.trim()) return raw.trim();
  }
  return undefined;
}

function flattenSteps(steps: readonly StepNode[]): StepNode[] {
  const out: StepNode[] = [];
  for (const s of steps) {
    out.push(s);
    if (s.children.length > 0) {
      out.push(...flattenSteps(s.children));
    }
  }
  return out;
}

function summarizeText(text: string, maxLen = 110): string {
  const single = text.replace(/\s+/g, " ").trim();
  if (!single) return "";
  return single.length > maxLen ? `${single.slice(0, maxLen - 1)}…` : single;
}

function firstSentence(text: string, maxLen = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const m = clean.match(/^(.+?[.!?])(?:\s|$)/);
  const picked = m?.[1] ?? clean;
  return picked.length > maxLen ? `${picked.slice(0, maxLen - 1)}…` : picked;
}

const BADGE_BY_KIND: Record<JourneyKind, string> = {
  goal: "GOAL",
  decision: "DECISION",
  blocker: "BLOCKER",
  milestone: "MILESTONE",
  annotated: "NOTE",
  outcome: "OUTCOME",
};

function compilePivotRegex(keywords?: readonly string[]): RegExp {
  if (!keywords || keywords.length === 0) return DECISION_PIVOT_RE;
  const escaped = keywords
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return DECISION_PIVOT_RE;
  return new RegExp(`\\b(${escaped.join("|")})\\b`, "i");
}

/**
 * Distill a multi-turn AI coding session into its high-signal Design Journey
 * using fast, zero-token structural signals (file edits, test failures/passes,
 * watchlist pins, bookmarks/annotations) combined with configurable pivot keywords.
 */
export function buildDesignJourney(
  session: ThreadSession,
  annotations: Readonly<Record<string, string>> = {},
  pivotKeywords?: readonly string[],
): DesignJourney {
  const pivotRe = compilePivotRegex(pivotKeywords);
  const turns = session.turns;
  const allModifiedFiles = new Set<string>();
  let testsPassed = 0;
  let testsFailed = 0;

  const candidates: Array<JourneyMilestone & { forceInclude: boolean }> = [];

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]!;
    const steps = flattenSteps(turn.steps);
    const modifiedHere = new Set<string>();
    let hasError = turn.status === "error" || Boolean(turn.errorMessage);
    let hasPassedTest = false;
    let hasFailedTest = false;
    let hasPinned = false;
    let hasHighImpactFile = false;

    for (const s of steps) {
      const filePath = extractStepFilePath(s);
      if ((s.kind === "edit" || s.kind === "write") && filePath) {
        modifiedHere.add(filePath);
        allModifiedFiles.add(filePath);
        if (HIGH_IMPACT_FILE_RE.test(filePath)) {
          hasHighImpactFile = true;
        }
      }
      if (s.pinned || s.highlights.length > 0) {
        hasPinned = true;
      }
      if (s.isError || (s.exitCode !== undefined && s.exitCode !== 0)) {
        hasError = true;
        if (s.kind === "bash" && TEST_CMD_RE.test(s.title)) {
          hasFailedTest = true;
          testsFailed++;
        }
      } else if (s.kind === "bash" && TEST_CMD_RE.test(s.title) && s.exitCode === 0) {
        hasPassedTest = true;
        testsPassed++;
      }
    }

    const annotation = annotations[turn.id]?.trim() || undefined;
    const isFirst = i === 0;
    const isLast = i === turns.length - 1;
    const hasPivotLanguage = !isFirst && pivotRe.test(turn.prompt);

    let score = 0;
    const reasons: string[] = [];

    if (isFirst) {
      score += 100;
      reasons.push("Starting goal");
    }
    if (annotation) {
      score += 95;
      reasons.push("Annotated by developer");
    }
    if (hasPivotLanguage) {
      score += 45;
      reasons.push("Direction / design pivot");
    }
    if (hasFailedTest || hasError) {
      score += 35;
      reasons.push(hasFailedTest ? "Test / build failure" : "Blocker / error");
    }
    if (hasHighImpactFile) {
      score += 30;
      reasons.push("High-impact file modified");
    }
    if (modifiedHere.size >= 2) {
      score += 25;
      reasons.push(`${modifiedHere.size} files modified`);
    } else if (modifiedHere.size === 1) {
      score += 12;
      reasons.push("File modified");
    }
    if (hasPinned) {
      score += 20;
      reasons.push("Matched ★ watchlist rule");
    }
    if (hasPassedTest) {
      score += 20;
      reasons.push("Tests passed");
    }
    if (isLast && turns.length > 1) {
      score += 80;
      reasons.push("Final outcome");
    }

    let kind: JourneyKind = "milestone";
    if (isFirst) kind = "goal";
    else if (annotation) kind = "annotated";
    else if (isLast && !hasError) kind = "outcome";
    else if (hasPivotLanguage) kind = "decision";
    else if (hasError || hasFailedTest) kind = "blocker";
    else kind = "milestone";

    const forceInclude =
      isFirst || isLast || Boolean(annotation) || hasPivotLanguage || hasFailedTest;
    if (forceInclude || score >= 25) {
      const title = summarizeText(turn.prompt || "(agent turn)", 90);
      const summary = firstSentence(
        annotation ||
          turn.reply ||
          turn.errorMessage ||
          (modifiedHere.size > 0
            ? `Modified ${Array.from(modifiedHere).join(", ")}`
            : `${steps.length} step(s)`),
      );

      candidates.push({
        turnIndex: turn.index,
        turnID: turn.id,
        kind,
        badge: BADGE_BY_KIND[kind],
        title,
        summary,
        reasons,
        filesTouched: Array.from(modifiedHere),
        annotation,
        score,
        forceInclude,
      });
    }
  }

  // Keep the journey crisp on very long sessions (cap soft milestones while preserving all forced/annotated turns)
  let selected = candidates;
  const maxMilestones = 14;
  if (candidates.length > maxMilestones) {
    const forced = candidates.filter((c) => c.forceInclude);
    const optional = candidates
      .filter((c) => !c.forceInclude)
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(0, maxMilestones - forced.length));
    selected = [...forced, ...optional].sort((a, b) => a.turnIndex - b.turnIndex);
  }

  const milestones: JourneyMilestone[] = selected.map(({ forceInclude: _f, ...m }) => m);

  return {
    sessionID: session.sessionID,
    backend: session.backend,
    model: session.model,
    totalTurns: turns.length,
    milestones,
    filesModified: Array.from(allModifiedFiles),
    testsPassed,
    testsFailed,
    totalTokens: session.totalUsage.inputTokens + session.totalUsage.outputTokens,
    totalCostUSD: session.totalCostUSD,
  };
}

export interface JourneyExportOptions {
  redact?: boolean;
  projectRoot?: string;
  redactPatterns?: readonly string[];
}

/** Export a Design Journey as a clean, PR-ready Markdown Architecture Decision Log. */
export function exportJourneyMarkdown(
  session: ThreadSession,
  journey: DesignJourney,
  options: JourneyExportOptions = {},
): string {
  const clean = (t: string): string =>
    options.redact
      ? redactText(t, {
          projectRoot: options.projectRoot ?? session.cwd,
          patterns: options.redactPatterns,
        })
      : t;

  const lines: string[] = [
    `# Design Journey — ${clean(session.sessionID)}`,
    "",
    `- **Backend:** \`${session.backend}\` (${session.model})`,
    `- **Distilled:** ${journey.milestones.length} key decision(s) from ${journey.totalTurns} total turn(s)`,
    `- **Files modified:** ${journey.filesModified.length}`,
  ];
  if (journey.testsPassed > 0 || journey.testsFailed > 0) {
    lines.push(
      `- **Verification:** ${journey.testsPassed} passing test run(s), ${journey.testsFailed} failed run(s) resolved`,
    );
  }
  lines.push("", "## Timeline of Key Decisions", "");

  for (const m of journey.milestones) {
    lines.push(
      `### ${m.badge} · [Turn #${m.turnIndex + 1}](#turn-${m.turnIndex + 1}) — ${clean(m.title)}`,
    );
    if (m.annotation) {
      lines.push(`> **Developer Note:** ${clean(m.annotation)}`);
    }
    if (m.summary && m.summary !== m.annotation) {
      lines.push(clean(m.summary));
    }
    if (m.filesTouched.length > 0) {
      lines.push(`- **Files:** ${m.filesTouched.map((f) => `\`${clean(f)}\``).join(", ")}`);
    }
    if (m.reasons.length > 0) {
      lines.push(`- **Signals:** ${m.reasons.join(" · ")}`);
    }
    lines.push("");
  }

  if (journey.filesModified.length > 0) {
    lines.push("## Net Files Modified", "");
    for (const f of journey.filesModified) {
      lines.push(`- \`${clean(f)}\``);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Build a compact, token-efficient prompt from the distilled Design Journey
 * so the user's active CLI can synthesize a polished PR description / ADR on demand.
 */
export function buildJourneyLlmPrompt(session: ThreadSession, journey: DesignJourney): string {
  const outline = journey.milestones
    .map((m) => {
      const note = m.annotation ? ` | Dev note: ${m.annotation}` : "";
      const files = m.filesTouched.length > 0 ? ` | Files: ${m.filesTouched.join(", ")}` : "";
      return `- [Turn ${m.turnIndex + 1} · ${m.badge}] Prompt: "${m.title}" -> Outcome: "${m.summary}"${files}${note}`;
    })
    .join("\n");

  return [
    `Based on these ${journey.milestones.length} key milestones distilled from our ${journey.totalTurns}-turn session (${session.backend}), write a concise, PR-ready "Design Journey" summary with 4 short sections:`,
    "1. Goal",
    "2. Key Decisions & Trade-offs",
    "3. Dead Ends / Issues Resolved",
    "4. Final Outcome & Verification",
    "",
    "Milestones:",
    outline,
    journey.filesModified.length > 0
      ? `\nNet files modified: ${journey.filesModified.join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Build a deterministic, un-spun Context Handoff brief from the Design Journey
 * so a developer can reset a bloated/degraded context window into a fresh session
 * without losing architectural decisions, constraints, or file state.
 */
export function buildContextHandoffPrompt(
  session: ThreadSession,
  journey: DesignJourney,
  options: JourneyExportOptions = {},
): string {
  const clean = (t: string): string =>
    options.redact
      ? redactText(t, {
          projectRoot: options.projectRoot ?? session.cwd,
          patterns: options.redactPatterns,
        })
      : t;

  const goal = journey.milestones[0]?.title ?? "(continue current work)";
  const decisions = journey.milestones
    .filter((m) => m.kind === "decision" || m.kind === "annotated" || Boolean(m.annotation))
    .map((m) => `- [Turn #${m.turnIndex + 1}] ${clean(m.annotation || m.title)}`);
  const blockers = journey.milestones
    .filter((m) => m.kind === "blocker")
    .map((m) => `- [Turn #${m.turnIndex + 1}] ${clean(m.summary)}`);

  const lines: string[] = [
    `Continuing work from session \`${clean(session.sessionID)}\` (fresh context handoff):`,
    "",
    `**Original Goal:** ${clean(goal)}`,
  ];
  if (decisions.length > 0) {
    lines.push("", "**Key Decisions & Constraints (keep these intact):**", ...decisions);
  }
  if (journey.filesModified.length > 0) {
    lines.push(
      "",
      `**Files Already Modified (${journey.filesModified.length}):** ${journey.filesModified.map((f) => `\`${clean(f)}\``).join(", ")}`,
    );
  }
  if (blockers.length > 0) {
    lines.push("", "**Issues / Dead Ends Already Encountered:**", ...blockers);
  }
  if (journey.testsPassed > 0 || journey.testsFailed > 0) {
    lines.push(
      "",
      `**Latest Verification:** ${journey.testsPassed} passing test run(s), ${journey.testsFailed} failed run(s).`,
    );
  }
  lines.push(
    "",
    "Please inspect the current files on disk before editing, keep the constraints above intact, and help with the next step:",
  );
  return lines.join("\n");
}

/**
 * Build a ready-to-paste GitHub Pull Request description combining Design Journey,
 * net modified files (plus optional git diff --stat), and verification status.
 */
export function buildPrDescription(
  session: ThreadSession,
  journey: DesignJourney,
  options: JourneyExportOptions & { diffStat?: string } = {},
): string {
  const clean = (t: string): string =>
    options.redact
      ? redactText(t, {
          projectRoot: options.projectRoot ?? session.cwd,
          patterns: options.redactPatterns,
        })
      : t;

  const goal = journey.milestones[0]?.title ?? "Session changes";
  const outcome =
    journey.milestones[journey.milestones.length - 1]?.summary ??
    `Completed across ${journey.totalTurns} turn(s).`;

  const lines: string[] = [
    "## Summary",
    "",
    `- **Goal:** ${clean(goal)}`,
    `- **Outcome:** ${clean(outcome)}`,
    "",
    "## Key Decisions (Design Journey)",
    "",
  ];
  for (const m of journey.milestones) {
    const note = m.annotation ? ` — _${clean(m.annotation)}_` : "";
    lines.push(`- **${m.badge}** (Turn #${m.turnIndex + 1}): ${clean(m.title)}${note}`);
  }
  if (journey.filesModified.length > 0) {
    lines.push("", "## Files Changed", "");
    for (const f of journey.filesModified) {
      lines.push(`- \`${clean(f)}\``);
    }
  }
  if (options.diffStat?.trim()) {
    lines.push("", "```text", clean(options.diffStat.trim()), "```");
  }
  lines.push("", "## Verification", "");
  if (journey.testsPassed > 0) {
    lines.push(`- [x] ${journey.testsPassed} test run(s) passed during session`);
  } else {
    lines.push("- [ ] Run test suite / verify changes locally");
  }
  if (journey.testsFailed > 0) {
    lines.push(`- [x] ${journey.testsFailed} earlier failure(s) investigated during session`);
  }
  return `${lines.join("\n")}\n`;
}
