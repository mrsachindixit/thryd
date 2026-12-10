import type { HighlightRule, PermissionPolicyRule, ThrydConfig } from "./config.js";
import { isHighRiskPermissionTarget } from "./permissions.js";
import type { StepNode, ThreadSession, ThreadTurn } from "./types.js";

export type LoopAlertKind = "edit-loop" | "command-retry" | "context-spike";

export interface LoopAlert {
  kind: LoopAlertKind;
  summary: string;
  turnIndices: number[];
  target?: string;
}

export type InsightCategory =
  | "permission"
  | "loop"
  | "context"
  | "prompting"
  | "watchlist"
  | "model"
  | "praise";
export type InsightSeverity = "high" | "medium" | "tip";
export type ModelTier = "light" | "standard" | "heavy";

/**
 * Infer a universal model capability/cost tier directly from any provider's model ID
 * without maintaining a brittle hardcoded model catalog.
 */
export function inferModelTier(model: string): ModelTier {
  if (!model) return "standard";
  if (
    /(?:^|[-_/\s.])(haiku|mini|flash|nano|lite|small|fast|instant)(?:$|[-_/\s.\d])/i.test(model)
  ) {
    return "light";
  }
  if (
    /(?:^|[-_/\s.])(opus|pro|max|ultra|o1|o3|reasoner|r1|thinking|heavy|flagship)(?:$|[-_/\s.\d])/i.test(
      model,
    )
  ) {
    return "heavy";
  }
  return "standard";
}

export type InsightApplyAction =
  | { kind: "add_permission"; label: string; rule: PermissionPolicyRule }
  | { kind: "add_highlight"; label: string; rule: HighlightRule };

export interface SessionInsight {
  id: string;
  category: InsightCategory;
  severity: InsightSeverity;
  title: string;
  evidence: string;
  recommendation: string;
  turnIndices: number[];
  applyAction?: InsightApplyAction;
}

export interface SessionInsightsReport {
  sessionID: string;
  backend: string;
  totalTurns: number;
  totalTokens: number;
  totalCostUSD: number;
  peakTurnInputTokens: number;
  loopAlerts: LoopAlert[];
  insights: SessionInsight[];
}

export interface ManualApprovalEntry {
  tool: string;
  target: string;
  count: number;
}

export interface BuildInsightsOptions {
  /** Structured manual approval records (avoids string-delimiter splitting issues). */
  manualApprovals?: Record<string, number> | readonly ManualApprovalEntry[];
  /** Pivot keywords from config for detecting mid-session steering/corrections. */
  pivotKeywords?: readonly string[];
}

function flattenSteps(steps: readonly StepNode[]): StepNode[] {
  const out: StepNode[] = [];
  for (const s of steps) {
    out.push(s);
    if (s.children.length > 0) out.push(...flattenSteps(s.children));
  }
  return out;
}

function extractFilePath(step: StepNode): string | undefined {
  if (!step.input || typeof step.input !== "object") return undefined;
  const obj = step.input as Record<string, unknown>;
  const raw = obj.file_path ?? obj.filePath ?? obj.path ?? obj.Path ?? obj.TargetFile;
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/^"+|"+$/g, "").trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

