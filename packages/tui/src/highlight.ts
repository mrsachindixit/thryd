import type { StepNode } from "@thryd/core";
import type { ThemePalette } from "./theme.js";

export interface StyledLine {
  text: string;
  fg?: string;
}

/** Generate readable unified-diff-like lines for Edit/Write steps. */
export function formatStepDetailLines(step: StepNode, theme: ThemePalette): StyledLine[] {
  const lines: StyledLine[] = [];
  const rec =
    step.input && typeof step.input === "object" && !Array.isArray(step.input)
      ? (step.input as Record<string, unknown>)
      : null;

  if (step.kind === "edit" && rec) {
    const file = String(rec.file_path ?? rec.path ?? "");
    const oldStr = typeof rec.old_string === "string" ? rec.old_string : "";
    const newStr = typeof rec.new_string === "string" ? rec.new_string : "";
    if (file) {
      lines.push({ text: `--- a/${file}`, fg: theme.muted });
      lines.push({ text: `+++ b/${file}`, fg: theme.muted });
      lines.push({ text: "@@ edit @@", fg: theme.diffHunk });
    }
    if (oldStr) {
      for (const l of oldStr.split(/\r?\n/)) {
        lines.push({ text: `- ${l}`, fg: theme.diffDel });
      }
    }
    if (newStr) {
      for (const l of newStr.split(/\r?\n/)) {
        lines.push({ text: `+ ${l}`, fg: theme.diffAdd });
      }
    }
  } else if (step.kind === "write" && rec) {
    const file = String(rec.file_path ?? rec.path ?? "");
    const content = typeof rec.content === "string" ? rec.content : "";
    if (file) {
      lines.push({ text: `+++ b/${file}`, fg: theme.diffHunk });
    }
    for (const l of content.split(/\r?\n/)) {
      lines.push({ text: `+ ${l}`, fg: theme.diffAdd });
    }
  } else if (step.kind === "bash" && rec) {
    const cmd = String(rec.command ?? rec.cmd ?? "");
    if (cmd) {
      lines.push({ text: `$ ${cmd}`, fg: theme.accent });
    }
    if (step.exitCode !== undefined) {
      lines.push({
        text: `exit ${step.exitCode}${step.durationMs ? ` (${(step.durationMs / 1000).toFixed(2)}s)` : ""}`,
        fg: step.exitCode === 0 ? theme.success : theme.error,
      });
    }
  } else if (step.input && typeof step.input === "object" && Object.keys(step.input).length > 0) {
    for (const l of JSON.stringify(step.input, null, 2).split(/\r?\n/)) {
      lines.push({ text: l, fg: theme.muted });
    }
  }

  if (step.output) {
    if (lines.length > 0) {
      lines.push({ text: "── output ──", fg: theme.border });
    }
    for (const l of step.output.split(/\r?\n/)) {
      lines.push({
        text: l,
        fg: step.isError ? theme.error : theme.fg,
      });
    }
  }

  if (lines.length === 0) {
    lines.push({ text: "(no output)", fg: theme.muted });
  }
  return lines;
}

/** Colorize a raw `git diff` string for the diff drawer. */
export function colorizeDiffLines(diffText: string, theme: ThemePalette): StyledLine[] {
  if (!diffText.trim()) {
    return [{ text: "(no changes in this turn)", fg: theme.muted }];
  }
  return diffText.split(/\r?\n/).map((line) => {
    if (line.startsWith("+++") || line.startsWith("---")) {
      return { text: line, fg: theme.muted };
    }
    if (line.startsWith("+")) {
      return { text: line, fg: theme.diffAdd };
    }
    if (line.startsWith("-")) {
      return { text: line, fg: theme.diffDel };
    }
    if (line.startsWith("@@") || line.startsWith("diff --git")) {
      return { text: line, fg: theme.diffHunk };
    }
    return { text: line, fg: theme.fg };
  });
}
