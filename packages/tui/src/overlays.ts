import type { GlobalSearchHit, SessionAuditFile } from "@thryd/core";
import type { ScreenBuffer } from "./screen.js";
import type { GlyphSet, ThemePalette } from "./theme.js";

export interface OverlayBoxGeometry {
  y0: number;
  listH: number;
  scrollStart: number;
}

export interface GlobalSearchRenderState {
  query: string;
  hits: readonly GlobalSearchHit[];
  selected: number;
  sourceCount: number;
}

export function renderGlobalSearchOverlay(
  buf: ScreenBuffer,
  startY: number,
  bodyH: number,
  width: number,
  theme: ThemePalette,
  glyphs: GlyphSet,
  state: GlobalSearchRenderState,
): OverlayBoxGeometry {
  const x0 = 1;
  const innerW = Math.max(20, width - 2);
  const y0 = startY;

  for (let dy = 0; dy < bodyH; dy++) {
    const y = y0 + dy;
    buf.fillRow(y, " ", { fg: theme.fg });
    buf.setCell(0, y, glyphs.vert, { fg: theme.border });
    buf.setCell(width - 1, y, glyphs.vert, { fg: theme.border });
  }

  buf.writeText(x0, y0, " ".repeat(innerW), { bg: theme.statusBg });
  const header = ` GLOBAL SEARCH (${state.sourceCount} local sessions)  ·  ${state.hits.length} hit(s)`;
  buf.writeText(
    x0 + 1,
    y0,
    header,
    { fg: theme.menuSearch, bg: theme.statusBg, bold: true },
    innerW - 2,
  );

  const queryY = y0 + 1;
  if (queryY < y0 + bodyH) {
    buf.writeText(x0, queryY, " ".repeat(innerW), { bg: theme.inputBg });
    const promptText = ` Query (regex): ${state.query}█`;
    buf.writeText(
      x0 + 1,
      queryY,
      promptText,
      { fg: theme.inputFg, bg: theme.inputBg, bold: true },
      innerW - 2,
    );
  }

  const actionsY = y0 + 2;
  if (actionsY < y0 + bodyH) {
    buf.writeText(x0, actionsY, " ".repeat(innerW), { bg: theme.statusBg });
    buf.writeText(
      x0 + 1,
      actionsY,
      " [Type] Filter all local CLI transcripts   [↑↓] Select   [Enter/Click] Open session   [Esc] Back",
      { fg: theme.muted, bg: theme.statusBg },
      innerW - 2,
    );
  }

  const sepY = y0 + 3;
  if (sepY < y0 + bodyH) {
    buf.writeText(x0 + 1, sepY, glyphs.horiz.repeat(Math.max(0, innerW - 2)), {
      fg: theme.border,
    });
  }

  const listTop = y0 + 4;
  const listH = Math.max(1, bodyH - 4);
  if (!state.query.trim()) {
    if (listTop < y0 + bodyH) {
      buf.writeText(
        x0 + 3,
        listTop + 1,
        "Type a keyword or regex to search across all saved Claude, OpenCode, Pi, and agy sessions locally.",
        { fg: theme.muted },
        innerW - 6,
      );
    }
    return { y0: listTop, listH, scrollStart: 0 };
  }

  if (state.hits.length === 0) {
    if (listTop < y0 + bodyH) {
      buf.writeText(
        x0 + 3,
        listTop + 1,
        `No matches found for "${state.query}" across ${state.sourceCount} local session(s).`,
        { fg: theme.warning },
        innerW - 6,
      );
    }
    return { y0: listTop, listH, scrollStart: 0 };
  }

  const cardHeight = 2;
  const maxVisible = Math.max(1, Math.floor(listH / cardHeight));
  const clampedSel = Math.max(0, Math.min(state.selected, state.hits.length - 1));
  const scrollStart = Math.max(
    0,
    Math.min(clampedSel - Math.floor(maxVisible / 2), Math.max(0, state.hits.length - maxVisible)),
  );

  let y = listTop;
  for (let i = scrollStart; i < state.hits.length && y < listTop + listH; i++) {
    const hit = state.hits[i]!;
    const isSel = i === clampedSel;
    const rowBg = isSel ? theme.selectedBg : undefined;
    if (isSel) {
      for (let r = 0; r < cardHeight && y + r < listTop + listH; r++) {
        buf.writeText(x0 + 1, y + r, " ".repeat(Math.max(0, innerW - 2)), { bg: rowBg });
      }
    }
    buf.writeText(x0 + 2, y, isSel ? "▸" : "•", {
      fg: theme.accent,
      bg: rowBg,
      bold: true,
    });
    const tag = `[${hit.backend}]`;
    buf.writeText(x0 + 4, y, tag, { fg: theme.menuCommands, bg: rowBg, bold: true });
    buf.writeText(
      x0 + 5 + tag.length,
      y,
      `${hit.sessionTitle}  (line ${hit.lineNumber})`,
      { fg: isSel ? theme.selectedFg : theme.fg, bg: rowBg, bold: isSel },
      Math.max(8, innerW - tag.length - 8),
    );
    y++;

    if (y < listTop + listH) {
      buf.writeText(
        x0 + 4,
        y,
        hit.snippet,
        { fg: isSel ? theme.selectedMutedFg : theme.muted, bg: rowBg },
        innerW - 6,
      );
      y++;
    }
  }

  return { y0: listTop, listH, scrollStart };
}