function extractCommand(step: StepNode): string | undefined {
  if (!step.input || typeof step.input !== "object") return undefined;
  const obj = step.input as Record<string, unknown>;
  const raw = obj.command ?? obj.CommandLine ?? obj.cmd;
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/^"+|"+$/g, "").trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeCommandPrefix(cmd: string): string {
  const tokens = cmd.trim().split(/\s+/).slice(0, 2);
  return tokens.join(" ");
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Deterministic, zero-token live detector for spinning edit loops, repeated command
 * failures, and steep input-token context spikes.
 */
export function detectSessionLoops(session: ThreadSession): LoopAlert[] {
  const alerts: LoopAlert[] = [];
  const turns = session.turns;
  if (turns.length === 0) return alerts;

  // 1. Track files edited across turns + co-occurring errors/failures
  const fileEditTurns = new Map<string, number[]>();
  const fileFailTurns = new Map<string, number[]>();
  const failedCmdTurns = new Map<string, number[]>();

  for (const turn of turns) {
    const steps = flattenSteps(turn.steps);
    const turnHasError = Boolean(turn.errorMessage) || steps.some((s) => s.isError);
    const editedInTurn = new Set<string>();

    for (const step of steps) {
      if (step.kind === "edit" || step.kind === "write") {
        const fp = extractFilePath(step);
        if (fp) editedInTurn.add(fp);
      }
      if (step.kind === "bash" && step.isError) {
        const cmd = extractCommand(step);
        if (cmd) {
          const list = failedCmdTurns.get(cmd) ?? [];
          list.push(turn.index);
          failedCmdTurns.set(cmd, list);
        }
      }
    }

    for (const fp of editedInTurn) {
      const edits = fileEditTurns.get(fp) ?? [];
      edits.push(turn.index);
      fileEditTurns.set(fp, edits);
      if (turnHasError) {
        const fails = fileFailTurns.get(fp) ?? [];
        fails.push(turn.index);
        fileFailTurns.set(fp, fails);
      }
    }
  }

  for (const [fp, editTurns] of fileEditTurns) {
    const failTurns = fileFailTurns.get(fp) ?? [];
    if (editTurns.length >= 3 && failTurns.length >= 2) {
      alerts.push({
        kind: "edit-loop",
        target: fp,
        turnIndices: editTurns,
        summary: `Edit loop on ${fp} (edited ${editTurns.length}× with ${failTurns.length} failing turn(s))`,
      });
    }
  }

  for (const [cmd, failTurns] of failedCmdTurns) {
    if (failTurns.length >= 2) {
      const shortCmd = cmd.length > 52 ? `${cmd.slice(0, 49)}...` : cmd;
      alerts.push({
        kind: "command-retry",
        target: cmd,
        turnIndices: failTurns,
        summary: `Repeated failure: "${shortCmd}" failed ${failTurns.length}×`,
      });
    }
  }

  // 2. Detect steep context/input-token growth across turns
  const inputByTurn = turns
    .map((t) => ({ idx: t.index, input: t.usage.inputTokens }))
    .filter((x) => x.input > 0);
  if (inputByTurn.length >= 3) {
    const first = inputByTurn[0]!.input;
    const latest = inputByTurn[inputByTurn.length - 1]!;
    if (latest.input >= 35_000 && latest.input >= first * 2.5) {
      alerts.push({
        kind: "context-spike",
        turnIndices: [latest.idx],
        summary: `Context grew ${(latest.input / first).toFixed(1)}× (${Math.round(first / 1000)}k → ${Math.round(latest.input / 1000)}k input tok)`,
      });
    }
  }

  return alerts;
}

/**
 * Build deterministic, evidence-backed End-of-Session Insights (zero LLM calls).
 * Surfaces concrete permission rules, context/token savings, loop warnings,
 * steering/prompting patterns, and unpinned recurring commands.
 */
export function buildSessionInsights(
  session: ThreadSession,
  config: ThrydConfig,
  opts: BuildInsightsOptions = {},
): SessionInsightsReport {
  const turns = session.turns;
  const loopAlerts = detectSessionLoops(session);
  const insights: SessionInsight[] = [];

  const totalTokens = session.totalUsage.inputTokens + session.totalUsage.outputTokens;
  let peakTurnInputTokens = 0;
  let peakTurnIdx = 0;
  for (const t of turns) {
    if (t.usage.inputTokens > peakTurnInputTokens) {
      peakTurnInputTokens = t.usage.inputTokens;
      peakTurnIdx = t.index;
    }
  }

  // 1. Loop / friction insights
  for (const alert of loopAlerts) {
    if (alert.kind === "edit-loop") {
      insights.push({
        id: `loop-edit-${alert.target ?? "file"}`,
        category: "loop",
        severity: "high",
        title: `Possible edit loop on ${alert.target}`,
        evidence: `${alert.summary} (Turns ${alert.turnIndices.map((i) => `#${i + 1}`).join(", ")}).`,
        recommendation:
          "Pause and inspect the net diff (d), revert back to a clean turn (u), or use Design Journey Handoff to reset context with explicit constraints.",
        turnIndices: alert.turnIndices,
      });
    } else if (alert.kind === "command-retry") {
      insights.push({
        id: `loop-cmd-${alert.turnIndices.join("-")}`,
        category: "loop",
        severity: "high",
        title: "Repeated identical command failure",
        evidence: `${alert.summary} (Turns ${alert.turnIndices.map((i) => `#${i + 1}`).join(", ")}).`,
        recommendation:
          "Inspect the full failing output (Enter) and supply the exact root constraint instead of letting the agent retry the same command.",
        turnIndices: alert.turnIndices,
      });
    }
  }

  // 2. Permission fatigue recommendations (exact anchored command + anchored tool; NEVER for high-risk/chained commands)
  const rawApprovals = opts.manualApprovals ?? [];
  const approvalEntries: ManualApprovalEntry[] = Array.isArray(rawApprovals)
    ? [...rawApprovals]
    : Object.entries(rawApprovals).map(([key, count]) => {
        const idx = key.indexOf("::");
        return {
          tool: idx === -1 ? key : key.slice(0, idx),
          target: idx === -1 ? "" : key.slice(idx + 2),
          count,
        };
      });
  const existingPermKeys = new Set(
    config.permissions.map(
      (p) => `${p.action}|${(p.match_tool ?? "").toLowerCase()}|${p.pattern.toLowerCase()}`,
    ),
  );
  for (const entry of approvalEntries) {
    if (entry.count < 2 || !entry.target.trim()) continue;
    const tool = entry.tool || "Bash";
    const exactTarget = entry.target.trim();
    // Never suggest an auto-allow rule for destructive, sensitive, or shell-chained commands
    if (isHighRiskPermissionTarget(tool, { command: exactTarget, file_path: exactTarget })) {
      continue;
    }
    const anchoredTool = `^${escapeRegexLiteral(tool)}$`;
    const exactPattern = `^${escapeRegexLiteral(exactTarget)}$`;
    const dedupKey = `allow|${anchoredTool.toLowerCase()}|${exactPattern.toLowerCase()}`;
    if (existingPermKeys.has(dedupKey)) continue;
    const shortLabel = exactTarget.length > 44 ? `${exactTarget.slice(0, 41)}...` : exactTarget;
    insights.push({
      id: `perm-${tool}-${exactTarget}`,
      category: "permission",
      severity: entry.count >= 3 ? "high" : "medium",
      title: `Auto-allow "${shortLabel}" (${tool}) to skip ${entry.count} manual approvals`,
      evidence: `You manually approved exact ${tool} command "${shortLabel}" ${entry.count} times during this session.`,
      recommendation: `Add an exact allow rule for "${shortLabel}" to [[permissions]] in config.toml.`,
      turnIndices: [],
      applyAction: {
        kind: "add_permission",
        label: `Add exact [[permissions]] allow "${shortLabel}"`,
        rule: {
          name: `Allow ${shortLabel}`,
          action: "allow",
          match_tool: anchoredTool,
          pattern: exactPattern,
        },
      },
    });
  }

  // 3. Context & token-saving insights
  const contextSpike = loopAlerts.find((a) => a.kind === "context-spike");
  if (contextSpike || peakTurnInputTokens >= 45_000 || turns.length >= 12) {
    const tailTurns = turns.slice(-Math.min(3, turns.length));
    const tailTokens = tailTurns.reduce((acc, t) => acc + t.usage.inputTokens, 0);
    const allInput = turns.reduce((acc, t) => acc + t.usage.inputTokens, 0);
    const tailPct = allInput > 0 ? Math.round((tailTokens / allInput) * 100) : 0;

    insights.push({
      id: "context-growth",
      category: "context",
      severity: peakTurnInputTokens >= 45_000 ? "high" : "medium",
      title: "Compact context earlier or start a clean Handoff session",
      evidence: contextSpike
        ? `${contextSpike.summary}; peak turn #${peakTurnIdx + 1} used ${Math.round(peakTurnInputTokens / 1000)}k input tokens.`
        : `${turns.length} turns recorded (peak ${Math.round(peakTurnInputTokens / 1000)}k input tok; last ${tailTurns.length} turns accounted for ${tailPct}% of input tokens).`,
      recommendation:
        "Run /compact after completing each milestone, or press [h] in Design Journey (Alt+J) to carry only your key decisions into a fresh session.",
      turnIndices: [peakTurnIdx],
    });
  }

  // 4. Prompting / steering insights (frequent mid-session course corrections)
  const pivots = (opts.pivotKeywords ?? config.journey.pivot_keywords).map((k) => k.toLowerCase());
  const pivotTurnIndices: number[] = [];
  let shortVaguePrompts = 0;
  for (const turn of turns) {
    const pLower = turn.prompt.toLowerCase();
    if (turn.index > 0 && pivots.some((kw) => kw.length > 0 && pLower.includes(kw))) {
      pivotTurnIndices.push(turn.index);
    }
    if (turn.prompt.trim().length > 0 && turn.prompt.trim().split(/\s+/).length <= 3) {
      shortVaguePrompts++;
    }
  }
  if (pivotTurnIndices.length >= 2) {
    insights.push({
      id: "prompt-pivots",
      category: "prompting",
      severity: "medium",
      title: `${pivotTurnIndices.length} mid-session course corrections detected`,
      evidence: `Turns ${pivotTurnIndices.map((i) => `#${i + 1}`).join(", ")} redirected the agent's approach using pivot phrases.`,
      recommendation:
        "State key constraints, preferred libraries, or non-goals up front in turn #1 (or pin recurring rules in CLAUDE.md / AGENTS.md) to avoid rework tokens.",
      turnIndices: pivotTurnIndices,
    });
  } else if (turns.length >= 4 && shortVaguePrompts >= Math.ceil(turns.length * 0.5)) {
    insights.push({
      id: "prompt-specificity",
      category: "prompting",
      severity: "tip",
      title: "Short follow-up prompts may cause extra exploration reads",
      evidence: `${shortVaguePrompts} of ${turns.length} prompts were 3 words or fewer.`,
      recommendation:
        "Use @file autocomplete to point the agent straight at target files and include expected verification commands to cut extra read/search steps.",
      turnIndices: [],
    });
  }

  // 5. Watchlist / highlight tuning (unpinned recurring bash commands)
  const cmdCounts = new Map<string, { count: number; pinned: boolean; turns: number[] }>();
  for (const turn of turns) {
    for (const step of flattenSteps(turn.steps)) {
      if (step.kind !== "bash") continue;
      const cmd = extractCommand(step);
      if (!cmd) continue;
      const prefix = normalizeCommandPrefix(cmd);
      const entry = cmdCounts.get(prefix) ?? { count: 0, pinned: false, turns: [] };
      entry.count++;
      if (step.pinned || step.highlights.length > 0) entry.pinned = true;
      if (!entry.turns.includes(turn.index)) entry.turns.push(turn.index);
      cmdCounts.set(prefix, entry);
    }
  }

  for (const [prefix, info] of cmdCounts) {
    if (info.count >= 2 && !info.pinned) {
      const pattern = escapeRegexLiteral(prefix);
      insights.push({
        id: `watchlist-${prefix}`,
        category: "watchlist",
        severity: "tip",
        title: `Pin recurring command "${prefix}" in [[highlights]]`,
        evidence: `"${prefix}" ran ${info.count} times across Turns ${info.turns.map((i) => `#${i + 1}`).join(", ")} without matching any ★ highlight rule.`,
        recommendation: `Add a green ★ highlight rule for "${prefix}" so its pass/fail status stays visible even when turns collapse.`,
        turnIndices: info.turns,
        applyAction: {
          kind: "add_highlight",
          label: `Pin "${prefix}" in [[highlights]]`,
          rule: {
            name: `Command: ${prefix}`,
            match_tool: "Bash",
            pattern,
            color: "green",
            pin_when_collapsed: true,
          },
        },
      });
    }
  }

  // 6. Repeated file reads without edits (token waste check)
  const readOnlyCounts = new Map<string, number>();
  for (const turn of turns) {
    for (const step of flattenSteps(turn.steps)) {
      if (step.kind === "read") {
        const fp = extractFilePath(step);
        if (fp) readOnlyCounts.set(fp, (readOnlyCounts.get(fp) ?? 0) + 1);
      }
    }
  }
  const hotReads = Array.from(readOnlyCounts.entries())
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1]);
  if (hotReads.length > 0) {
    const [topFile, topCount] = hotReads[0]!;
    insights.push({
      id: `reread-${topFile}`,
      category: "context",
      severity: "tip",
      title: `Repeated re-reads of ${topFile} (${topCount}×)`,
      evidence: `${topFile} was read ${topCount} times across the session, indicating context eviction or fragmented edits.`,
      recommendation:
        "Batch related edits to the same file in one prompt or summarize its interface in your project instructions to cut repeated Read tokens.",
      turnIndices: [],
    });
  }

  // 7. Zero-maintenance Model-Tier & Task-Scoping Coach
  const modelTier = inferModelTier(session.model);
  const allModifiedFiles = new Set<string>();
  let totalFailedSteps = 0;
  let totalPromptWords = 0;
  let megaTurn: { index: number; words: number; files: number } | null = null;

  for (const turn of turns) {
    const steps = flattenSteps(turn.steps);
    const words = turn.prompt.trim() ? turn.prompt.trim().split(/\s+/).length : 0;
    totalPromptWords += words;
    const filesInTurn = new Set<string>();
    let failedInTurn = 0;
    for (const step of steps) {
      if (step.isError) {
        totalFailedSteps++;
        failedInTurn++;
      }
      if (step.kind === "edit" || step.kind === "write") {
        const fp = extractFilePath(step);
        if (fp) {
          allModifiedFiles.add(fp);
          filesInTurn.add(fp);
        }
      }
    }
    if (!megaTurn && words >= 65 && filesInTurn.size >= 4 && failedInTurn > 0) {
      megaTurn = { index: turn.index, words, files: filesInTurn.size };
    }
  }

  const avgPromptWords = turns.length > 0 ? totalPromptWords / turns.length : 0;
  if (
    modelTier === "heavy" &&
    turns.length >= 2 &&
    allModifiedFiles.size <= 1 &&
    totalFailedSteps === 0 &&
    loopAlerts.length === 0 &&
    avgPromptWords <= 25 &&
    peakTurnInputTokens < 25_000
  ) {
    insights.push({
      id: "model-tier-heavy-small",
      category: "model",
      severity: "tip",
      title: `Heavyweight model (${session.model}) used for small single-file tasks`,
      evidence: `${turns.length} turn(s), ${allModifiedFiles.size} file(s) modified, 0 errors.`,
      recommendation:
        "For quick, tightly scoped edits, try switching to a lighter/faster model (/model or --model) to save quota and speed up turns.",
      turnIndices: [],
    });
  } else if (
    modelTier === "light" &&
    (loopAlerts.length > 0 || (allModifiedFiles.size >= 4 && totalFailedSteps >= 2))
  ) {
    insights.push({
      id: "model-tier-light-broad",
      category: "model",
      severity: "medium",
      title: `Lightweight model (${session.model}) struggled on broad multi-file scope`,
      evidence: `Touched ${allModifiedFiles.size} file(s) with ${totalFailedSteps} failed step(s) and ${loopAlerts.length} loop alert(s).`,
      recommendation:
        "Break large changes into smaller stages with Plan mode (Mode▾ -> Plan) first, or step up to a stronger reasoning model for multi-file refactors.",
      turnIndices: loopAlerts[0]?.turnIndices ?? [],
    });
  }

  if (megaTurn) {
    insights.push({
      id: `prompt-mega-${megaTurn.index}`,
      category: "prompting",
      severity: "tip",
      title: `Broad multi-file prompt on Turn #${megaTurn.index + 1} could be staged`,
      evidence: `Turn #${megaTurn.index + 1} combined ${megaTurn.words} words touching ${megaTurn.files} files and hit errors.`,
      recommendation:
        "Break large tasks into small planned stages (Mode▾ -> Plan) before editing — smaller chunks cut retries and context bloat.",
      turnIndices: [megaTurn.index],
    });
  }

  // 8. Positive reinforcement when the developer's session hygiene is strong
  const hasFriction = insights.some((i) => i.severity === "high" || i.severity === "medium");
  if (turns.length >= 2 && loopAlerts.length === 0 && !hasFriction) {
    insights.unshift({
      id: "praise-clean-session",
      category: "praise",
      severity: "tip",
      title: "Strong session discipline — cleanly scoped & efficient!",
      evidence: `${turns.length} turn(s), ${allModifiedFiles.size} file(s) modified, 0 loops, healthy context (${Math.round(peakTurnInputTokens / 1000)}k peak input tok).`,
      recommendation:
        "Great pacing — press Alt+J (Design Journey) or :pr to capture your key decisions while everything is fresh.",
      turnIndices: [],
    });
  }

  return {
    sessionID: session.sessionID,
    backend: session.backend,
    totalTurns: turns.length,
    totalTokens,
    totalCostUSD: session.totalCostUSD,
    peakTurnInputTokens,
    loopAlerts,
    insights,
  };
}

