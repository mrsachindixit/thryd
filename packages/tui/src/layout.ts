import {
  type SearchHit,
  type StepNode,
  type ThreadSession,
  type ThreadTurn,
  formatStepSummary,
  getPinnedSteps,
} from "@thryd/core";
import { formatStepDetailLines } from "./highlight.js";
import { type ScreenBuffer, type TextStyle, wrapText } from "./screen.js";
import { type GlyphSet, type ThemePalette, colorByName } from "./theme.js";

export interface FocusTarget {
  id: string;
  kind: "turn" | "subthread" | "step" | "pinned" | "reply";
  turnIndex: number;
  turnID: string;
  stepID?: string;
  rowIndex: number;
}

export interface RenderedRow {
  segments: Array<{
    x: number;
    text: string;
    style?: TextStyle;
  }>;
  focusId?: string;
  turnIndex?: number;
  stepID?: string;
  searchTarget?: "prompt" | "step" | "reply";
  searchLineIndex?: number;
  rawText: string;
}

export interface LayoutResult {
  rows: RenderedRow[];
  focusTargets: FocusTarget[];
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "just now";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export interface LayoutOptions {
  session: ThreadSession;
  turns: readonly ThreadTurn[];
  width: number;
  theme: ThemePalette;
  glyphs: GlyphSet;
  collapsedTurns: ReadonlySet<string>;
  collapsedReplies?: ReadonlySet<string>;
  expandedSteps: ReadonlySet<string>;
  showLineNumbers: boolean;
  spinnerFrame: number;
  nowMs?: number;
  activeSearchHit?: SearchHit;
  searchQuery?: string;
}

function stepBadge(
  step: StepNode,
  glyphs: GlyphSet,
  theme: ThemePalette,
): { text: string; fg: string } {
  if (step.isError || (step.exitCode !== undefined && step.exitCode !== 0)) {
    const code = step.exitCode !== undefined ? `exit ${step.exitCode}` : "error";
    return { text: `${glyphs.cross} ${code}`, fg: theme.error };
  }
  if (step.kind === "bash" && step.output) {
    const dur = step.durationMs ? ` (${(step.durationMs / 1000).toFixed(1)}s)` : "";
    return { text: `${glyphs.check} exit 0${dur}`, fg: theme.success };
  }
  return { text: "", fg: theme.muted };
}

function appendStepTree(
  rows: RenderedRow[],
  focusTargets: FocusTarget[],
  turn: ThreadTurn,
  step: StepNode,
  isLast: boolean,
  prefix: string,
  opts: LayoutOptions,
): void {
  const { theme, glyphs, width, expandedSteps } = opts;
  const innerWidth = Math.max(20, width - 4);
  const connector = isLast ? glyphs.treeLast : glyphs.treeItem;
  const stepFocusId = `step:${turn.id}:${step.id}`;
  const isExpanded = expandedSteps.has(step.id);

  const pinPrefix = step.pinned ? `${glyphs.star} ` : "";
  const firstHighlight = step.highlights[0];
  const titleFg = step.isError
    ? theme.error
    : firstHighlight
      ? colorByName(theme, firstHighlight.color)
      : theme.fg;

  const badge = stepBadge(step, glyphs, theme);
  const rightTag = step.pinned ? " [PINNED]" : isExpanded ? " [-]" : "";
  const maxTitleLen = Math.max(
    12,
    innerWidth -
      prefix.length -
      connector.length -
      pinPrefix.length -
      badge.text.length -
      rightTag.length -
      5,
  );
  const titleText =
    step.title.length > maxTitleLen ? `${step.title.slice(0, maxTitleLen - 1)}…` : step.title;

  const rowIndex = rows.length;
  focusTargets.push({
    id: stepFocusId,
    kind: "step",
    turnIndex: turn.index,
    turnID: turn.id,
    stepID: step.id,
    rowIndex,
  });

  const segments: RenderedRow["segments"] = [
    { x: 2, text: `${glyphs.vert}   ${prefix}${connector} `, style: { fg: theme.border } },
  ];
  let cx = 2 + glyphs.vert.length + 3 + prefix.length + connector.length + 1;
  if (pinPrefix) {
    segments.push({ x: cx, text: pinPrefix, style: { fg: theme.warning, bold: true } });
    cx += pinPrefix.length;
  }
  segments.push({ x: cx, text: titleText, style: { fg: titleFg } });
  cx += titleText.length;

  if (badge.text) {
    segments.push({ x: cx + 2, text: badge.text, style: { fg: badge.fg } });
  }
  if (rightTag) {
    const tagX = Math.max(cx + badge.text.length + 3, width - 2 - rightTag.length);
    segments.push({
      x: tagX,
      text: rightTag,
      style: { fg: step.pinned ? theme.warning : theme.muted, bold: step.pinned },
    });
  }

  rows.push({
    segments,
    focusId: stepFocusId,
    turnIndex: turn.index,
    stepID: step.id,
    searchTarget: "step",
    rawText: `${titleText} ${badge.text}`,
  });

  // Expanded step detail (diff / output, virtualized cap at 40 lines inline; full view in drawer)
  if (isExpanded) {
    const detailLines = formatStepDetailLines(step, theme);
    const childPrefix = `${prefix}${isLast ? "    " : `${glyphs.vert}   `}`;
    const maxInline = 40;
    const slice = detailLines.slice(0, maxInline);
    for (let i = 0; i < slice.length; i++) {
      const dl = slice[i]!;
      const lineNum = opts.showLineNumbers ? `${String(i + 1).padStart(3, " ")} ` : "";
      const textWidth = Math.max(10, innerWidth - childPrefix.length - lineNum.length - 6);
      const clipped = dl.text.length > textWidth ? `${dl.text.slice(0, textWidth - 1)}…` : dl.text;
      const segs: RenderedRow["segments"] = [
        { x: 2, text: `${glyphs.vert}   ${childPrefix}`, style: { fg: theme.border } },
      ];
      let dx = 2 + glyphs.vert.length + 3 + childPrefix.length;
      if (lineNum) {
        segs.push({ x: dx, text: lineNum, style: { fg: theme.muted, dim: true } });
        dx += lineNum.length;
      }
      segs.push({ x: dx, text: clipped, style: { fg: dl.fg ?? theme.fg } });
      rows.push({
        segments: segs,
        focusId: stepFocusId,
        turnIndex: turn.index,
        stepID: step.id,
        searchTarget: "step",
        searchLineIndex: i,
        rawText: dl.text,
      });
    }
    if (detailLines.length > maxInline) {
      rows.push({
        segments: [
          {
            x: 2,
            text: `${glyphs.vert}   ${childPrefix}... (${detailLines.length - maxInline} more lines; press Enter to inspect drawer)`,
            style: { fg: theme.muted, dim: true },
          },
        ],
        focusId: stepFocusId,
        turnIndex: turn.index,
        stepID: step.id,
        rawText: "",
      });
    }
  }

  // Nested subagent child steps
  if (step.children.length > 0) {
    const childPrefix = `${prefix}${isLast ? "    " : `${glyphs.vert}   `}`;
    for (let i = 0; i < step.children.length; i++) {
      appendStepTree(
        rows,
        focusTargets,
        turn,
        step.children[i]!,
        i === step.children.length - 1,
        childPrefix,
        opts,
      );
    }
  }
}

/** Lay out the visible/filtered turns into collapsible conversation rows and focus targets. */
export function buildThreadLayout(opts: LayoutOptions): LayoutResult {
  const { session, turns, width, theme, glyphs, collapsedTurns } = opts;
  const rows: RenderedRow[] = [];
  const focusTargets: FocusTarget[] = [];
  const nowMs = opts.nowMs ?? Date.now();
  const contentWidth = Math.max(20, width - 6);

  if (turns.length === 0) {
    rows.push({
      segments: [
        {
          x: 3,
          text: "No turns yet. Press [i] to compose a prompt, or [:] for commands.",
          style: { fg: theme.muted },
        },
      ],
      rawText: "",
    });
    return { rows, focusTargets };
  }

  const firstTurnInput = turns.find((t) => t.usage.inputTokens > 0)?.usage.inputTokens ?? 0;

  for (let ti = 0; ti < turns.length; ti++) {
    const turn = turns[ti]!;
    if (ti > 0) {
      rows.push({ segments: [], rawText: "" });
      if (turn.compactedBefore) {
        const label = ` ${glyphs.vert === "|" ? "--" : "✂"} ${turn.compactionNote ?? "context compacted"} `;
        const sideLen = Math.max(4, Math.floor((Math.max(20, width - 4) - label.length) / 2));
        const divider = `${glyphs.horiz.repeat(sideLen)}${label}${glyphs.horiz.repeat(sideLen)}`;
        rows.push({
          segments: [
            {
              x: 2,
              text: divider.slice(0, Math.max(10, width - 4)),
              style: { fg: theme.warning, bold: true },
            },
          ],
          rawText: label.trim(),
        });
      } else {
        rows.push({
          segments: [
            {
              x: 2,
              text: glyphs.horiz.repeat(Math.max(10, width - 4)),
              style: { fg: theme.border, dim: true },
            },
          ],
          rawText: "",
        });
      }
      rows.push({ segments: [], rawText: "" });
    } else if (turn.compactedBefore) {
      const label = ` ${glyphs.vert === "|" ? "--" : "✂"} ${turn.compactionNote ?? "context compacted"} `;
      const sideLen = Math.max(4, Math.floor((Math.max(20, width - 4) - label.length) / 2));
      const divider = `${glyphs.horiz.repeat(sideLen)}${label}${glyphs.horiz.repeat(sideLen)}`;
      rows.push({
        segments: [
          {
            x: 2,
            text: divider.slice(0, Math.max(10, width - 4)),
            style: { fg: theme.warning, bold: true },
          },
        ],
        rawText: label.trim(),
      });
    }

    const turnFocusId = `turn:${turn.id}`;
    const relTime = formatRelativeTime(turn.startedAt, nowMs);
    const statusSuffix =
      turn.status === "running"
        ? " · running"
        : turn.status === "interrupted"
          ? " · interrupted"
          : turn.status === "error"
            ? " · error"
            : "";

    const isTokenOutlier =
      turn.usage.inputTokens >= 35_000 ||
      (firstTurnInput > 0 &&
        turn.usage.inputTokens >= 20_000 &&
        turn.usage.inputTokens >= firstTurnInput * 2.5);
    const outlierTag = isTokenOutlier
      ? `  ⚠ ${Math.round(turn.usage.inputTokens / 1000)}k tok`
      : "";
    const headerText = `@you · ${relTime}${statusSuffix}`;

    focusTargets.push({
      id: turnFocusId,
      kind: "turn",
      turnIndex: turn.index,
      turnID: turn.id,
      rowIndex: rows.length,
    });

    const headerSegments: RenderedRow["segments"] = [
      {
        x: 2,
        text: headerText,
        style: { fg: theme.userHeader, bold: true },
      },
    ];
    if (outlierTag && 2 + headerText.length + outlierTag.length < width - 10) {
      headerSegments.push({
        x: 2 + headerText.length,
        text: outlierTag,
        style: { fg: theme.warning, bold: true },
      });
    }
    headerSegments.push({
      x: Math.max(25, width - 8),
      text: `[${turn.index + 1}]`,
      style: { fg: theme.muted, dim: true },
    });

    rows.push({
      segments: headerSegments,
      focusId: turnFocusId,
      turnIndex: turn.index,
      rawText: `@you · ${relTime}`,
    });

    const promptLines = wrapText(turn.prompt || "(empty prompt)", contentWidth);
    for (let pi = 0; pi < promptLines.length; pi++) {
      const line = promptLines[pi]!;
      rows.push({
        segments: [{ x: 2, text: line, style: { fg: theme.fg, bold: true } }],
        focusId: turnFocusId,
        turnIndex: turn.index,
        searchTarget: "prompt",
        searchLineIndex: pi,
        rawText: line,
      });
    }

    rows.push({
      segments: [{ x: 2, text: glyphs.vert, style: { fg: theme.border } }],
      rawText: "",
    });

    // Sub-thread summary bar & nested steps
    if (turn.steps.length > 0 || turn.status === "running") {
      const subFocusId = `sub:${turn.id}`;
      const isCollapsed = collapsedTurns.has(turn.id);
      const summary = formatStepSummary(turn);
      const activeStep = turn.steps[turn.steps.length - 1];
      const spin = glyphs.spinner[opts.spinnerFrame % glyphs.spinner.length]!;

      focusTargets.push({
        id: subFocusId,
        kind: "subthread",
        turnIndex: turn.index,
        turnID: turn.id,
        rowIndex: rows.length,
      });

      if (turn.status === "running" && isCollapsed) {
        const runningText = activeStep
          ? `${spin} Step ${turn.steps.length}: ${activeStep.title}`
          : `${spin} Working...`;
        rows.push({
          segments: [
            { x: 2, text: `${glyphs.branchCollapsed} `, style: { fg: theme.accent } },
            {
              x: 2 + glyphs.branchCollapsed.length + 1,
              text: runningText,
              style: { fg: theme.accent },
            },
          ],
          focusId: subFocusId,
          turnIndex: turn.index,
          rawText: runningText,
        });
      } else if (isCollapsed) {
        const hint = "[Enter: open]";
        const label = `[+] ${summary}`;
        const segs: RenderedRow["segments"] = [
          { x: 2, text: `${glyphs.branchCollapsed} `, style: { fg: theme.border } },
          {
            x: 2 + glyphs.branchCollapsed.length + 1,
            text: label,
            style: { fg: theme.muted, bold: true },
          },
        ];
        if (width - 4 > label.length + hint.length + 6) {
          segs.push({
            x: width - 2 - hint.length,
            text: hint,
            style: { fg: theme.muted, dim: true },
          });
        }
        rows.push({
          segments: segs,
          focusId: subFocusId,
          turnIndex: turn.index,
          rawText: label,
        });

        // Pinned steps rendered directly below the collapsed summary bar
        const pinned = getPinnedSteps(turn);
        for (let pi = 0; pi < pinned.length; pi++) {
          const ps = pinned[pi]!;
          const isLastPin = pi === pinned.length - 1;
          const pinConn = isLastPin ? glyphs.treeLast : glyphs.treeItem;
          const pinFocusId = `pinned:${turn.id}:${ps.id}`;
          const badge = stepBadge(ps, glyphs, theme);
          const hlColor = ps.highlights[0]
            ? colorByName(theme, ps.highlights[0].color)
            : theme.warning;
          const tag = "[PINNED]";
          const avail = Math.max(12, width - 14 - pinConn.length - badge.text.length - tag.length);
          const clippedTitle =
            ps.title.length > avail ? `${ps.title.slice(0, avail - 1)}…` : ps.title;

          focusTargets.push({
            id: pinFocusId,
            kind: "pinned",
            turnIndex: turn.index,
            turnID: turn.id,
            stepID: ps.id,
            rowIndex: rows.length,
          });

          const pinSegs: RenderedRow["segments"] = [
            { x: 2, text: `${glyphs.vert}   ${pinConn} `, style: { fg: theme.border } },
            {
              x: 2 + glyphs.vert.length + 3 + pinConn.length + 1,
              text: `${glyphs.star} `,
              style: { fg: theme.warning, bold: true },
            },
            {
              x: 2 + glyphs.vert.length + 3 + pinConn.length + 1 + glyphs.star.length + 1,
              text: clippedTitle,
              style: { fg: hlColor },
            },
          ];
          if (badge.text) {
            pinSegs.push({
              x:
                2 +
                glyphs.vert.length +
                3 +
                pinConn.length +
                1 +
                glyphs.star.length +
                1 +
                clippedTitle.length +
                2,
              text: badge.text,
              style: { fg: badge.fg },
            });
          }
          pinSegs.push({
            x: Math.max(40, width - 2 - tag.length),
            text: tag,
            style: { fg: theme.warning, bold: true },
          });

          rows.push({
            segments: pinSegs,
            focusId: pinFocusId,
            turnIndex: turn.index,
            stepID: ps.id,
            rawText: `${ps.title} ${badge.text}`,
          });
        }
      } else {
        const label =
          turn.status === "running" && turn.steps.length === 0 && !turn.pendingPermission
            ? `${spin} Waiting for ${opts.session.backend}... (Ctrl+C to interrupt)`
            : turn.status === "running" && !turn.pendingPermission
              ? `${spin} [-] ${summary}`
              : `[-] ${summary}`;
        rows.push({
          segments: [
            { x: 2, text: `${glyphs.branchExpanded} `, style: { fg: theme.accent } },
            {
              x: 2 + glyphs.branchExpanded.length + 1,
              text: label,
              style: { fg: theme.accent, bold: true },
            },
          ],
          focusId: subFocusId,
          turnIndex: turn.index,
          rawText: label,
        });

        for (let si = 0; si < turn.steps.length; si++) {
          appendStepTree(
            rows,
            focusTargets,
            turn,
            turn.steps[si]!,
            si === turn.steps.length - 1,
            "",
            opts,
          );
        }
      }

      rows.push({
        segments: [{ x: 2, text: glyphs.vert, style: { fg: theme.border } }],
        rawText: "",
      });
    }

    // Inline permission approval card if pending
    if (turn.pendingPermission) {
      const perm = turn.pendingPermission;
      const boxW = Math.max(30, width - 8);
      const topBorder = `${glyphs.topLeft}${glyphs.horiz} APPROVAL REQUIRED: ${perm.tool} `;
      const topFill = glyphs.horiz.repeat(Math.max(1, boxW - topBorder.length - 1));
      rows.push({
        segments: [
          {
            x: 4,
            text: `${topBorder}${topFill}${glyphs.topRight}`,
            style: { fg: theme.warning, bold: true },
          },
        ],
        rawText: topBorder,
      });
      const inputPreview = JSON.stringify(perm.input);
      const wrappedInput = wrapText(inputPreview, boxW - 4).slice(0, 4);
      for (const wl of wrappedInput) {
        rows.push({
          segments: [
            { x: 4, text: glyphs.vert, style: { fg: theme.warning } },
            { x: 6, text: wl, style: { fg: theme.fg } },
            { x: 4 + boxW - 1, text: glyphs.vert, style: { fg: theme.warning } },
          ],
          rawText: wl,
        });
      }
      const actionLine = "[y] allow once   [a] allow session   [n] deny   [d] inspect";
      rows.push({
        segments: [
          { x: 4, text: glyphs.vert, style: { fg: theme.warning } },
          { x: 6, text: actionLine, style: { fg: theme.accent, bold: true } },
          { x: 4 + boxW - 1, text: glyphs.vert, style: { fg: theme.warning } },
        ],
        rawText: actionLine,
      });
      rows.push({
        segments: [
          {
            x: 4,
            text: `${glyphs.bottomLeft}${glyphs.horiz.repeat(Math.max(1, boxW - 2))}${glyphs.bottomRight}`,
            style: { fg: theme.warning },
          },
        ],
        rawText: "",
      });
    }

    // Main assistant reply (collapsible!)
    if (turn.reply || turn.errorMessage || turn.status === "interrupted") {
      const replyFocusId = `reply:${turn.id}`;
      const replyTime = formatRelativeTime(turn.endedAt ?? turn.startedAt, nowMs);
      const isReplyCollapsed = Boolean(opts.collapsedReplies?.has(turn.id));
      focusTargets.push({
        id: replyFocusId,
        kind: "reply",
        turnIndex: turn.index,
        turnID: turn.id,
        rowIndex: rows.length,
      });

      const replyLines = turn.reply ? wrapText(turn.reply, contentWidth - 4) : [];

      if (isReplyCollapsed && turn.reply) {
        const firstLine = (turn.reply.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "").trim();
        const prefixText = `[+] @${session.backend} · ${replyTime}`;
        const countTag = ` (${replyLines.length} lines)`;
        const avail = Math.max(
          10,
          width - 4 - glyphs.branchReply.length - 1 - prefixText.length - 3 - countTag.length,
        );
        const preview = firstLine.length > avail ? `${firstLine.slice(0, avail - 1)}…` : firstLine;
        rows.push({
          segments: [
            { x: 2, text: `${glyphs.branchReply} `, style: { fg: theme.border } },
            {
              x: 2 + glyphs.branchReply.length + 1,
              text: prefixText,
              style: { fg: theme.assistantHeader, bold: true },
            },
            {
              x: 2 + glyphs.branchReply.length + 1 + prefixText.length,
              text: ` — ${preview}${countTag}`,
              style: { fg: theme.muted },
            },
          ],
          focusId: replyFocusId,
          turnIndex: turn.index,
          rawText: `${prefixText} — ${preview}${countTag}`,
        });
      } else {
        const replyHeaderSegs: RenderedRow["segments"] = [
          { x: 2, text: `${glyphs.branchReply} `, style: { fg: theme.border } },
          {
            x: 2 + glyphs.branchReply.length + 1,
            text: `@${session.backend} · ${replyTime}`,
            style: { fg: theme.assistantHeader, bold: true },
          },
        ];
        if (replyLines.length >= 2) {
          const foldHint = glyphs.vert === "|" ? "[-]" : "[−]";
          if (width - 4 > `@${session.backend} · ${replyTime}`.length + foldHint.length + 8) {
            replyHeaderSegs.push({
              x: width - 2 - foldHint.length,
              text: foldHint,
              style: { fg: theme.muted, dim: true },
            });
          }
        }
        rows.push({
          segments: replyHeaderSegs,
          focusId: replyFocusId,
          turnIndex: turn.index,
          rawText: `@${session.backend}`,
        });
      }

      if (turn.reply && !isReplyCollapsed) {
        let inCodeFence = false;
        for (let ri = 0; ri < replyLines.length; ri++) {
          const line = replyLines[ri]!;
          const trimmed = line.trim();
          if (trimmed.startsWith("```")) {
            inCodeFence = !inCodeFence;
            rows.push({
              segments: [{ x: 6, text: line, style: { fg: theme.muted, dim: true } }],
              focusId: replyFocusId,
              turnIndex: turn.index,
              searchTarget: "reply",
              searchLineIndex: ri,
              rawText: line,
            });
            continue;
          }
          if (inCodeFence) {
            rows.push({
              segments: [{ x: 6, text: line, style: { fg: theme.diffHunk } }],
              focusId: replyFocusId,
              turnIndex: turn.index,
              searchTarget: "reply",
              searchLineIndex: ri,
              rawText: line,
            });
            continue;
          }
          // Tint `inline code` spans cleanly without altering raw text
          const segs: RenderedRow["segments"] = [];
          const inlineRe = /`[^`]+`/g;
          let lastIdx = 0;
          let cx = 6;
          for (const m of line.matchAll(inlineRe)) {
            const idx = m.index ?? 0;
            if (idx > lastIdx) {
              const plainPart = line.slice(lastIdx, idx);
              segs.push({ x: cx, text: plainPart, style: { fg: theme.fg } });
              cx += plainPart.length;
            }
            const codePart = m[0];
            segs.push({ x: cx, text: codePart, style: { fg: theme.diffHunk, bold: true } });
            cx += codePart.length;
            lastIdx = idx + codePart.length;
          }
          if (lastIdx < line.length) {
            segs.push({ x: cx, text: line.slice(lastIdx), style: { fg: theme.fg } });
          }
          if (segs.length === 0) {
            segs.push({ x: 6, text: line, style: { fg: theme.fg } });
          }
          rows.push({
            segments: segs,
            focusId: replyFocusId,
            turnIndex: turn.index,
            searchTarget: "reply",
            searchLineIndex: ri,
            rawText: line,
          });
        }
      }

      if (turn.errorMessage) {
        for (const el of wrapText(`Error: ${turn.errorMessage}`, contentWidth - 4)) {
          rows.push({
            segments: [{ x: 6, text: el, style: { fg: theme.error, bold: true } }],
            focusId: replyFocusId,
            turnIndex: turn.index,
            rawText: el,
          });
        }
      } else if (turn.status === "interrupted") {
        rows.push({
          segments: [{ x: 6, text: "[Turn interrupted by user]", style: { fg: theme.warning } }],
          focusId: replyFocusId,
          turnIndex: turn.index,
          rawText: "[Turn interrupted by user]",
        });
      }
    }
  }

  return { rows, focusTargets };
}

/** Apply search highlight overlay to a row inside ScreenBuffer when active. */
export function renderRowToBuffer(
  buf: ScreenBuffer,
  y: number,
  row: RenderedRow,
  isFocused: boolean,
  theme: ThemePalette,
  searchQuery?: string,
): void {
  if (isFocused && theme.selectedBg) {
    buf.fillRow(y, " ", { bg: theme.selectedBg });
  }
  for (const seg of row.segments) {
    const baseStyle = seg.style ?? {};
    let style = baseStyle;
    if (isFocused && theme.selectedBg) {
      const fg =
        !baseStyle.fg || baseStyle.fg === theme.fg
          ? theme.selectedFg || baseStyle.fg
          : baseStyle.fg === theme.muted || baseStyle.fg === theme.border
            ? theme.selectedMutedFg || baseStyle.fg
            : baseStyle.fg;
      style = { ...baseStyle, fg, bg: theme.selectedBg };
    }
    buf.writeText(seg.x, y, seg.text, style);

    if (searchQuery && row.searchTarget && seg.text.length > 0) {
      const lowerSeg = seg.text.toLowerCase();
      const lowerQ = searchQuery.toLowerCase();
      let idx = lowerSeg.indexOf(lowerQ);
      while (idx !== -1) {
        buf.writeText(seg.x + idx, y, seg.text.slice(idx, idx + searchQuery.length), {
          fg: theme.searchHitFg,
          bg: theme.searchHitBg,
          bold: true,
        });
        idx = lowerSeg.indexOf(lowerQ, idx + Math.max(1, searchQuery.length));
      }
    }
  }
}