export interface AuditRenderState {
  files: readonly SessionAuditFile[];
  selected: number;
  confirmRevertPath?: string;
  readOnly: boolean;
}

export function renderAuditOverlay(
  buf: ScreenBuffer,
  startY: number,
  bodyH: number,
  width: number,
  theme: ThemePalette,
  glyphs: GlyphSet,
  state: AuditRenderState,
): OverlayBoxGeometry {
  const x0 = 1;
  const innerW = Math.max(20, width - 2);
  const y0 = startY;

  for (let dy = 0; dy < bodyH; dy++) {
    const y = y0 + dy;
    buf.fillRow(y, " ", { fg: theme.fg });
    buf.setCell(0, y, glyphs.vert, { fg: theme.border });
    buf.setCell(width - 1, y, glyphs.vert, { fg: theme.border });
  }

  const totalAdded = state.files.reduce((a, f) => a + f.addedLines, 0);
  const totalRemoved = state.files.reduce((a, f) => a + f.removedLines, 0);
  buf.writeText(x0, y0, " ".repeat(innerW), { bg: theme.statusBg });
  buf.writeText(
    x0 + 1,
    y0,
    ` SESSION NET AUDIT  ·  ${state.files.length} modified file(s)  ·  +${totalAdded} -${totalRemoved}`,
    { fg: theme.accent, bg: theme.statusBg, bold: true },
    innerW - 2,
  );

  const actionsY = y0 + 1;
  if (actionsY < y0 + bodyH) {
    buf.writeText(x0, actionsY, " ".repeat(innerW), { bg: theme.statusBg });
    const bar = state.confirmRevertPath
      ? ` Revert "${state.confirmRevertPath}" cleanly?  [y] Confirm single-file undo   [n / Esc] Cancel`
      : state.readOnly
        ? " [Enter/p] Quick-Peek   [d] Diff   [↑↓/Click] Select   [Esc] Back"
        : " [Enter/p] Quick-Peek   [d] Net Diff   [u] Per-File Undo   [o] $EDITOR   [Esc] Back";
    buf.writeText(
      x0 + 1,
      actionsY,
      bar,
      {
        fg: state.confirmRevertPath ? theme.warning : theme.muted,
        bg: theme.statusBg,
        bold: Boolean(state.confirmRevertPath),
      },
      innerW - 2,
    );
  }

  const sepY = y0 + 2;
  if (sepY < y0 + bodyH) {
    buf.writeText(x0 + 1, sepY, glyphs.horiz.repeat(Math.max(0, innerW - 2)), {
      fg: theme.border,
    });
  }

  const listTop = y0 + 3;
  const listH = Math.max(1, bodyH - 3);
  if (state.files.length === 0) {
    if (listTop < y0 + bodyH) {
      buf.writeText(
        x0 + 3,
        listTop + 1,
        "No files have been created or modified in this session yet.",
        { fg: theme.muted },
        innerW - 6,
      );
    }
    return { y0: listTop, listH, scrollStart: 0 };
  }

  const cardHeight = 2;
  const maxVisible = Math.max(1, Math.floor(listH / cardHeight));
  const clampedSel = Math.max(0, Math.min(state.selected, state.files.length - 1));
  const scrollStart = Math.max(
    0,
    Math.min(clampedSel - Math.floor(maxVisible / 2), Math.max(0, state.files.length - maxVisible)),
  );

  let y = listTop;
  for (let i = scrollStart; i < state.files.length && y < listTop + listH; i++) {
    const f = state.files[i]!;
    const isSel = i === clampedSel;
    const rowBg = isSel ? theme.selectedBg : undefined;
    if (isSel) {
      for (let r = 0; r < cardHeight && y + r < listTop + listH; r++) {
        buf.writeText(x0 + 1, y + r, " ".repeat(Math.max(0, innerW - 2)), { bg: rowBg });
      }
    }

    const totalOps = f.edits + f.writes;
    const badge = f.writes > 0 && f.edits === 0 ? "NEW " : "MOD ";
    const badgeFg = f.writes > 0 && f.edits === 0 ? theme.success : theme.warning;
    buf.writeText(x0 + 2, y, isSel ? "▸" : "•", { fg: theme.accent, bg: rowBg, bold: true });
    buf.writeText(x0 + 4, y, `[${badge.trim()}]`, { fg: badgeFg, bg: rowBg, bold: true });
    const stats = `(+${f.addedLines} -${f.removedLines})`;
    const fileX = x0 + 11;
    const maxFileW = Math.max(12, innerW - 14 - stats.length);
    buf.writeText(
      fileX,
      y,
      f.filePath,
      { fg: isSel ? theme.selectedFg : theme.fg, bg: rowBg, bold: isSel },
      maxFileW,
    );
    buf.writeText(x0 + innerW - stats.length - 2, y, stats, {
      fg: theme.diffAdd,
      bg: rowBg,
      bold: isSel,
    });
    y++;

    if (y < listTop + listH) {
      const turnsList = f.turnIndices.map((idx) => `#${idx + 1}`).join(", ");
      const snapLabel = f.beforeTree && f.afterTree ? " · git undo ready" : "";
      buf.writeText(
        x0 + 4,
        y,
        `${totalOps} edit(s) across Turn(s) ${turnsList}${snapLabel}`,
        { fg: isSel ? theme.selectedMutedFg : theme.muted, bg: rowBg },
        innerW - 6,
      );
      y++;
    }
  }

  return { y0: listTop, listH, scrollStart };
}