/** Format a SessionInsightsReport as clean Markdown. */
export function formatInsightsMarkdown(report: SessionInsightsReport): string {
  const lines: string[] = [
    `# Session Insights — ${report.sessionID}`,
    "",
    `- **Backend:** \`${report.backend}\``,
    `- **Turns:** ${report.totalTurns} · **Tokens:** ${report.totalTokens.toLocaleString()} · **Peak turn input:** ${report.peakTurnInputTokens.toLocaleString()}`,
    "",
  ];
  if (report.insights.length === 0) {
    lines.push("No major friction patterns detected — this session ran cleanly!");
    return `${lines.join("\n")}\n`;
  }
  for (const ins of report.insights) {
    lines.push(`## [${ins.severity.toUpperCase()} · ${ins.category}] ${ins.title}`);
    lines.push(`- **Observed:** ${ins.evidence}`);
    lines.push(`- **Next time:** ${ins.recommendation}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

export function getTurnTouchedFiles(turn: ThreadTurn): string[] {
  const seen = new Set<string>();
  for (const step of flattenSteps(turn.steps)) {
    if (step.kind === "edit" || step.kind === "write" || step.kind === "read") {
      const fp = extractFilePath(step);
      if (fp) seen.add(fp);
    }
  }
  return Array.from(seen);
}
