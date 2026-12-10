import { execSync, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import {
  type AgentEvent,
  type BackendName,
  DEFAULT_CONFIG,
  type DesignJourney,
  type GitBranchInfo,
  type GlobalSearchHit,
  type HighlightRule,
  type JourneyKind,
  type ManualApprovalEntry,
  PERMISSION_CATEGORIES,
  type QuickfixEntry,
  type SearchHit,
  type SessionAuditFile,
  type SessionInsightsReport,
  type StepNode,
  type ThreadSession,
  type ThreadTurn,
  type ThrydConfig,
  type ThrydState,
  TurnGrouper,
  applyHighlights,
  applyHighlightsToTurn,
  buildContextHandoffPrompt,
  buildDesignJourney,
  buildJourneyLlmPrompt,
  buildPrDescription,
  buildQuickfixList,
  buildSessionAudit,
  buildSessionInsights,
  checkForUpdates,
  createGitSnapshot,
  cyclePermissionAction,
  detectSessionLoops,
  evaluatePermissionPolicy,
  exportHtml,
  exportJourneyMarkdown,
  exportMarkdown,
  extractPermissionTarget,
  filterTurns,
  formatInsightsMarkdown,
  fuzzyMatchTurns,
  gcGitSnapshots,
  getChangedFiles,
  getDefaultConfigPath,
  getGitBranchInfo,
  getHighlightedSteps,
  getPerFileTreeDiff,
  getPermissionCategoryAction,
  getTreeDiff,
  getTurnTouchedFiles,
  inferModelTier,
  isCategoryPrefRule,
  loadConfig,
  loadState,
  parseCommandString,
  parseConfigToml,
  resetPermissionCategories,
  resolveExecutable,
  revertSingleFileDiff,
  revertTurnDiff,
  saveConfig,
  saveState,
  searchSessionFiles,
  searchTurns,
  serializeConfigToml,
  setPermissionCategoryAction,
  shouldAutoExpandTurn,
} from "@thryd/core";
import { extractActiveAtToken, filterWorkspaceFiles, scanWorkspaceFiles } from "./files.js";
import { type StyledLine, colorizeDiffLines, formatStepDetailLines } from "./highlight.js";
import { type KeyEvent, parseKeyEvents } from "./keys.js";
import {
  type FocusTarget,
  type RenderedRow,
  buildThreadLayout,
  renderRowToBuffer,
} from "./layout.js";
import {
  type OverlayBoxGeometry,
  renderAuditOverlay,
  renderGlobalSearchOverlay,
} from "./overlays.js";
import { ScreenBuffer, wrapText } from "./screen.js";
import { type SlashCommandItem, buildSlashCommandCatalog, filterSlashCommands } from "./slash.js";
import { TerminalHost, copyToClipboard, pasteFromClipboard, sendNotification } from "./terminal.js";
import {
  ASCII_GLYPHS,
  type GlyphSet,
  THEMES,
  type ThemePalette,
  UNICODE_GLYPHS,
  resolveTheme,
} from "./theme.js";

export type AppMode = "NORMAL" | "INSERT" | "SEARCH" | "COMMAND" | "APPROVAL" | "PIPE";

export interface SessionSummaryItem {
  sessionID: string;
  title: string;
  cwd: string;
  backend: string;
  filePath?: string;
  updatedAt: number;
}

export interface LiveBackendHandle {
  sendPrompt(text: string): void;
  sendPermissionResponse?(decision: {
    requestID: string;
    allow: boolean;
    message?: string;
    updatedInput?: unknown;
  }): void;
  setPermissionMode?(mode: string): void;
  interrupt(): void;
  close(): void;
}

export interface ThrydAppOptions {
  initialSession?: ThreadSession;
  config?: ThrydConfig;
  configPath?: string;
  permissionMode?: string;
  keepOpen?: boolean;
  ascii?: boolean;
  noColor?: boolean;
  readOnly?: boolean;
  backend?: LiveBackendHandle;
  availableBackends?: BackendName[];
  availableSessions?: SessionSummaryItem[];
  workspaceFiles?: string[];
  onNewSession?: () => Promise<ThreadSession | null>;
  onSwitchSession?: (item: SessionSummaryItem) => Promise<ThreadSession | null>;
  onSwitchBackend?: (backend: BackendName) => Promise<{
    session: ThreadSession;
    backend: LiveBackendHandle;
    sessions?: SessionSummaryItem[];
  } | null>;
  onOpenNativeCli?: (backend: BackendName, reasonCmd?: string) => void;
  onQuit?: () => void;
  currentVersion?: string;
  updateCheckFn?: typeof checkForUpdates;
  gitInfo?: GitBranchInfo;
  nowMs?: number;
}

interface DrawerState {
  title: string;
  lines: StyledLine[];
  scroll: number;
  filePath?: string;
}

interface PickerState {
  kind: "turns" | "sessions";
  scope?: "backend" | "all";
  query: string;
  selected: number;
}

interface UndoConfirmState {
  turnIndex: number;
  turnID: string;
  files: string[];
  beforeTree: string;
  afterTree: string;
}

type TopMenuId =
  | "sessions"
  | "journey"
  | "insights"
  | "search"
  | "highlights"
  | "commands"
  | "mode"
  | "tools"
  | "view"
  | "help"
  | "quit";
type DropdownMenuId = "commands" | "mode" | "tools" | "view";

interface HighlightFormState {
  step: "pattern" | "name" | "color";
  pattern: string;
  name: string;
  colorIdx: number;
  autoExpand: boolean;
}

const HIGHLIGHT_COLORS = ["yellow", "green", "red", "cyan", "magenta", "blue"] as const;

interface MenuActionItem {
  label: string;
  hint?: string;
  run: () => void;
}

interface ActiveDropdownMenu {
  id: DropdownMenuId;
  selected: number;
  x0: number;
  y0: number;
  boxW: number;
  items: MenuActionItem[];
}

const COMMANDS = [
  "q",
  "w",
  "filter",
  "marks",
  "copen",
  "diff",
  "undo",
  "resume",
  "sessions",
  "theme",
  "set",
  "edit",
  "gc",
  "help",
];

interface WrappedPromptLine {
  text: string;
  startOffset: number;
  endOffset: number;
}

function wrapPromptBuffer(buf: string, maxCols: number): WrappedPromptLine[] {
  const width = Math.max(8, maxCols);
  const lines: WrappedPromptLine[] = [];
  let offset = 0;
  const paragraphs = buf.split("\n");
  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p]!;
    if (para.length === 0) {
      lines.push({ text: "", startOffset: offset, endOffset: offset });
    } else {
      let i = 0;
      while (i < para.length) {
        let end = Math.min(para.length, i + width);
        if (end < para.length) {
          const lastSpace = para.lastIndexOf(" ", end);
          if (lastSpace > i + Math.floor(width * 0.3)) {
            end = lastSpace + 1;
          }
        }
        lines.push({
          text: para.slice(i, end),
          startOffset: offset + i,
          endOffset: offset + end,
        });
        i = end;
      }
    }
    offset += para.length + 1;
  }
  return lines.length > 0 ? lines : [{ text: "", startOffset: 0, endOffset: 0 }];
}

function findCursorInWrappedPrompt(
  lines: readonly WrappedPromptLine[],
  cursor: number,
): { row: number; col: number } {
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r]!;
    const isLast = r === lines.length - 1;
    const nextLine = lines[r + 1];
    // Cursor belongs on this line if inside [start, end), or at end when next line starts after a newline
    if (
      (cursor >= line.startOffset && cursor < line.endOffset) ||
      (cursor === line.endOffset && (isLast || (nextLine && nextLine.startOffset > line.endOffset)))
    ) {
      return { row: r, col: cursor - line.startOffset };
    }
  }
  const last = lines[lines.length - 1]!;
  return { row: Math.max(0, lines.length - 1), col: last.text.length };
}

function formatTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function findStepById(steps: StepNode[], id: string): StepNode | undefined {
  for (const s of steps) {
    if (s.id === id) return s;
    const nested = findStepById(s.children, id);
    if (nested) return nested;
  }
  return undefined;
}

export class ThrydApp {
  private grouper: TurnGrouper;
  private config: ThrydConfig;
  private configPath?: string;
  private permissionMode: string;
  private keepOpen: boolean;
  private ascii: boolean;
  private noColor: boolean;
  private readOnly: boolean;
  private backend?: LiveBackendHandle;
  private availableBackends: BackendName[];
  private availableSessions: SessionSummaryItem[];
  private workspaceFiles: string[];
  private onNewSession?: () => Promise<ThreadSession | null>;
  private onSwitchSession?: (item: SessionSummaryItem) => Promise<ThreadSession | null>;
  private onSwitchBackend?: (backend: BackendName) => Promise<{
    session: ThreadSession;
    backend: LiveBackendHandle;
    sessions?: SessionSummaryItem[];
  } | null>;
  private onOpenNativeCli?: (backend: BackendName, reasonCmd?: string) => void;
  private onQuit?: () => void;
  private fixedNowMs?: number;
  private currentVersion: string;
  private updateCheckFn: typeof checkForUpdates;

  private theme: ThemePalette;
  private glyphs: GlyphSet;
  private state: ThrydState;
  private gitInfo: GitBranchInfo;

  private mode: AppMode = "NORMAL";
  private collapsedTurns = new Set<string>();
  private collapsedReplies = new Set<string>();
  private highlightedTurns = new Set<string>();
  private autoExpandedTurnIDs = new Set<string>();
  private manuallyExpandedTurnIDs = new Set<string>();
  private manuallyCollapsedTurnIDs = new Set<string>();
  private expandedSteps = new Set<string>();
  private activeHighlightIdx = -1;
  private focusedIdx = 0;
  private scrollTop = 0;
  private followMode = true;
  private hasNewActivity = false;
  private mouseCaptureEnabled = true;
  private lastBodyRange = { startY: 2, bodyH: 10, maxScroll: 0 };
  private lastPromptRows = 1;
  private lastPickerBox = { x0: 2, y0: 3, boxW: 60, boxH: 10, scrollStart: 0 };
  private lastRenderedBuf: ScreenBuffer | null = null;
  private mouseDrag: {
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    dragging: boolean;
  } | null = null;
  private selection: { startX: number; startY: number; endX: number; endY: number } | null = null;

  // Input / command / search buffers
  private countPrefix = "";
  private pendingKey = "";
  private inputBuffer = "";
  private inputCursor = 0;
  private liveSlashCommands: string[] = [];
  private slashCatalog: SlashCommandItem[] = [];
  private slashMenuSelected = 0;
  private fileMenuSelected = 0;
  private historyIdx = -1;
  private commandBuffer = "";
  private searchBuffer = "";
  private searchBackward = false;
  private activeSearchQuery = "";
  private searchHits: SearchHit[] = [];
  private activeHitIdx = -1;
  private filterQuery = "";
  private pipeBuffer = "";
  private statusToast = "";
  private lastCtrlCTime = 0;

  // Overlays
  private drawer: DrawerState | null = null;
  private picker: PickerState | null = null;
  private quickfixOpen = false;
  private quickfixSelected = 0;
  private quickfixEntries: QuickfixEntry[] = [];
  private undoConfirm: UndoConfirmState | null = null;
  private pendingBeforeSnapshot: { ref: string; tree: string } | null = null;
  private helpOpen = false;
  private marksOpen = false;
  private highlightsOpen = false;
  private highlightsSelected = 0;
  private highlightForm: HighlightFormState | null = null;
  private journeyOpen = false;
  private journeySelected = 0;
  private journeyNoteInput: { turnID: string; text: string } | null = null;
  private lastJourney: DesignJourney | null = null;
  private lastJourneyBox = { x0: 2, y0: 3, boxW: 72, boxH: 12, scrollStart: 0 };
  private insightsOpen = false;
  private insightsSelected = 0;
  private lastInsights: SessionInsightsReport | null = null;
  private lastInsightsBox = { y0: 5, listH: 12, scrollStart: 0 };
  private prefsOpen = false;
  private prefsSelected = 0;
  private lastPrefsBox = {
    y0: 5,
    listH: 12,
    scrollStart: 0,
    actionsY: 3,
    footerY: 20,
    viewX0: 0,
    viewX1: 0,
    editX0: 0,
    editX1: 0,
    footerLinkX0: 0,
    footerLinkX1: 0,
  };
  private globalSearchOpen = false;
  private globalSearchQuery = "";
  private globalSearchHits: GlobalSearchHit[] = [];
  private globalSearchSelected = 0;
  private lastGlobalSearchBox: OverlayBoxGeometry = { y0: 6, listH: 12, scrollStart: 0 };
  private auditOpen = false;
  private auditFiles: SessionAuditFile[] = [];
  private auditSelected = 0;
  private auditConfirmPath?: string;
  private lastAuditBox: OverlayBoxGeometry = { y0: 5, listH: 12, scrollStart: 0 };
  private manualApprovals = new Map<string, ManualApprovalEntry>();
  private seenLoopKeys = new Set<string>();
  private watchedCompletedTurnIds = new Set<string>();
  private handoffInFlight = false;
  private activeMenu: ActiveDropdownMenu | null = null;
  private menuBarHitboxes: Array<{ id: TopMenuId; x0: number; x1: number }> = [];
  private sessionAllowedTools = new Set<string>();
  private sessionAllowedExact = new Set<string>();

  // Runtime
  private host: TerminalHost | null = null;
  private spinnerFrame = 0;
  private spinnerTimer: ReturnType<typeof setInterval> | null = null;
  private cachedLayout: { rows: RenderedRow[]; focusTargets: FocusTarget[] } = {
    rows: [],
    focusTargets: [],
  };
  private width = 100;
  private height = 30;
  private sessionEnded = false;
  private pendingInitialFocus = false;

  constructor(options: ThrydAppOptions = {}) {
    this.config = options.config ?? structuredClone(DEFAULT_CONFIG);
    this.configPath = options.configPath;
    this.permissionMode = options.permissionMode ?? "default";
    this.keepOpen = options.keepOpen ?? !this.config.ui.auto_collapse;
    this.ascii = options.ascii ?? false;
    this.noColor = options.noColor ?? false;
    this.readOnly = options.readOnly ?? false;
    this.backend = options.backend;
    this.availableBackends = options.availableBackends ?? [];
    this.availableSessions = options.availableSessions ?? [];
    this.onNewSession = options.onNewSession;
    this.onSwitchSession = options.onSwitchSession;
    this.onSwitchBackend = options.onSwitchBackend;
    this.onOpenNativeCli = options.onOpenNativeCli;
    this.onQuit = options.onQuit;
    this.currentVersion = options.currentVersion ?? "0.2.0";
    this.updateCheckFn = options.updateCheckFn ?? checkForUpdates;
    this.fixedNowMs = options.nowMs;
    const initCwd = options.initialSession?.cwd ?? ".";
    this.workspaceFiles = options.workspaceFiles ?? scanWorkspaceFiles(initCwd);

    this.theme = resolveTheme(this.config.ui.theme, this.noColor);
    this.glyphs = this.ascii ? ASCII_GLYPHS : UNICODE_GLYPHS;
    this.state = loadState();
    this.gitInfo = options.gitInfo ?? { isRepo: false, branch: "", dirty: false };

    if (options.initialSession) {
      this.grouper = new TurnGrouper({
        sessionID: options.initialSession.sessionID,
        backend: options.initialSession.backend,
        model: options.initialSession.model,
        cwd: options.initialSession.cwd,
      });
      const sess = this.grouper.getSession();
      sess.turns = options.initialSession.turns;
      sess.totalUsage = options.initialSession.totalUsage;
      sess.totalCostUSD = options.initialSession.totalCostUSD;
      this.initCollapseState();
    } else {
      this.grouper = new TurnGrouper();
    }

    // Start live empty sessions directly in INSERT mode so the prompt bar is ready immediately
    if (!this.readOnly && this.backend && this.getSession().turns.length === 0) {
      this.mode = "INSERT";
    }
    this.refreshSlashCatalog();
  }

  private refreshSlashCatalog(): void {
    const sess = this.getSession();
    this.slashCatalog = buildSlashCommandCatalog(sess.backend, sess.cwd, this.liveSlashCommands);
  }

  getSession(): ThreadSession {
    return this.grouper.getSession();
  }

  /** Replace the active live backend handle (e.g. after resuming a session or switching CLIs). */
  setBackend(handle: LiveBackendHandle): void {
    this.backend = handle;
  }

  /** Update the discovered session summaries list. */
  setAvailableSessions(items: SessionSummaryItem[]): void {
    this.availableSessions = items;
  }

  /**
   * Temporarily suspend thryd's alternate screen and hand the real TTY directly to the native CLI
   * for interactive setup/admin flows (/plugin, /mcp, /login, /config), then return cleanly to thryd.
   */
  private openNativeCli(reasonCmd?: string): boolean {
    const backend = this.getSession().backend;
    if (this.onOpenNativeCli) {
      this.onOpenNativeCli(backend, reasonCmd);
      this.statusToast = `Handed off ${reasonCmd ?? backend} to native ${backend}`;
      return true;
    }
    if (!this.host) {
      return false;
    }
    const cwd = this.getSession().cwd || process.cwd();
    const run = (): void => {
      process.stdout.write(
        `\n[thryd] Opening native ${backend}${reasonCmd ? ` for ${reasonCmd}` : ""} — exit ${backend} when done to return to thryd.\n\n`,
      );
      spawnSync(backend, [], {
        stdio: "inherit",
        cwd,
        shell: process.platform === "win32",
      });
    };
    this.host.suspendForExternal(run);
    this.refreshSlashCatalog();
    this.statusToast = `Returned from native ${backend}`;
    return true;
  }

  getMode(): AppMode {
    return this.mode;
  }

  private initCollapseState(): void {
    const sess = this.getSession();
    this.highlightedTurns.clear();
    this.manuallyCollapsedTurnIDs.clear();
    const hasAutoExpand = this.config.highlights.some((h) => h.auto_expand);
    for (const turn of sess.turns) {
      if (hasAutoExpand) {
        applyHighlightsToTurn(turn, this.config.highlights);
        this.highlightedTurns.add(turn.id);
      }
      if (
        !this.keepOpen &&
        turn.status !== "running" &&
        !(hasAutoExpand && shouldAutoExpandTurn(turn))
      ) {
        this.collapsedTurns.add(turn.id);
      }
    }
    this.pendingInitialFocus = sess.turns.length > 0;
  }

  private getVisibleTurns(): ThreadTurn[] {
    const all = this.getSession().turns;
    return this.filterQuery ? filterTurns(all, this.filterQuery) : all;
  }

  /** Ingest a live AgentEvent from an adapter bridge. */
  pushEvent(event: AgentEvent): void {
    const prevRunning = this.getSession().turns.find((t) => t.status === "running");
    this.grouper.push(event);
    const session = this.getSession();

    if (event.type === "SessionStarted") {
      if (event.slashCommands && event.slashCommands.length > 0) {
        this.liveSlashCommands = event.slashCommands;
      }
      this.refreshSlashCatalog();
    }

    if (event.type === "UserPrompt") {
      const turn = session.turns.find((t) => t.id === event.turnID);
      if (turn && !this.readOnly && session.cwd) {
        if (this.pendingBeforeSnapshot) {
          const snap = this.pendingBeforeSnapshot;
          this.pendingBeforeSnapshot = null;
          turn.gitSnapshot = { ...turn.gitSnapshot, beforeRef: snap.ref, beforeTree: snap.tree };
        } else {
          void createGitSnapshot(session.cwd, session.sessionID, turn.id, "before").then((snap) => {
            if (snap) {
              turn.gitSnapshot = {
                ...turn.gitSnapshot,
                beforeRef: snap.ref,
                beforeTree: snap.tree,
              };
            }
          });
        }
      }
    }

    if (event.type === "ToolCall" || event.type === "ToolResult" || event.type === "Thinking") {
      const turn = session.turns.find((t) => t.id === event.turnID);
      if (turn) {
        applyHighlightsToTurn(turn, this.config.highlights);
        if (shouldAutoExpandTurn(turn) && !this.manuallyCollapsedTurnIDs.has(turn.id)) {
          this.collapsedTurns.delete(turn.id);
        }
        if (event.type === "ToolResult") {
          const step = findStepById(turn.steps, event.stepID);
          if (step?.highlights.some((h) => h.bell)) {
            sendNotification(`${step.toolName} alert in thryd`);
          }
        }
      }
    }

    if (event.type === "PermissionAsk") {
      const turn = session.turns.find((t) => t.id === event.turnID);
      const removeQueued = (): void => {
        if (turn?.pendingPermissions) {
          turn.pendingPermissions = turn.pendingPermissions.filter(
            (p) => p.requestID !== event.requestID,
          );
          turn.pendingPermission = turn.pendingPermissions[0];
        } else if (turn?.pendingPermission?.requestID === event.requestID) {
          turn.pendingPermission = undefined;
        }
      };

      // 1. Evaluate declarative [[permissions]] policy (deny > ask > allow)
      const exactKey = JSON.stringify([
        event.tool,
        extractPermissionTarget(event.tool, event.input),
      ]);
      const policy = evaluatePermissionPolicy(event.tool, event.input, this.config.permissions);
      const isImplicitDefaultAsk =
        policy?.action === "ask" && policy.rule.name.endsWith(":default");
      const allowedBySession =
        (policy?.action !== "ask" && this.sessionAllowedTools.has(event.tool)) ||
        (isImplicitDefaultAsk && this.sessionAllowedExact.has(exactKey));
      if (policy?.action === "deny") {
        this.backend?.sendPermissionResponse?.({
          requestID: event.requestID,
          allow: false,
          message: `Denied by policy "${policy.rule.name}"`,
        });
        removeQueued();
        this.statusToast = `⛔ Blocked by policy "${policy.rule.name}" (${event.tool})`;
      } else if (policy?.action === "allow" || allowedBySession) {
        this.backend?.sendPermissionResponse?.({
          requestID: event.requestID,
          allow: true,
          updatedInput: event.input,
        });
        removeQueued();
        if (policy?.action === "allow") {
          this.statusToast = `✓ Auto-allowed by policy "${policy.rule.name}" (${event.tool})`;
        }
      } else if (
        (this.mode === "INSERT" && this.inputBuffer.length > 0) ||
        this.mode === "SEARCH" ||
        this.mode === "COMMAND" ||
        this.mode === "PIPE"
      ) {
        // Never hijack keystrokes while the user is actively typing a prompt, search, command, or pipe!
        this.statusToast = `⚠ Approval needed (${event.tool}) — press Esc to review [y/a/n/d]`;
      } else {
        this.mode = "APPROVAL";
      }
    }

    if (event.type === "TurnCompleted") {
      const turn = session.turns.find((t) => t.id === event.turnID) ?? prevRunning;
      if (turn) {
        applyHighlightsToTurn(turn, this.config.highlights);
        if (
          !this.keepOpen &&
          !this.manuallyExpandedTurnIDs.has(turn.id) &&
          !shouldAutoExpandTurn(turn)
        ) {
          this.collapsedTurns.add(turn.id);
        } else if (shouldAutoExpandTurn(turn) && !this.manuallyCollapsedTurnIDs.has(turn.id)) {
          this.collapsedTurns.delete(turn.id);
        }
        if (!this.readOnly && session.cwd) {
          void createGitSnapshot(session.cwd, session.sessionID, turn.id, "after").then((snap) => {
            if (snap) {
              turn.gitSnapshot = { ...turn.gitSnapshot, afterRef: snap.ref, afterTree: snap.tree };
            }
          });
        }
      }
      // Run lightweight deterministic loop & context-spike check (zero tokens)
      const loops = detectSessionLoops(session);
      for (const alert of loops) {
        const key = `${alert.kind}:${alert.target ?? ""}`;
        if (!this.seenLoopKeys.has(key)) {
          this.seenLoopKeys.add(key);
          this.statusToast = `⚠ ${alert.summary} (Alt+I: Insights)`;
          break;
        }
      }
      if (this.mode === "APPROVAL") {
        this.mode = "NORMAL";
      }
    }

    if (!this.followMode) {
      this.hasNewActivity = true;
    }
    this.renderIfMounted();
  }

  /** Start interactive terminal loop. */
  start(): void {
    this.host = new TerminalHost();
    const size = this.host.getSize();
    this.width = size.width;
    this.height = size.height;

    const session = this.getSession();
    if (session.cwd && session.cwd !== ".") {
      void getGitBranchInfo(session.cwd).then((info) => {
        this.gitInfo = info;
        this.renderIfMounted();
      });
    }

    this.host.start(
      (chunk) => {
        for (const ev of parseKeyEvents(chunk)) {
          this.handleKey(ev);
        }
        this.renderIfMounted();
      },
      (w, h) => {
        this.width = w;
        this.height = h;
        this.renderIfMounted();
      },
    );

    this.spinnerTimer = setInterval(() => {
      if (this.getSession().turns.some((t) => t.status === "running")) {
        this.spinnerFrame++;
        this.renderIfMounted();
      }
    }, 100);

    this.renderIfMounted();
  }

  stop(): void {
    if (this.sessionEnded) return;
    this.sessionEnded = true;
    if (this.spinnerTimer) {
      clearInterval(this.spinnerTimer);
      this.spinnerTimer = null;
    }
    saveState(this.state);
    this.host?.stop();
    this.backend?.close();
    this.onQuit?.();
  }

  private renderIfMounted(): void {
    if (!this.host) return;
    const buf = this.renderToBuffer(this.width, this.height);
    this.host.render(buf);
  }

  private getKeyBinding(action: string, defaultKey: string): string {
    return this.config.keymap[action] ?? defaultKey;
  }

  /** Pure render function producing a deterministic ScreenBuffer (usable in golden tests). */
  renderToBuffer(width: number, height: number): ScreenBuffer {
    this.width = width;
    this.height = height;
    const buf = new ScreenBuffer(width, height);
    buf.clear({ fg: this.theme.fg });

    const session = this.getSession();
    const allVisibleTurns = this.getVisibleTurns();
    const curFocusedTurn = this.cachedLayout.focusTargets[this.focusedIdx]?.turnIndex ?? 0;
    const windowSize = Math.max(30, height);
    let turns: readonly ThreadTurn[] = allVisibleTurns;
    if (allVisibleTurns.length > windowSize * 2) {
      if (this.followMode || this.pendingInitialFocus) {
        turns = allVisibleTurns.slice(-windowSize);
      } else {
        const start = Math.max(0, curFocusedTurn - Math.floor(windowSize / 2));
        turns = allVisibleTurns.slice(start, start + windowSize);
      }
    }
    for (const t of turns) {
      if (!this.highlightedTurns.has(t.id)) {
        applyHighlightsToTurn(t, this.config.highlights);
        this.highlightedTurns.add(t.id);
      }
    }
    const activeHit =
      this.activeHitIdx >= 0 && this.activeHitIdx < this.searchHits.length
        ? this.searchHits[this.activeHitIdx]
        : undefined;

    const layout = buildThreadLayout({
      session,
      turns,
      width,
      theme: this.theme,
      glyphs: this.glyphs,
      collapsedTurns: this.collapsedTurns,
      collapsedReplies: this.collapsedReplies,
      expandedSteps: this.expandedSteps,
      showLineNumbers: this.config.ui.show_line_numbers,
      spinnerFrame: this.spinnerFrame,
      nowMs: this.fixedNowMs,
      activeSearchHit: activeHit,
      searchQuery: this.activeSearchQuery,
    });
    this.cachedLayout = layout;

    if (this.pendingInitialFocus) {
      this.pendingInitialFocus = false;
      const lastTurnIndex = allVisibleTurns[allVisibleTurns.length - 1]?.index ?? 0;
      const lastTurnTarget = layout.focusTargets.findIndex(
        (f) => f.turnIndex === lastTurnIndex && f.kind === "turn",
      );
      if (lastTurnTarget !== -1) {
        this.focusedIdx = lastTurnTarget;
      }
    }

    if (layout.focusTargets.length > 0) {
      this.focusedIdx = Math.max(0, Math.min(this.focusedIdx, layout.focusTargets.length - 1));
    } else {
      this.focusedIdx = 0;
    }

    const headerRows = 2;
    const showDockedPrompt = !this.readOnly && Boolean(this.backend);
    const promptTextX = 13; // 2 + " INSERT " (8) + 1 + "▸ " (2)
    const promptAvailCols = Math.max(8, width - promptTextX - 2);
    const wrappedPrompt =
      this.mode === "INSERT" && this.inputBuffer.length > 0
        ? wrapPromptBuffer(this.inputBuffer, promptAvailCols)
        : [{ text: "", startOffset: 0, endOffset: 0 }];
    const maxPromptRows = Math.min(6, Math.max(1, height - headerRows - 6));
    const promptRows =
      this.mode === "INSERT"
        ? Math.min(maxPromptRows, Math.max(1, wrappedPrompt.length))
        : showDockedPrompt
          ? 1
          : 0;
    this.lastPromptRows = promptRows;
    const footerRows = promptRows + 2;
    const bodyHeight = Math.max(3, height - headerRows - footerRows);

    // Keep focused item in viewport when followMode is off, or scroll to bottom when followMode is on
    const focusedTarget = layout.focusTargets[this.focusedIdx];
    const maxScroll = Math.max(0, layout.rows.length - bodyHeight);
    if (this.followMode) {
      this.scrollTop = maxScroll;
      this.hasNewActivity = false;
    } else if (focusedTarget) {
      if (focusedTarget.rowIndex < this.scrollTop) {
        this.scrollTop = focusedTarget.rowIndex;
      } else if (focusedTarget.rowIndex >= this.scrollTop + bodyHeight) {
        this.scrollTop = focusedTarget.rowIndex - bodyHeight + 1;
      }
      this.scrollTop = Math.max(0, Math.min(this.scrollTop, maxScroll));
    }

    // 1. Header bar
    const gitStr = this.gitInfo.isRepo
      ? ` · ${this.gitInfo.branch}${this.gitInfo.dirty ? "*" : ""}`
      : "";
    const filterTag = this.filterQuery ? ` [filter: ${this.filterQuery}]` : "";
    const rightHeader = ` backend: ${session.backend}${gitStr}${filterTag} `;
    const leftHeader = `${this.glyphs.topLeft}${this.glyphs.horiz} thryd `;
    const fillLen = Math.max(1, width - leftHeader.length - rightHeader.length - 1);
    buf.writeText(0, 0, leftHeader, { fg: this.theme.accent, bold: true });
    buf.writeText(leftHeader.length, 0, this.glyphs.horiz.repeat(fillLen), {
      fg: this.theme.border,
    });
    buf.writeText(leftHeader.length + fillLen, 0, rightHeader, { fg: this.theme.muted });
    buf.writeText(width - 1, 0, this.glyphs.topRight, { fg: this.theme.border });

    // 1b. Sleek 1-line Top Menu Bar (clickable + Alt+S/C/T/V/H/Q shortcuts)
    this.renderTopMenuBar(buf, width);

    // 2. Main scrollable thread body
    this.lastBodyRange = { startY: headerRows, bodyH: bodyHeight, maxScroll };
    for (let y = 0; y < bodyHeight; y++) {
      const rowIdx = this.scrollTop + y;
      const screenY = headerRows + y;
      buf.setCell(0, screenY, this.glyphs.vert, { fg: this.theme.border });
      buf.setCell(width - 1, screenY, this.glyphs.vert, { fg: this.theme.border });

      const row = layout.rows[rowIdx];
      if (!row) continue;
      const isFocused = Boolean(focusedTarget && row.focusId === focusedTarget.id);
      renderRowToBuffer(buf, screenY, row, isFocused, this.theme, this.activeSearchQuery);
      // Redraw border cells if selectedBg filled row
      buf.setCell(0, screenY, this.glyphs.vert, { fg: this.theme.border });
      buf.setCell(width - 1, screenY, this.glyphs.vert, { fg: this.theme.border });
    }

    // 2b. Interactive vertical scrollbar on right border whenever content exceeds viewport
    if (maxScroll > 0 && bodyHeight >= 4) {
      const isAscii = this.glyphs.vert === "|";
      const upGlyph = isAscii ? "^" : "▲";
      const downGlyph = isAscii ? "v" : "▼";
      const trackGlyph = isAscii ? "|" : "░";
      const thumbGlyph = isAscii ? "#" : "█";
      buf.setCell(width - 1, headerRows, upGlyph, {
        fg: this.scrollTop > 0 ? this.theme.accent : this.theme.muted,
        bold: this.scrollTop > 0,
      });
      buf.setCell(width - 1, headerRows + bodyHeight - 1, downGlyph, {
        fg: this.scrollTop < maxScroll ? this.theme.accent : this.theme.muted,
        bold: this.scrollTop < maxScroll,
      });
      const trackLen = bodyHeight - 2;
      const thumbSize = Math.max(1, Math.round((bodyHeight / layout.rows.length) * trackLen));
      const thumbStart = Math.round(
        (this.scrollTop / maxScroll) * Math.max(0, trackLen - thumbSize),
      );
      for (let i = 0; i < trackLen; i++) {
        const isThumb = i >= thumbStart && i < thumbStart + thumbSize;
        buf.setCell(width - 1, headerRows + 1 + i, isThumb ? thumbGlyph : trackGlyph, {
          fg: isThumb ? this.theme.accent : this.theme.border,
        });
      }
    }

    if (allVisibleTurns.length === 0) {
      this.renderEmptyWelcome(buf, headerRows, bodyHeight, width);
    }

    // 2c. Paint live mouse drag text selection in VS Code selection blue
    if (this.selection) {
      const { r1, c1, r2, c2 } = this.getNormalizedSelection(this.selection);
      const minY = headerRows;
      const maxY = headerRows + bodyHeight - 1;
      for (let sy = Math.max(minY, r1); sy <= Math.min(maxY, r2); sy++) {
        const startCol = Math.max(1, sy === r1 ? c1 : 1);
        const endCol = Math.min(width - 2, sy === r2 ? c2 : width - 2);
        for (let sx = startCol; sx <= endCol; sx++) {
          const existing = buf.getCell(sx, sy);
          buf.setCell(sx, sy, existing?.ch ?? " ", {
            fg: this.theme.selectionFg,
            bg: this.theme.selectionBg,
            bold: true,
          });
        }
      }
    }

    // Optional overlay / drawer rendering inside body
    if (this.drawer) {
      this.renderDrawer(buf, headerRows, bodyHeight, width);
    } else if (this.globalSearchOpen) {
      const sourceCount = this.availableSessions.filter((s) => Boolean(s.filePath)).length;
      this.lastGlobalSearchBox = renderGlobalSearchOverlay(
        buf,
        headerRows,
        bodyHeight,
        width,
        this.theme,
        this.glyphs,
        {
          query: this.globalSearchQuery,
          hits: this.globalSearchHits,
          selected: this.globalSearchSelected,
          sourceCount,
        },
      );
    } else if (this.auditOpen) {
      this.auditFiles = buildSessionAudit(session);
      this.lastAuditBox = renderAuditOverlay(
        buf,
        headerRows,
        bodyHeight,
        width,
        this.theme,
        this.glyphs,
        {
          files: this.auditFiles,
          selected: this.auditSelected,
          confirmRevertPath: this.auditConfirmPath,
          readOnly: this.readOnly,
        },
      );
    } else if (this.prefsOpen) {
      this.renderPreferences(buf, headerRows, bodyHeight, width);
    } else if (this.insightsOpen) {
      this.renderInsights(buf, headerRows, bodyHeight, width);
    } else if (this.journeyOpen) {
      this.renderJourney(buf, headerRows, bodyHeight, width);
    } else if (this.highlightsOpen) {
      this.renderHighlights(buf, headerRows, bodyHeight, width);
    } else if (this.picker) {
      this.renderPicker(buf, headerRows, bodyHeight, width);
    } else if (this.quickfixOpen) {
      this.renderQuickfix(buf, headerRows, bodyHeight, width);
    } else if (this.undoConfirm) {
      this.renderUndoConfirm(buf, headerRows, bodyHeight, width);
    } else if (this.helpOpen) {
      this.renderHelp(buf, headerRows, bodyHeight, width);
    } else if (this.marksOpen) {
      this.renderMarks(buf, headerRows, bodyHeight, width);
    }

    // Live slash-command OR @file autocomplete popup in INSERT mode
    if (
      this.mode === "INSERT" &&
      !this.drawer &&
      !this.picker &&
      !this.helpOpen &&
      !this.activeMenu
    ) {
      const slashMatches = filterSlashCommands(this.slashCatalog, this.inputBuffer);
      if (slashMatches.length > 0) {
        this.renderSlashMenu(buf, headerRows, bodyHeight, width, slashMatches);
      } else {
        const atToken = extractActiveAtToken(this.inputBuffer, this.inputCursor);
        if (atToken) {
          const fileMatches = filterWorkspaceFiles(this.workspaceFiles, atToken.query, 8);
          if (fileMatches.length > 0) {
            this.renderAtFileMenu(buf, headerRows, bodyHeight, width, fileMatches, atToken.query);
          }
        }
      }
    }

    // Active top-bar dropdown menu (rendered above body so it's always crisp)
    if (this.activeMenu) {
      this.renderActiveDropdown(buf, headerRows, bodyHeight, width);
    }

    // 3. Footer / status bar / prompt bar
    const sepY = height - footerRows;
    buf.writeText(
      0,
      sepY,
      `${this.glyphs.teeLeft}${this.glyphs.horiz.repeat(Math.max(0, width - 2))}${this.glyphs.teeRight}`,
      { fg: this.mode === "INSERT" ? this.theme.inputAccent : this.theme.border },
    );

    if (this.mode === "INSERT") {
      const promptStartY = sepY + 1;
      const pill = " INSERT ";
      const prefixX = 2 + pill.length + 1;
      const textX = prefixX + 2;
      const avail = promptAvailCols;

      const clamped = Math.max(0, Math.min(this.inputCursor, this.inputBuffer.length));
      const cursorPos = findCursorInWrappedPrompt(wrappedPrompt, clamped);
      const scrollStart = Math.max(
        0,
        Math.min(cursorPos.row - promptRows + 1, Math.max(0, wrappedPrompt.length - promptRows)),
      );

      for (let r = 0; r < promptRows; r++) {
        const rowY = promptStartY + r;
        buf.fillRow(rowY, " ", { bg: this.theme.inputBg });
        buf.setCell(0, rowY, this.glyphs.vert, { fg: this.theme.inputAccent, bold: true });
        buf.setCell(width - 1, rowY, this.glyphs.vert, { fg: this.theme.inputAccent, bold: true });

        if (r === 0) {
          buf.writeText(2, rowY, pill, { fg: this.theme.inputAccent, inverse: true, bold: true });
          buf.writeText(prefixX, rowY, "▸ ", {
            fg: this.theme.inputAccent,
            bg: this.theme.inputBg,
            bold: true,
          });
        } else if (r === promptRows - 1 && wrappedPrompt.length > promptRows) {
          const lineBadge = `L${cursorPos.row + 1}/${wrappedPrompt.length}`;
          buf.writeText(2, rowY, lineBadge.slice(0, pill.length), {
            fg: this.theme.muted,
            bg: this.theme.inputBg,
          });
        }

        if (this.inputBuffer.length === 0) {
          if (r === 0) {
            buf.writeText(
              textX,
              rowY,
              "█ Type a prompt, or / for commands  (Esc/Tab: browse · /q: quit)",
              { fg: this.theme.muted, bg: this.theme.inputBg },
              avail,
            );
          }
          continue;
        }

        const lineIdx = scrollStart + r;
        const line = wrappedPrompt[lineIdx];
        if (!line) continue;

        if (lineIdx === cursorPos.row) {
          const beforeText = line.text.slice(0, cursorPos.col);
          const cursorChar = cursorPos.col < line.text.length ? line.text[cursorPos.col]! : " ";
          const afterText =
            cursorPos.col < line.text.length ? line.text.slice(cursorPos.col + 1) : "";
          if (beforeText) {
            buf.writeText(
              textX,
              rowY,
              beforeText,
              { fg: this.theme.inputFg, bg: this.theme.inputBg, bold: true },
              avail,
            );
          }
          const cursorX = textX + beforeText.length;
          if (cursorX < width - 1) {
            buf.writeText(cursorX, rowY, cursorChar === " " ? "█" : cursorChar, {
              fg: cursorChar === " " ? this.theme.inputAccent : this.theme.inputBg,
              bg: cursorChar === " " ? this.theme.inputBg : this.theme.inputAccent,
              bold: true,
            });
          }
          if (afterText && cursorX + 1 < width - 1) {
            buf.writeText(
              cursorX + 1,
              rowY,
              afterText,
              { fg: this.theme.inputFg, bg: this.theme.inputBg, bold: true },
              width - 1 - (cursorX + 1),
            );
          }
        } else {
          buf.writeText(
            textX,
            rowY,
            line.text,
            { fg: this.theme.inputFg, bg: this.theme.inputBg, bold: true },
            avail,
          );
        }
      }
    } else if (showDockedPrompt) {
      const promptY = height - 2;
      buf.fillRow(promptY, " ", { bg: this.theme.statusBg });
      buf.setCell(0, promptY, this.glyphs.vert, { fg: this.theme.border });
      buf.writeText(2, promptY, " NORMAL ", {
        fg: this.theme.muted,
        bg: this.theme.badgeBg,
        bold: true,
      });
      const draftSingle = this.inputBuffer.replace(/\s+/g, " ").trim();
      const dockedText = draftSingle
        ? `▸ Draft: "${draftSingle.slice(0, Math.max(12, width - 42))}${draftSingle.length > Math.max(12, width - 42) ? "…" : ""}" (Tab/i to resume)`
        : "▸ Press Tab or i (or click here) to type a prompt (or / for commands)";
      buf.writeText(
        11,
        promptY,
        dockedText,
        { fg: draftSingle ? this.theme.inputAccent : this.theme.muted, bg: this.theme.statusBg },
        width - 13,
      );
      buf.setCell(width - 1, promptY, this.glyphs.vert, { fg: this.theme.border });
    }

    const statusY = height - 1;
    buf.fillRow(statusY, " ", { bg: this.theme.statusBg, fg: this.theme.statusFg });
    buf.setCell(0, statusY, this.glyphs.bottomLeft, { fg: this.theme.border });
    buf.setCell(width - 1, statusY, this.glyphs.bottomRight, { fg: this.theme.border });

    const leftStatus = this.buildLeftStatus(allVisibleTurns, focusedTarget);
    const rightStatus = this.buildRightStatus();
    buf.writeText(2, statusY, leftStatus, {
      fg: this.theme.statusFg,
      bg: this.theme.statusBg,
      bold: true,
    });
    if (width - 4 > leftStatus.length + rightStatus.length + 2) {
      buf.writeText(width - 2 - rightStatus.length, statusY, rightStatus, {
        fg: this.theme.muted,
        bg: this.theme.statusBg,
      });
    }

    this.lastRenderedBuf = buf;
    return buf;
  }

  private buildLeftStatus(turns: readonly ThreadTurn[], focused?: FocusTarget): string {
    if (this.mode === "COMMAND") return `:${this.commandBuffer}_`;
    if (this.mode === "SEARCH") return `${this.searchBackward ? "?" : "/"}${this.searchBuffer}_`;
    if (this.mode === "PIPE") return `| ${this.pipeBuffer}_`;
    if (this.statusToast) {
      const newHint = this.hasNewActivity ? " | ▼ new activity" : "";
      return `${this.mode} | ${this.statusToast}${newHint}`;
    }

    const session = this.getSession();
    const curTurn = focused ? focused.turnIndex + 1 : turns.length > 0 ? 1 : 0;
    const totalTok = session.totalUsage.inputTokens + session.totalUsage.outputTokens;
    const tokStr = totalTok > 0 ? ` | ${formatTokens(totalTok)} tok` : "";
    const costStr = session.totalCostUSD > 0 ? ` · $${session.totalCostUSD.toFixed(2)}` : "";
    const newHint = this.hasNewActivity ? " | ▼ new activity" : "";
    return `${this.mode} | Thread ${curTurn}/${turns.length}${tokStr}${costStr}${newHint}`;
  }

  private buildRightStatus(): string {
    if (this.mode === "INSERT") {
      return "[Tab] chat [Enter] send [Ctrl+V] paste [Ctrl+D] quit";
    }
    if (this.mode === "APPROVAL") return "[y] allow [a] session [n] deny [d] inspect";
    if (this.mode === "SEARCH") return "[Enter] find [Esc] cancel";
    if (this.readOnly) return "[↑↓] scroll [←→/Click] fold [Ctrl+F] search [q] quit";
    return "[↑↓] scroll [←→/Click] fold [Tab] prompt [Alt+Q] quit";
  }

  private getNormalizedSelection(sel: {
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  }): { r1: number; c1: number; r2: number; c2: number } {
    if (sel.startY < sel.endY || (sel.startY === sel.endY && sel.startX <= sel.endX)) {
      return { r1: sel.startY, c1: sel.startX, r2: sel.endY, c2: sel.endX };
    }
    return { r1: sel.endY, c1: sel.endX, r2: sel.startY, c2: sel.startX };
  }

  private extractSelectedText(sel: {
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  }): string {
    const buf = this.lastRenderedBuf;
    if (!buf) return "";
    const { r1, c1, r2, c2 } = this.getNormalizedSelection(sel);
    const minY = this.lastBodyRange.startY;
    const maxY = this.lastBodyRange.startY + this.lastBodyRange.bodyH - 1;
    const lines: string[] = [];
    for (let sy = Math.max(minY, r1); sy <= Math.min(maxY, r2); sy++) {
      const startCol = Math.max(1, sy === r1 ? c1 : 1);
      const endCol = Math.min(buf.width - 2, sy === r2 ? c2 : buf.width - 2);
      let line = "";
      for (let sx = startCol; sx <= endCol; sx++) {
        line += buf.getCell(sx, sy)?.ch ?? " ";
      }
      lines.push(line.replace(/\s+$/, ""));
    }
    return lines.join("\n").trim();
  }

  private renderTopMenuBar(buf: ScreenBuffer, width: number): void {
    const y = 1;
    buf.fillRow(y, " ", { bg: this.theme.menuBg });
    buf.setCell(0, y, this.glyphs.vert, { fg: this.theme.border, bg: this.theme.menuBg });
    buf.setCell(width - 1, y, this.glyphs.vert, { fg: this.theme.border, bg: this.theme.menuBg });

    const downCaret = this.glyphs.vert === "|" ? "v" : "▾";
    const activeBackend = this.getSession().backend;
    const backendSessCount = this.availableSessions.filter(
      (s) => s.backend === activeBackend,
    ).length;
    const sessCount = backendSessCount > 0 ? backendSessCount : this.availableSessions.length;
    const entries: Array<{ id: TopMenuId; label: string }> = [
      { id: "sessions", label: sessCount > 0 ? `Sessions (${sessCount})` : "Sessions" },
      { id: "journey", label: "Journey" },
      { id: "insights", label: "Insights" },
      { id: "search", label: "Search" },
      { id: "highlights", label: `${this.glyphs.star} Highlights` },
      { id: "commands", label: `Commands${downCaret}` },
      ...(!this.readOnly ? [{ id: "mode" as const, label: `Mode${downCaret}` }] : []),
      { id: "tools", label: `Tools${downCaret}` },
      { id: "view", label: `View${downCaret}` },
      { id: "help", label: "Help" },
      { id: "quit", label: "Quit" },
    ];

    this.menuBarHitboxes = [];
    let cx = 1;
    for (let i = 0; i < entries.length; i++) {
      const item = entries[i]!;
      const padded = ` ${item.label} `;
      if (cx + padded.length > width - 1) break;
      const isActive =
        (this.activeMenu && this.activeMenu.id === item.id) ||
        (item.id === "sessions" && this.picker?.kind === "sessions") ||
        (item.id === "journey" && this.journeyOpen) ||
        (item.id === "insights" && this.insightsOpen) ||
        (item.id === "search" && this.mode === "SEARCH") ||
        (item.id === "highlights" && this.highlightsOpen) ||
        (item.id === "help" && this.helpOpen);

      const colorMap: Record<TopMenuId, string> = {
        sessions: this.theme.accent,
        journey: this.theme.menuCommands,
        insights: this.theme.success,
        search: this.theme.menuSearch,
        highlights: this.theme.warning,
        commands: this.theme.menuCommands,
        mode: this.permissionMode === "plan" ? this.theme.menuView : this.theme.success,
        tools: this.theme.menuTools,
        view: this.theme.menuView,
        help: this.theme.fg,
        quit: this.theme.error,
      };
      const fg = isActive ? this.theme.selectionFg : colorMap[item.id];
      const bg = isActive
        ? this.theme.menuActiveBg
        : item.id === "sessions"
          ? this.theme.menuSessionsBg
          : this.theme.menuBg;

      buf.writeText(cx, y, padded, { fg, bg, bold: isActive || item.id !== "help" });
      this.menuBarHitboxes.push({ id: item.id, x0: cx, x1: cx + padded.length - 1 });
      cx += padded.length;
      const nextEntry = entries[i + 1];
      if (nextEntry && cx + 1 + nextEntry.label.length + 2 <= width - 1) {
        buf.writeText(cx, y, this.glyphs.vert, { fg: this.theme.border, bg: this.theme.menuBg });
        cx += 1;
      }
    }
  }

  private buildDropdownItems(id: DropdownMenuId): MenuActionItem[] {
    if (id === "commands") {
      const backend = this.getSession().backend;
      const items = this.slashCatalog
        .filter((c) => !c.thrydCommand)
        .slice(0, 12)
        .map((c) => ({
          label: `${c.name.padEnd(14)} ${c.description}`,
          hint: `[${c.source}]`,
          run: () => {
            if (c.hostInteractiveOnly) {
              if (!this.openNativeCli(c.name)) {
                this.statusToast = `Run '${backend}' directly once for ${c.name} — thryd never handles auth/host setup`;
              }
              return;
            }
            if (this.backend) {
              this.followMode = true;
              this.backend.sendPrompt(c.name);
            } else {
              this.statusToast = `Read-only preview (--view): ${c.name} requires a live ${backend} session`;
            }
          },
        }));
      return items.length > 0
        ? items
        : [{ label: "(no commands available)", run: () => undefined }];
    }

    if (id === "mode") {
      const applyMode = (mode: string, label: string) => {
        this.permissionMode = mode;
        if (this.backend?.setPermissionMode) {
          this.backend.setPermissionMode(mode);
          this.statusToast = `Permission mode -> ${label} (${mode})`;
        } else {
          this.statusToast = `Restart with: thryd --backend ${this.getSession().backend} --permission-mode ${mode}`;
        }
      };
      const mark = (m: string) => (this.permissionMode === m ? "● " : "  ");
      return [
        {
          label: `${mark("default")}Ask before edits & bash (inline card)`,
          hint: "default",
          run: () => applyMode("default", "Ask"),
        },
        {
          label: `${mark("acceptEdits")}Auto-accept file writes & edits`,
          hint: "acceptEdits",
          run: () => applyMode("acceptEdits", "Auto-Edit"),
        },
        {
          label: `${mark("plan")}Plan mode (read-only analysis)`,
          hint: "plan",
          run: () => applyMode("plan", "Plan"),
        },
        {
          label: `${mark("auto")}Autonomous mode`,
          hint: "auto",
          run: () => applyMode("auto", "Auto"),
        },
        {
          label: "  Preferences (human-friendly categories)",
          hint: "Alt+P",
          run: () => this.openPreferences(),
        },
      ];
    }

    if (id === "tools") {
      return [
        {
          label: "Copy focused reply / output",
          hint: "y / R-click",
          run: () => this.yankFocused(false),
        },
        {
          label: "Copy full turn as Markdown",
          hint: "Y",
          run: () => this.yankFocused(true),
        },
        {
          label: "Search conversation",
          hint: "Ctrl+F",
          run: () => {
            this.mode = "SEARCH";
            this.searchBackward = false;
            this.searchBuffer = "";
          },
        },
        {
          label: "Global search (all local sessions)",
          hint: "Alt+G",
          run: () => this.openGlobalSearch(),
        },
        {
          label: "Manage custom ★ highlights",
          hint: "Alt+L",
          run: () => {
            this.highlightsOpen = true;
            this.highlightForm = null;
          },
        },
        {
          label: "Jump to next ★ highlight",
          hint: "]h",
          run: () => this.jumpHighlight(1),
        },
        {
          label: "Design Journey (PR decision timeline)",
          hint: "Alt+J",
          run: () => this.openJourney(),
        },
        {
          label: "Quickfix: files & errors",
          hint: "Ctrl+G",
          run: () => this.openQuickfix(),
        },
        {
          label: "Peek modified file (read-only)",
          hint: "p",
          run: () => this.openFilePeek(),
        },
        {
          label: "Session Insights & tips",
          hint: "Alt+I",
          run: () => this.openInsights(),
        },
        {
          label: "Preferences (permission categories)",
          hint: "Alt+P",
          run: () => this.openPreferences(),
        },
        {
          label: "Copy PR description (Journey)",
          hint: ":pr",
          run: () => this.copyPrDescription(),
        },
        {
          label: "Session Net Audit (files & per-file undo)",
          hint: "r",
          run: () => this.openAudit(),
        },
        {
          label: "Turn net Git diff",
          hint: "d",
          run: () => this.openTurnDiffDrawer(),
        },
        {
          label: "Safe undo turn changes",
          hint: "u",
          run: () => this.promptUndoTurn(),
        },
        {
          label: "Export Markdown (.md)",
          hint: ":w",
          run: () => this.executeCommand(`w thryd-${this.getSession().sessionID}.md`),
        },
        {
          label: "Export HTML (.html)",
          hint: ":w",
          run: () => this.executeCommand(`w thryd-${this.getSession().sessionID}.html`),
        },
        {
          label: "Bookmarks / Marks",
          hint: ":marks",
          run: () => {
            this.marksOpen = true;
          },
        },
        {
          label: "Check for updates (npm)",
          hint: ":update",
          run: () => this.checkUpdatesNow(),
        },
        ...(!this.readOnly
          ? [
              {
                label: `Open native ${this.getSession().backend} (/plugin, /mcp, /login)`,
                hint: "TTY",
                run: () => {
                  if (!this.openNativeCli()) {
                    this.statusToast = `Run '${this.getSession().backend}' directly in your terminal for interactive setup`;
                  }
                },
              },
            ]
          : []),
      ];
    }

    const activeBackend = this.getSession().backend;
    const otherBackends = !this.readOnly
      ? this.availableBackends.filter((b) => b !== activeBackend)
      : [];

    return [
      ...otherBackends.map((b) => ({
        label: `Switch CLI -> ${b}`,
        hint: "backend",
        run: () => {
          if (!this.onSwitchBackend) {
            this.statusToast = `Run: thryd --backend ${b}`;
            return;
          }
          void this.onSwitchBackend(b).then((res) => {
            if (res) {
              this.backend = res.backend;
              if (res.sessions) this.availableSessions = res.sessions;
              this.loadSession(res.session);
              this.mode = "INSERT";
              this.statusToast = `Switched CLI -> ${b}`;
              this.renderIfMounted();
            }
          });
        },
      })),
      {
        label: "Expand all stages & responses",
        hint: "zR",
        run: () => {
          this.collapsedTurns.clear();
          this.collapsedReplies.clear();
          this.manuallyCollapsedTurnIDs.clear();
          for (const t of this.getSession().turns) this.manuallyExpandedTurnIDs.add(t.id);
        },
      },
      {
        label: "Collapse all tool stages",
        hint: "zM",
        run: () => {
          for (const t of this.getSession().turns) {
            this.collapsedTurns.add(t.id);
            this.manuallyExpandedTurnIDs.delete(t.id);
            this.manuallyCollapsedTurnIDs.add(t.id);
          }
        },
      },
      {
        label: "Collapse all agent responses",
        run: () => {
          for (const t of this.getSession().turns) {
            if (t.reply) this.collapsedReplies.add(t.id);
          }
          this.statusToast = "Collapsed all agent responses (click or Enter to expand)";
        },
      },
      {
        label: "Expand all agent responses",
        run: () => {
          this.collapsedReplies.clear();
          this.statusToast = "Expanded all agent responses";
        },
      },
      {
        label: this.mouseCaptureEnabled
          ? "Mouse: Switch to Drag-Select Text"
          : "Mouse: Re-enable Clickable Menus",
        run: () => {
          this.mouseCaptureEnabled = !this.mouseCaptureEnabled;
          this.host?.setMouseCapture(this.mouseCaptureEnabled);
          this.statusToast = this.mouseCaptureEnabled
            ? "Mouse click menus enabled (hold Shift+drag to select text)"
            : "Terminal text select enabled — drag to select/copy (Alt+V to restore clicks)";
        },
      },
      {
        label: this.keepOpen ? "Enable auto-collapse on finish" : "Keep stages expanded (keepopen)",
        hint: ":set",
        run: () => {
          this.keepOpen = !this.keepOpen;
          this.statusToast = `keepopen = ${this.keepOpen}`;
        },
      },
      {
        label: "Theme: Catppuccin Mocha",
        run: () => this.executeCommand("theme catppuccin-mocha"),
      },
      {
        label: "Theme: VS Code Dark+",
        run: () => this.executeCommand("theme vscode-dark"),
      },
      {
        label: "Theme: Tokyo Night",
        run: () => this.executeCommand("theme tokyo-night"),
      },
      {
        label: "Theme: Dracula",
        run: () => this.executeCommand("theme dracula"),
      },
      {
        label: "Theme: Nord",
        run: () => this.executeCommand("theme nord"),
      },
      {
        label: "Theme: High Contrast",
        run: () => this.executeCommand("theme high-contrast"),
      },
      {
        label: "Theme: ANSI-16",
        run: () => this.executeCommand("theme ansi-16"),
      },
    ];
  }

  private openTopMenu(id: TopMenuId): void {
    this.drawer = null;
    this.quickfixOpen = false;
    this.marksOpen = false;
    this.undoConfirm = null;
    this.globalSearchOpen = false;
    this.auditOpen = false;
    this.auditConfirmPath = undefined;
    if (id === "sessions") {
      this.activeMenu = null;
      this.journeyOpen = false;
      this.insightsOpen = false;
      this.prefsOpen = false;
      this.highlightsOpen = false;
      this.picker = { kind: "sessions", query: "", selected: 0 };
      return;
    }
    if (id === "journey") {
      if (this.journeyOpen) {
        this.journeyOpen = false;
        this.journeyNoteInput = null;
      } else {
        this.openJourney();
      }
      return;
    }
    if (id === "insights") {
      if (this.insightsOpen) {
        this.insightsOpen = false;
      } else {
        this.openInsights();
      }
      return;
    }
    if (id === "search") {
      this.activeMenu = null;
      this.journeyOpen = false;
      this.insightsOpen = false;
      this.prefsOpen = false;
      this.highlightsOpen = false;
      this.mode = "SEARCH";
      this.searchBackward = false;
      this.searchBuffer = "";
      return;
    }
    if (id === "highlights") {
      this.activeMenu = null;
      this.journeyOpen = false;
      this.insightsOpen = false;
      this.prefsOpen = false;
      this.highlightsOpen = !this.highlightsOpen;
      this.highlightForm = null;
      return;
    }
    if (id === "help") {
      this.activeMenu = null;
      this.journeyOpen = false;
      this.insightsOpen = false;
      this.prefsOpen = false;
      this.highlightsOpen = false;
      this.helpOpen = !this.helpOpen;
      return;
    }
    if (id === "quit") {
      this.activeMenu = null;
      this.stop();
      return;
    }
    if (this.activeMenu?.id === id) {
      this.activeMenu = null;
      return;
    }
    this.highlightsOpen = false;
    this.insightsOpen = false;
    this.prefsOpen = false;
    this.journeyOpen = false;
    const hit = this.menuBarHitboxes.find((h) => h.id === id);
    const items = this.buildDropdownItems(id);
    const boxW = Math.min(this.width - 4, id === "commands" ? 64 : 50);
    const x0 = Math.max(2, Math.min(hit?.x0 ?? 2, this.width - boxW - 2));
    this.activeMenu = { id, selected: 0, x0, y0: 2, boxW, items };
  }

  private renderActiveDropdown(
    buf: ScreenBuffer,
    startY: number,
    bodyH: number,
    width: number,
  ): void {
    const menu = this.activeMenu;
    if (!menu) return;
    const maxItems = Math.min(menu.items.length, Math.max(2, bodyH - 2), 10);
    const boxW = Math.min(menu.boxW, width - 4);
    const x0 = Math.max(2, Math.min(menu.x0, width - boxW - 2));
    const y0 = startY;
    menu.x0 = x0;
    menu.y0 = y0;
    menu.boxW = boxW;
    menu.selected = Math.max(0, Math.min(menu.selected, menu.items.length - 1));

    const titleMap: Record<DropdownMenuId, string> = {
      commands: `${this.getSession().backend} Commands (Enter: run · Esc: close)`,
      mode: `Permission Mode [${this.permissionMode}] (Enter: switch)`,
      tools: "Tools (Enter: run · Esc: close)",
      view: "View & Themes (Enter: apply · Esc: close)",
    };

    const titleColorMap: Record<DropdownMenuId, string> = {
      commands: this.theme.menuCommands,
      mode: this.theme.success,
      tools: this.theme.menuTools,
      view: this.theme.menuView,
    };

    const boxH = maxItems + 2;
    for (let i = 0; i < boxH && y0 + i < startY + bodyH; i++) {
      buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.menuBg });
    }
    buf.writeText(
      x0 + 2,
      y0,
      titleMap[menu.id],
      { fg: titleColorMap[menu.id], bg: this.theme.menuBg, bold: true },
      boxW - 4,
    );

    const scrollStart = Math.max(0, menu.selected - maxItems + 1);
    for (let i = 0; i < maxItems; i++) {
      const idx = scrollStart + i;
      const item = menu.items[idx];
      if (!item) break;
      const isSel = idx === menu.selected;
      const rowBg = isSel ? this.theme.menuActiveBg : this.theme.menuBg;
      const rowY = y0 + 1 + i;
      if (isSel) {
        buf.writeText(x0, rowY, " ".repeat(boxW), { bg: rowBg });
      }
      const hint = item.hint ?? "";
      const labelMax = Math.max(10, boxW - 4 - (hint ? hint.length + 2 : 0));
      buf.writeText(
        x0 + 2,
        rowY,
        item.label,
        { fg: isSel ? this.theme.selectionFg : this.theme.fg, bg: rowBg, bold: isSel },
        labelMax,
      );
      if (hint) {
        buf.writeText(x0 + boxW - 2 - hint.length, rowY, hint, {
          fg: isSel ? this.theme.warning : this.theme.muted,
          bg: rowBg,
        });
      }
    }
  }

  private renderSlashMenu(
    buf: ScreenBuffer,
    startY: number,
    bodyH: number,
    width: number,
    matches: readonly SlashCommandItem[],
  ): void {
    const maxVisible = Math.min(8, Math.max(2, bodyH - 3), matches.length);
    const boxH = maxVisible + 2;
    const boxW = Math.min(width - 4, 82);
    const x0 = 2;
    const y0 = Math.max(startY, startY + bodyH - boxH);

    this.slashMenuSelected = Math.max(0, Math.min(this.slashMenuSelected, matches.length - 1));
    const scrollStart = Math.max(0, this.slashMenuSelected - maxVisible + 1);

    for (let i = 0; i < boxH; i++) {
      buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.statusBg });
    }
    buf.writeText(
      x0 + 2,
      y0,
      `Slash commands (${matches.length}) — [↑/↓] pick · [Tab] fill · [Enter] run`,
      { fg: this.theme.inputAccent, bg: this.theme.statusBg, bold: true },
      boxW - 4,
    );

    for (let i = 0; i < maxVisible; i++) {
      const idx = scrollStart + i;
      const item = matches[idx];
      if (!item) break;
      const isSel = idx === this.slashMenuSelected;
      const rowBg = isSel ? this.theme.selectedBg : this.theme.statusBg;
      if (isSel) {
        buf.writeText(x0, y0 + 1 + i, " ".repeat(boxW), { bg: rowBg });
      }
      const nameStr = item.name.padEnd(18);
      const tagStr = `[${item.source}]`.padEnd(10);
      const descAvail = Math.max(8, boxW - 4 - nameStr.length - tagStr.length - 2);
      buf.writeText(x0 + 2, y0 + 1 + i, nameStr, {
        fg: item.thrydCommand ? this.theme.accent : this.theme.inputAccent,
        bg: rowBg,
        bold: isSel,
      });
      buf.writeText(x0 + 2 + nameStr.length, y0 + 1 + i, tagStr, {
        fg: item.hostInteractiveOnly ? this.theme.warning : this.theme.muted,
        bg: rowBg,
      });
      buf.writeText(
        x0 + 2 + nameStr.length + tagStr.length,
        y0 + 1 + i,
        item.description,
        { fg: isSel ? this.theme.fg : this.theme.muted, bg: rowBg },
        descAvail,
      );
    }
  }

  private renderEmptyWelcome(
    buf: ScreenBuffer,
    startY: number,
    bodyH: number,
    width: number,
  ): void {
    const session = this.getSession();
    const lines: Array<{ text: string; fg: string; bold?: boolean }> = this.filterQuery
      ? [
          {
            text: `No turns match filter "${this.filterQuery}".`,
            fg: this.theme.warning,
            bold: true,
          },
          { text: "Run :filter (with no argument) to clear the filter.", fg: this.theme.muted },
        ]
      : [
          {
            text: `thryd — driving ${session.backend} CLI underneath${session.cwd ? ` · ${session.cwd}` : ""}`,
            fg: this.theme.accent,
            bold: true,
          },
          { text: "", fg: this.theme.fg },
          {
            text: this.readOnly
              ? "Transcript has no turns yet."
              : this.mode === "INSERT"
                ? "Type your prompt in the highlighted INSERT bar below and press Enter. (Esc: NORMAL)"
                : "Press i to type your first prompt, or Ctrl+P then Tab to open a past session.",
            fg: this.theme.fg,
          },
          { text: "", fg: this.theme.fg },
          {
            text: "Controls:  j/k move · →/← or Enter expand/collapse · ]h/[h highlights · / search · F1 help · :q quit",
            fg: this.theme.muted,
          },
          {
            text: "Switch CLI anytime:  thryd --backend claude | pi | opencode | agy",
            fg: this.theme.muted,
          },
        ];

    const topY = startY + Math.max(1, Math.floor((bodyH - lines.length) / 3));
    for (let i = 0; i < lines.length && topY + i < startY + bodyH; i++) {
      const item = lines[i]!;
      buf.writeText(4, topY + i, item.text, { fg: item.fg, bold: item.bold }, width - 8);
    }
  }

  private renderDrawer(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const drawer = this.drawer!;
    const drawerH = Math.max(6, Math.floor(bodyH * 0.6));
    const topY = startY + bodyH - drawerH;

    buf.fillRow(topY, this.glyphs.horiz, { fg: this.theme.accent });
    buf.writeText(2, topY, ` ${drawer.title} [Esc: close · j/k: scroll] `, {
      fg: this.theme.accent,
      bold: true,
    });

    const contentH = drawerH - 1;
    for (let i = 0; i < contentH; i++) {
      const y = topY + 1 + i;
      buf.fillRow(y, " ", { bg: this.theme.statusBg });
      buf.setCell(0, y, this.glyphs.vert, { fg: this.theme.border });
      buf.setCell(width - 1, y, this.glyphs.vert, { fg: this.theme.border });
      const line = drawer.lines[drawer.scroll + i];
      if (line) {
        buf.writeText(
          2,
          y,
          line.text,
          { fg: line.fg ?? this.theme.fg, bg: this.theme.statusBg },
          width - 4,
        );
      }
    }
  }

  private renderPicker(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const picker = this.picker!;
    const boxW = Math.min(width - 4, 84);
    const boxH = Math.min(bodyH - 2, 16);
    const x0 = Math.max(2, Math.floor((width - boxW) / 2));
    const y0 = startY + 1;

    const activeBackend = this.getSession().backend;
    const backendCount = this.availableSessions.filter((s) => s.backend === activeBackend).length;
    const title =
      picker.kind === "turns"
        ? " Fuzzy Turn Picker (Tab: sessions · Esc: close) "
        : ` ${activeBackend} Sessions (${backendCount})  [Enter/Click: resume · Esc: close] `;

    for (let dy = 0; dy < boxH; dy++) {
      const y = y0 + dy;
      buf.writeText(x0, y, " ".repeat(boxW), { bg: this.theme.statusBg });
      buf.setCell(x0, y, this.glyphs.vert, { fg: this.theme.accent, bg: this.theme.statusBg });
      buf.setCell(x0 + boxW - 1, y, this.glyphs.vert, {
        fg: this.theme.accent,
        bg: this.theme.statusBg,
      });
    }
    buf.writeText(
      x0,
      y0,
      `${this.glyphs.topLeft}${title}`,
      { fg: this.theme.accent, bg: this.theme.statusBg, bold: true },
      boxW,
    );
    buf.writeText(
      x0 + 2,
      y0 + 1,
      `> ${picker.query}_`,
      { fg: this.theme.fg, bg: this.theme.statusBg },
      boxW - 4,
    );

    const items = this.getPickerItems();
    const maxItems = Math.max(1, boxH - 3);
    const scrollStart = Math.max(0, picker.selected - maxItems + 1);
    this.lastPickerBox = { x0, y0, boxW, boxH, scrollStart };
    if (items.length === 0) {
      const emptyMsg =
        picker.kind === "sessions"
          ? `No saved ${activeBackend} sessions yet`
          : "(no matching items)";
      buf.writeText(
        x0 + 2,
        y0 + 2,
        emptyMsg,
        { fg: this.theme.muted, bg: this.theme.statusBg },
        boxW - 4,
      );
    }
    for (let i = 0; i < maxItems && scrollStart + i < items.length; i++) {
      const idx = scrollStart + i;
      const item = items[idx]!;
      const selected = idx === picker.selected;
      buf.writeText(
        x0 + 2,
        y0 + 2 + i,
        `${selected ? ">" : " "} ${item.label}`,
        {
          fg: selected ? this.theme.selectionFg : this.theme.fg,
          bg: selected ? this.theme.menuActiveBg : this.theme.menuBg,
          bold: selected,
        },
        boxW - 4,
      );
    }
    buf.writeText(
      x0,
      y0 + boxH - 1,
      `${this.glyphs.bottomLeft}${this.glyphs.horiz.repeat(boxW - 2)}${this.glyphs.bottomRight}`,
      { fg: this.theme.accent, bg: this.theme.statusBg },
    );
  }

  private getPickerItems(): Array<{
    label: string;
    turnIndex?: number;
    session?: SessionSummaryItem;
    isNewSession?: boolean;
  }> {
    if (!this.picker) return [];
    if (this.picker.kind === "turns") {
      return fuzzyMatchTurns(this.getSession().turns, this.picker.query).map((c) => ({
        label: `[${c.turn.index + 1}] ${c.turn.prompt.replace(/\r?\n/g, " ")}`,
        turnIndex: c.turn.index,
      }));
    }
    const q = this.picker.query.toLowerCase();
    const activeBackend = this.getSession().backend;
    const result: Array<{
      label: string;
      turnIndex?: number;
      session?: SessionSummaryItem;
      isNewSession?: boolean;
    }> = [];
    if (!this.readOnly && this.onNewSession && (!q || "new session".includes(q))) {
      result.push({
        label: `+ New ${activeBackend} session`,
        isNewSession: true,
      });
    }
    for (const s of this.availableSessions) {
      if (s.backend !== activeBackend) continue;
      if (q && !s.title.toLowerCase().includes(q) && !s.sessionID.toLowerCase().includes(q)) {
        continue;
      }
      result.push({
        label: `${s.title} (${s.sessionID.slice(0, 8)})`,
        session: s,
      });
    }
    return result;
  }

  private renderAtFileMenu(
    buf: ScreenBuffer,
    startY: number,
    bodyH: number,
    width: number,
    matches: readonly string[],
    query: string,
  ): void {
    const visibleCount = Math.min(matches.length, Math.max(2, bodyH - 3), 8);
    if (visibleCount <= 0) return;
    const boxW = Math.min(width - 4, 68);
    const boxH = visibleCount + 2;
    const x0 = 2;
    const y0 = Math.max(startY, startY + bodyH - boxH);
    this.fileMenuSelected = Math.max(0, Math.min(this.fileMenuSelected, matches.length - 1));
    const scrollStart = Math.max(0, this.fileMenuSelected - visibleCount + 1);

    for (let i = 0; i < boxH; i++) {
      buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.menuBg });
    }
    buf.writeText(
      x0 + 2,
      y0,
      `@ Files${query ? ` matching "${query}"` : ""}  (↑/↓ · Tab/Enter: insert)`,
      { fg: this.theme.menuSearch, bg: this.theme.menuBg, bold: true },
      boxW - 4,
    );
    for (let i = 0; i < visibleCount; i++) {
      const idx = scrollStart + i;
      const path = matches[idx];
      if (!path) break;
      const isSel = idx === this.fileMenuSelected;
      const rowBg = isSel ? this.theme.menuActiveBg : this.theme.menuBg;
      if (isSel) {
        buf.writeText(x0, y0 + 1 + i, " ".repeat(boxW), { bg: rowBg });
      }
      buf.writeText(
        x0 + 2,
        y0 + 1 + i,
        `@${path}`,
        { fg: isSel ? this.theme.selectionFg : this.theme.fg, bg: rowBg, bold: isSel },
        boxW - 4,
      );
    }
  }

  private renderQuickfix(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const qfH = Math.max(6, Math.floor(bodyH * 0.45));
    const topY = startY + bodyH - qfH;
    buf.fillRow(topY, this.glyphs.horiz, { fg: this.theme.warning });
    buf.writeText(2, topY, " Quickfix (Files & Errors) [Enter: jump · o: $EDITOR · Esc: close] ", {
      fg: this.theme.warning,
      bold: true,
    });
    for (let i = 0; i < qfH - 1; i++) {
      const y = topY + 1 + i;
      buf.fillRow(y, " ", { bg: this.theme.statusBg });
      const entry = this.quickfixEntries[i];
      if (entry) {
        const selected = i === this.quickfixSelected;
        buf.writeText(
          2,
          y,
          `${selected ? ">" : " "} ${entry.label}`,
          {
            fg: entry.kind === "error" ? this.theme.error : this.theme.fg,
            bg: selected ? this.theme.selectedBg : this.theme.statusBg,
            bold: selected,
          },
          width - 4,
        );
      }
    }
  }

  private renderUndoConfirm(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const u = this.undoConfirm!;
    const boxW = Math.min(width - 6, 72);
    const y0 = startY + Math.max(1, Math.floor(bodyH / 2) - 4);
    const x0 = Math.max(2, Math.floor((width - boxW) / 2));
    const lines = [
      `Revert Turn ${u.turnIndex + 1}? Affected files:`,
      ...u.files.slice(0, 5).map((f) => `  - ${f}`),
      ...(u.files.length > 5 ? [`  ... +${u.files.length - 5} more`] : []),
      "[y] confirm revert    [n / Esc] cancel",
    ];
    for (let i = 0; i < lines.length + 2; i++) {
      buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.statusBg });
    }
    buf.writeText(
      x0 + 2,
      y0 + 1,
      lines[0]!,
      { fg: this.theme.warning, bg: this.theme.statusBg, bold: true },
      boxW - 4,
    );
    for (let i = 1; i < lines.length; i++) {
      buf.writeText(
        x0 + 2,
        y0 + 1 + i,
        lines[i]!,
        { fg: this.theme.fg, bg: this.theme.statusBg },
        boxW - 4,
      );
    }
  }

  private reapplyHighlights(): void {
    this.highlightedTurns.clear();
    const session = this.getSession();
    for (const turn of session.turns) {
      applyHighlightsToTurn(turn, this.config.highlights);
      this.highlightedTurns.add(turn.id);
    }
  }

  private openConfigInEditor(): void {
    const target = saveConfig(this.config, this.configPath);
    this.openInEditor(target);
    this.config = loadConfig(target);
    this.reapplyHighlights();
    this.statusToast = `Reloaded highlights from ${target}`;
  }

  private getNavigableTopMenus(): TopMenuId[] {
    return this.readOnly
      ? [
          "sessions",
          "journey",
          "insights",
          "search",
          "highlights",
          "commands",
          "tools",
          "view",
          "help",
        ]
      : [
          "sessions",
          "journey",
          "insights",
          "search",
          "highlights",
          "commands",
          "mode",
          "tools",
          "view",
          "help",
        ];
  }

  private cycleTopMenu(current: TopMenuId, dir: 1 | -1): void {
    const order = this.getNavigableTopMenus();
    const idx = order.indexOf(current);
    const nextId = order[(idx + dir + order.length) % order.length]!;
    this.activeMenu = null;
    this.picker = null;
    this.journeyOpen = false;
    this.journeyNoteInput = null;
    this.insightsOpen = false;
    this.prefsOpen = false;
    this.highlightsOpen = false;
    this.highlightForm = null;
    this.helpOpen = false;
    if (this.mode === "SEARCH") {
      this.mode = "NORMAL";
      this.searchBuffer = "";
    }
    this.openTopMenu(nextId);
  }

  private jumpFromJourney(turnIndex: number): void {
    const turn = this.getSession().turns[turnIndex];
    this.journeyOpen = false;
    this.journeyNoteInput = null;
    if (turn) {
      this.collapsedTurns.delete(turn.id);
      this.collapsedReplies.delete(turn.id);
      this.manuallyExpandedTurnIDs.add(turn.id);
      this.manuallyCollapsedTurnIDs.delete(turn.id);
    }
    this.jumpToTurn(turnIndex);
    this.statusToast = `From Journey -> Turn #${turnIndex + 1} (click Journey or Alt+J to return)`;
  }

  private openJourney(): void {
    this.activeMenu = null;
    this.insightsOpen = false;
    this.prefsOpen = false;
    this.globalSearchOpen = false;
    this.auditOpen = false;
    this.auditConfirmPath = undefined;
    this.drawer = null;
    this.quickfixOpen = false;
    this.marksOpen = false;
    this.highlightsOpen = false;
    this.picker = null;
    this.helpOpen = false;
    const session = this.getSession();
    const annotations = this.state.annotationsBySession[session.sessionID] ?? {};
    const journey = buildDesignJourney(session, annotations, this.config.journey.pivot_keywords);
    this.lastJourney = journey;
    // Context-aware 2-way sync: highlight the milestone matching or closest to the currently focused turn!
    const focusedTurnIdx = this.cachedLayout.focusTargets[this.focusedIdx]?.turnIndex;
    if (focusedTurnIdx !== undefined && journey.milestones.length > 0) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < journey.milestones.length; i++) {
        const dist = Math.abs(journey.milestones[i]!.turnIndex - focusedTurnIdx);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      this.journeySelected = bestIdx;
    } else {
      this.journeySelected = Math.max(
        0,
        Math.min(this.journeySelected, Math.max(0, journey.milestones.length - 1)),
      );
    }
    this.journeyNoteInput = null;
    this.journeyOpen = true;
  }

  private renderJourney(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const session = this.getSession();
    const annotations = this.state.annotationsBySession[session.sessionID] ?? {};
    const journey = buildDesignJourney(session, annotations, this.config.journey.pivot_keywords);
    this.lastJourney = journey;

    const x0 = 1;
    const innerW = Math.max(20, width - 2);
    const y0 = startY;

    // Clear full dedicated view canvas cleanly
    for (let dy = 0; dy < bodyH; dy++) {
      const y = y0 + dy;
      buf.fillRow(y, " ", { fg: this.theme.fg });
      buf.setCell(0, y, this.glyphs.vert, { fg: this.theme.border });
      buf.setCell(width - 1, y, this.glyphs.vert, { fg: this.theme.border });
    }

    // 1. Dedicated View Header Banner
    buf.writeText(x0, y0, " ".repeat(innerW), { bg: this.theme.statusBg });
    const failTag =
      journey.testsFailed > 0 ? ` / ${this.glyphs.cross} ${journey.testsFailed} resolved` : "";
    const verifyTag =
      journey.testsPassed > 0 || journey.testsFailed > 0
        ? `  ·  ${this.glyphs.check} ${journey.testsPassed} passed${failTag}`
        : "";
    const banner = ` DESIGN JOURNEY  ·  ${journey.milestones.length} key moments from ${journey.totalTurns} turns  ·  ${journey.filesModified.length} file(s)${verifyTag}`;
    buf.writeText(
      x0 + 1,
      y0,
      banner,
      { fg: this.theme.menuCommands, bg: this.theme.statusBg, bold: true },
      innerW - 2,
    );

    // 2. Action bar / inline note input row
    const actionsY = y0 + 1;
    if (actionsY < y0 + bodyH) {
      const isEditing = Boolean(this.journeyNoteInput);
      buf.writeText(x0, actionsY, " ".repeat(innerW), {
        bg: isEditing ? this.theme.inputBg : this.theme.statusBg,
      });
      const actionsBar = this.journeyNoteInput
        ? ` Note for Turn #${(journey.milestones[this.journeySelected]?.turnIndex ?? 0) + 1}: ${this.journeyNoteInput.text}█  (Enter: save · Esc: cancel)`
        : this.readOnly
          ? " [Enter] Jump  [v] Peek file  [a] Note  [h] Handoff  [p] Copy PR  [i] Insights  [e] Export .md  [Esc] Back"
          : ` [Enter] Jump  [v] Peek  [a] Note  [h] Handoff  [p] PR  [i] Insights  [e] .md  [s] Polish w/ ${session.backend}  [Esc] Back`;
      buf.writeText(
        x0 + 1,
        actionsY,
        actionsBar,
        {
          fg: isEditing ? this.theme.inputAccent : this.theme.muted,
          bg: isEditing ? this.theme.inputBg : this.theme.statusBg,
          bold: isEditing,
        },
        innerW - 2,
      );
    }

    // Divider below view header
    const divY = y0 + 2;
    if (divY < y0 + bodyH) {
      buf.writeText(x0, divY, this.glyphs.horiz.repeat(innerW), { fg: this.theme.border });
    }

    const badgeColor: Record<JourneyKind, string> = {
      goal: this.theme.accent,
      decision: this.theme.menuCommands,
      blocker: this.theme.error,
      milestone: this.theme.warning,
      annotated: this.theme.menuSearch,
      outcome: this.theme.success,
    };

    const milestones = journey.milestones;
    const footerLines = journey.filesModified.length > 0 && bodyH >= 10 ? 2 : 0;
    const listTopY = y0 + 3;
    const listAreaH = Math.max(3, bodyH - 3 - footerLines);
    const cardHeight = 3;
    const maxVisible = Math.max(1, Math.floor(listAreaH / cardHeight));
    this.journeySelected = Math.max(0, Math.min(this.journeySelected, milestones.length - 1));
    const scrollStart = Math.max(0, this.journeySelected - maxVisible + 1);
    this.lastJourneyBox = { x0, y0: listTopY, boxW: innerW, boxH: listAreaH, scrollStart };

    if (milestones.length === 0) {
      buf.writeText(
        x0 + 3,
        listTopY + 1,
        "No turns recorded yet — once you chat with your coding CLI, Design Journey automatically maps the key goals, pivots, blockers, and outcomes here.",
        { fg: this.theme.muted },
        innerW - 6,
      );
      return;
    }

    const isAscii = this.glyphs.vert === "|";
    const nodeDot = isAscii ? "o" : "●";
    const nodeActive = isAscii ? "*" : "◆";
    const spineChar = this.glyphs.vert;

    for (let i = 0; i < maxVisible && scrollStart + i < milestones.length; i++) {
      const idx = scrollStart + i;
      const m = milestones[idx]!;
      const isLastOverall = idx === milestones.length - 1;
      const isSel = idx === this.journeySelected;
      const rowBg = isSel ? this.theme.selectedBg : undefined;
      const r1 = listTopY + i * cardHeight;
      const r2 = r1 + 1;
      const r3 = r1 + 2;
      if (r1 >= listTopY + listAreaH) break;

      if (isSel) {
        buf.writeText(x0, r1, " ".repeat(innerW), { bg: rowBg });
        if (r2 < listTopY + listAreaH) buf.writeText(x0, r2, " ".repeat(innerW), { bg: rowBg });
        if (r3 < listTopY + listAreaH) buf.writeText(x0, r3, " ".repeat(innerW), { bg: rowBg });
      }

      buf.writeText(x0 + 2, r1, isSel ? nodeActive : nodeDot, {
        fg: badgeColor[m.kind],
        bg: rowBg,
        bold: true,
      });
      const turnTag = ` Turn #${m.turnIndex + 1} `;
      buf.writeText(x0 + 3, r1, turnTag, {
        fg: isSel ? this.theme.selectedFg : this.theme.muted,
        bg: rowBg,
        bold: isSel,
      });
      const badgeStr = ` ${m.badge} `;
      const badgeX = x0 + 3 + turnTag.length;
      buf.writeText(badgeX, r1, badgeStr, {
        fg: badgeColor[m.kind],
        bg: this.theme.badgeBg,
        bold: true,
      });
      const titleX = badgeX + badgeStr.length + 1;
      buf.writeText(
        titleX,
        r1,
        m.title,
        { fg: isSel ? this.theme.selectedFg : this.theme.fg, bg: rowBg, bold: true },
        Math.max(8, x0 + innerW - 2 - titleX),
      );

      if (r2 < listTopY + listAreaH) {
        if (!isLastOverall) {
          buf.writeText(x0 + 2, r2, spineChar, { fg: this.theme.border, bg: rowBg });
        }
        const subText = m.annotation ? `${this.glyphs.star} Note: ${m.annotation}` : m.summary;
        buf.writeText(
          x0 + 5,
          r2,
          subText,
          {
            fg: m.annotation
              ? this.theme.menuSearch
              : isSel
                ? this.theme.selectedMutedFg
                : this.theme.muted,
            bg: rowBg,
          },
          innerW - 7,
        );
      }

      if (r3 < listTopY + listAreaH) {
        if (!isLastOverall) {
          buf.writeText(x0 + 2, r3, spineChar, { fg: this.theme.border, bg: rowBg });
        }
        const parts: string[] = [];
        if (m.filesTouched.length > 0) {
          parts.push(`Files: ${m.filesTouched.slice(0, 3).join(", ")}`);
        }
        if (m.reasons.length > 0) {
          parts.push(`Signals: ${m.reasons.join(" · ")}`);
        }
        if (parts.length > 0) {
          buf.writeText(
            x0 + 5,
            r3,
            parts.join("   │   "),
            { fg: isSel ? this.theme.selectedMutedFg : this.theme.border, bg: rowBg },
            innerW - 7,
          );
        }
      }
    }

    if (footerLines === 2) {
      const fDivY = y0 + bodyH - 2;
      const fTextY = y0 + bodyH - 1;
      buf.writeText(x0, fDivY, this.glyphs.horiz.repeat(innerW), { fg: this.theme.border });
      buf.writeText(x0, fTextY, " ".repeat(innerW), { bg: this.theme.statusBg });
      buf.writeText(
        x0 + 2,
        fTextY,
        `Net files modified (${journey.filesModified.length}): ${journey.filesModified.join(", ")}`,
        { fg: this.theme.accent, bg: this.theme.statusBg },
        innerW - 4,
      );
    }
  }

  private handleJourneyKey(ev: KeyEvent): void {
    const journey = this.lastJourney;
    const milestones = journey?.milestones ?? [];

    if (this.journeyNoteInput) {
      if (ev.key === "escape") {
        this.journeyNoteInput = null;
        return;
      }
      if (ev.key === "backspace") {
        this.journeyNoteInput.text = this.journeyNoteInput.text.slice(0, -1);
        return;
      }
      if (ev.key === "enter") {
        const sid = this.getSession().sessionID;
        this.state.annotationsBySession[sid] ??= {};
        const trimmed = this.journeyNoteInput.text.trim();
        if (trimmed) {
          this.state.annotationsBySession[sid]![this.journeyNoteInput.turnID] = trimmed;
          this.statusToast = `Saved Design Journey note: "${trimmed.slice(0, 40)}"`;
        } else {
          delete this.state.annotationsBySession[sid]![this.journeyNoteInput.turnID];
          this.statusToast = "Cleared Design Journey note";
        }
        saveState(this.state);
        this.journeyNoteInput = null;
        return;
      }
      if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
        this.journeyNoteInput.text += ev.key;
      }
      return;
    }

    if (ev.key === "escape" || ev.key === "q") {
      this.journeyOpen = false;
      return;
    }
    if (ev.key === "left") {
      this.cycleTopMenu("journey", -1);
      return;
    }
    if (ev.key === "right") {
      this.cycleTopMenu("journey", 1);
      return;
    }
    if (ev.key === "down" || ev.key === "j") {
      this.journeySelected = Math.min(Math.max(0, milestones.length - 1), this.journeySelected + 1);
      return;
    }
    if (ev.key === "up" || ev.key === "k") {
      this.journeySelected = Math.max(0, this.journeySelected - 1);
      return;
    }
    const sel = milestones[this.journeySelected];
    if (ev.key === "enter" && sel) {
      this.jumpFromJourney(sel.turnIndex);
      return;
    }
    if (ev.key === "a" && sel) {
      const sid = this.getSession().sessionID;
      const existing = this.state.annotationsBySession[sid]?.[sel.turnID] ?? "";
      this.journeyNoteInput = { turnID: sel.turnID, text: existing };
      return;
    }
    if (ev.key === "e" && journey) {
      const session = this.getSession();
      const outFile = `thryd-journey-${session.sessionID}.md`;
      const md = exportJourneyMarkdown(session, journey, {
        redact: true,
        projectRoot: session.cwd,
        redactPatterns: this.config.redact.patterns,
      });
      writeFileSync(outFile, md, "utf8");
      this.statusToast = `Exported Design Journey (${journey.milestones.length} moments) -> ${outFile}`;
      return;
    }
    if (ev.key === "h" && journey) {
      this.triggerContextHandoff(journey);
      return;
    }
    if (ev.key === "p" && journey) {
      this.copyPrDescription(journey);
      return;
    }
    if (ev.key === "v") {
      const peekTarget = sel?.filesTouched[0] ?? journey?.filesModified[0];
      if (peekTarget) {
        this.journeyOpen = false;
        this.openFilePeek(peekTarget);
      } else {
        this.statusToast = "No modified or read file found in this session";
      }
      return;
    }
    if (ev.key === "i") {
      this.journeyOpen = false;
      this.openInsights();
      return;
    }
    if (ev.key === "s" && journey && journey.milestones.length > 0) {
      if (this.readOnly || !this.backend) {
        this.statusToast = "Polish with LLM requires a live CLI session";
        return;
      }
      const prompt = buildJourneyLlmPrompt(this.getSession(), journey);
      this.journeyOpen = false;
      this.followMode = true;
      this.backend.sendPrompt(prompt);
      this.statusToast = `Sent distilled Design Journey to ${this.getSession().backend} for PR polish`;
    }
  }

  private openInsights(): void {
    this.activeMenu = null;
    this.journeyOpen = false;
    this.prefsOpen = false;
    this.globalSearchOpen = false;
    this.auditOpen = false;
    this.auditConfirmPath = undefined;
    this.highlightsOpen = false;
    this.helpOpen = false;
    this.marksOpen = false;
    this.picker = null;
    this.quickfixOpen = false;
    this.drawer = null;
    this.insightsOpen = true;
    this.insightsSelected = 0;
  }

  private openPreferences(): void {
    this.activeMenu = null;
    this.journeyOpen = false;
    this.insightsOpen = false;
    this.globalSearchOpen = false;
    this.auditOpen = false;
    this.auditConfirmPath = undefined;
    this.highlightsOpen = false;
    this.helpOpen = false;
    this.marksOpen = false;
    this.picker = null;
    this.quickfixOpen = false;
    this.drawer = null;
    this.prefsOpen = true;
    this.prefsSelected = 0;
  }

  private openGlobalSearch(initialQuery = ""): void {
    this.activeMenu = null;
    this.journeyOpen = false;
    this.insightsOpen = false;
    this.prefsOpen = false;
    this.auditOpen = false;
    this.auditConfirmPath = undefined;
    this.highlightsOpen = false;
    this.helpOpen = false;
    this.marksOpen = false;
    this.picker = null;
    this.quickfixOpen = false;
    this.drawer = null;
    this.globalSearchOpen = true;
    this.globalSearchQuery = initialQuery;
    this.globalSearchSelected = 0;
    this.refreshGlobalSearchHits();
  }

  private refreshGlobalSearchHits(): void {
    const sources = this.availableSessions
      .filter((s) => Boolean(s.filePath))
      .map((s) => ({
        sessionID: s.sessionID,
        title: s.title,
        backend: (s.backend === "claude" ||
        s.backend === "pi" ||
        s.backend === "opencode" ||
        s.backend === "agy"
          ? s.backend
          : "claude") as BackendName,
        path: s.filePath!,
        updatedAt: s.updatedAt,
      }));
    this.globalSearchHits = searchSessionFiles(sources, this.globalSearchQuery, {
      redactPatterns: this.config.redact.patterns,
    });
    this.globalSearchSelected = Math.max(
      0,
      Math.min(this.globalSearchSelected, Math.max(0, this.globalSearchHits.length - 1)),
    );
  }

  private openGlobalSearchHit(hit: GlobalSearchHit): void {
    const query = this.globalSearchQuery;
    const match = this.availableSessions.find(
      (s) => s.sessionID === hit.sessionID && s.filePath === hit.path,
    ) ?? {
      sessionID: hit.sessionID,
      title: hit.sessionTitle,
      cwd: this.getSession().cwd,
      backend: hit.backend,
      filePath: hit.path,
      updatedAt: hit.updatedAt,
    };
    this.globalSearchOpen = false;
    if (this.onSwitchSession) {
      void this.onSwitchSession(match)
        .then((sess) => {
          if (sess) {
            this.loadSession(sess);
            if (query.trim()) {
              this.runSearch(query, false);
            }
            this.statusToast = `Opened [${hit.backend}] ${hit.sessionTitle} (line ${hit.lineNumber})`;
            this.renderIfMounted();
          }
        })
        .catch((err) => {
          this.statusToast = `Could not open session: ${err instanceof Error ? err.message : String(err)}`;
          this.renderIfMounted();
        });
    } else {
      this.statusToast = `Match in [${hit.backend}] ${hit.sessionTitle} (line ${hit.lineNumber})`;
    }
  }

  private handleGlobalSearchKey(ev: KeyEvent): void {
    if (ev.key === "escape") {
      this.globalSearchOpen = false;
      return;
    }
    if (ev.key === "down") {
      this.globalSearchSelected = Math.min(
        Math.max(0, this.globalSearchHits.length - 1),
        this.globalSearchSelected + 1,
      );
      return;
    }
    if (ev.key === "up") {
      this.globalSearchSelected = Math.max(0, this.globalSearchSelected - 1);
      return;
    }
    if (ev.key === "enter") {
      const hit = this.globalSearchHits[this.globalSearchSelected];
      if (hit) this.openGlobalSearchHit(hit);
      return;
    }
    if (ev.key === "backspace") {
      this.globalSearchQuery = this.globalSearchQuery.slice(0, -1);
      this.globalSearchSelected = 0;
      this.refreshGlobalSearchHits();
      return;
    }
    if (ev.paste !== undefined) {
      this.globalSearchQuery += ev.paste.replace(/\r?\n/g, " ");
      this.globalSearchSelected = 0;
      this.refreshGlobalSearchHits();
      return;
    }
    if (!ev.ctrl && !ev.alt && ev.key.length === 1) {
      this.globalSearchQuery += ev.key;
      this.globalSearchSelected = 0;
      this.refreshGlobalSearchHits();
    }
  }

  private openAudit(): void {
    this.activeMenu = null;
    this.journeyOpen = false;
    this.insightsOpen = false;
    this.prefsOpen = false;
    this.globalSearchOpen = false;
    this.highlightsOpen = false;
    this.helpOpen = false;
    this.marksOpen = false;
    this.picker = null;
    this.quickfixOpen = false;
    this.drawer = null;
    this.auditConfirmPath = undefined;
    this.auditFiles = buildSessionAudit(this.getSession());
    this.auditOpen = true;
    this.auditSelected = 0;
  }

  private handleAuditKey(ev: KeyEvent): void {
    if (this.auditConfirmPath) {
      const targetPath = this.auditConfirmPath;
      if (ev.key === "y") {
        this.auditConfirmPath = undefined;
        const entry = this.auditFiles.find((f) => f.filePath === targetPath);
        if (!entry?.beforeTree || !entry?.afterTree) {
          this.statusToast = `No git snapshot available to revert ${targetPath}`;
          return;
        }
        const cwd = this.getSession().cwd || process.cwd();
        void revertSingleFileDiff(cwd, entry.beforeTree, entry.afterTree, entry.filePath)
          .then((res) => {
            if (!res.ok) {
              this.statusToast = `Conflict: ${res.conflictMessage ?? "later edits touched same lines"}`;
            } else if (res.filesAffected.length === 0) {
              this.statusToast = `No changes to revert for ${entry.filePath}`;
            } else {
              this.statusToast = `✓ Reverted ${entry.filePath} cleanly`;
            }
            this.renderIfMounted();
          })
          .catch((err) => {
            this.statusToast = `Undo error: ${err instanceof Error ? err.message : String(err)}`;
            this.renderIfMounted();
          });
        return;
      }
      if (ev.key === "n" || ev.key === "escape") {
        this.auditConfirmPath = undefined;
      }
      return;
    }
    if (ev.key === "escape" || ev.key === "q") {
      this.auditOpen = false;
      return;
    }
    if (ev.key === "down" || ev.key === "j") {
      this.auditSelected = Math.min(
        Math.max(0, this.auditFiles.length - 1),
        this.auditSelected + 1,
      );
      return;
    }
    if (ev.key === "up" || ev.key === "k") {
      this.auditSelected = Math.max(0, this.auditSelected - 1);
      return;
    }
    const sel = this.auditFiles[this.auditSelected];
    if (!sel) return;
    if (ev.key === "enter" || ev.key === "p" || ev.key === "v") {
      this.auditOpen = false;
      this.openFilePeek(sel.filePath);
      return;
    }
    if (ev.key === "o") {
      this.openWorkspaceFileInEditor(sel.filePath);
      return;
    }
    if (ev.key === "d") {
      if (sel.beforeTree && sel.afterTree) {
        const cwd = this.getSession().cwd || process.cwd();
        void getPerFileTreeDiff(cwd, sel.beforeTree, sel.afterTree, sel.filePath)
          .then((diff) => {
            this.auditOpen = false;
            if (!diff.trim()) {
              this.statusToast = `No git diff for ${sel.filePath}`;
            } else {
              const lines: StyledLine[] = diff.split(/\r?\n/).map((line) => ({
                text: line,
                fg: line.startsWith("+")
                  ? this.theme.diffAdd
                  : line.startsWith("-")
                    ? this.theme.diffDel
                    : line.startsWith("@@")
                      ? this.theme.diffHunk
                      : this.theme.fg,
              }));
              this.drawer = {
                title: `Net Diff: ${sel.filePath} (q/Esc to close)`,
                lines,
                scroll: 0,
                filePath: sel.filePath,
              };
            }
            this.renderIfMounted();
          })
          .catch((err) => {
            this.statusToast = `Diff error: ${err instanceof Error ? err.message : String(err)}`;
            this.renderIfMounted();
          });
      } else {
        this.auditOpen = false;
        this.openFilePeek(sel.filePath);
        this.statusToast = `Previewing ${sel.filePath} (git net diff available on live git turns)`;
      }
      return;
    }
    if (ev.key === "u") {
      if (this.readOnly) {
        this.statusToast = "Per-file undo requires a live session";
        return;
      }
      if (!sel.beforeTree || !sel.afterTree) {
        this.statusToast = `No git snapshot recorded for ${sel.filePath}`;
        return;
      }
      this.auditConfirmPath = sel.filePath;
    }
  }

  private checkUpdatesNow(): void {
    this.statusToast = `Checking npm registry for updates (current: v${this.currentVersion})...`;
    void this.updateCheckFn(this.currentVersion).then((res) => {
      this.statusToast =
        res.status === "update-available"
          ? `⬆ ${res.message}`
          : res.status === "up-to-date"
            ? `✓ ${res.message}`
            : `⚠ ${res.message}`;
      this.renderIfMounted();
    });
  }

  private renderPreferences(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const x0 = 1;
    const innerW = Math.max(20, width - 2);
    const y0 = startY;

    for (let dy = 0; dy < bodyH; dy++) {
      const y = y0 + dy;
      buf.fillRow(y, " ", { fg: this.theme.fg });
      buf.setCell(0, y, this.glyphs.vert, { fg: this.theme.border });
      buf.setCell(width - 1, y, this.glyphs.vert, { fg: this.theme.border });
    }

    buf.writeText(x0, y0, " ".repeat(innerW), { bg: this.theme.statusBg });
    const customCount = this.config.permissions.filter((r) => !isCategoryPrefRule(r)).length;
    const customTag = customCount > 0 ? `  ·  +${customCount} custom regex rule(s)` : "";
    buf.writeText(
      x0 + 1,
      y0,
      ` PREFERENCES · PERMISSION CATEGORIES (saved to config.toml)${customTag}`,
      { fg: this.theme.accent, bg: this.theme.statusBg, bold: true },
      innerW - 2,
    );

    const actionsY = y0 + 1;
    const actionsText =
      " [Click/Enter] Cycle  [r] Reset  [v] View raw  [o] Edit config.toml  [Esc] Back";
    const viewIdx = actionsText.indexOf("[v] View raw");
    const editIdx = actionsText.indexOf("[o] Edit config.toml");
    const viewX0 = viewIdx >= 0 ? x0 + 1 + viewIdx : -1;
    const viewX1 = viewIdx >= 0 ? viewX0 + "[v] View raw".length - 1 : -1;
    const editX0 = editIdx >= 0 ? x0 + 1 + editIdx : -1;
    const editX1 = editIdx >= 0 ? editX0 + "[o] Edit config.toml".length - 1 : -1;
    if (actionsY < y0 + bodyH) {
      buf.writeText(x0, actionsY, " ".repeat(innerW), { bg: this.theme.statusBg });
      buf.writeText(
        x0 + 1,
        actionsY,
        actionsText,
        { fg: this.theme.muted, bg: this.theme.statusBg },
        innerW - 2,
      );
      if (viewIdx >= 0 && viewX0 < x0 + innerW - 2) {
        buf.writeText(
          viewX0,
          actionsY,
          "[v] View raw",
          { fg: this.theme.accent, bg: this.theme.statusBg, bold: true },
          Math.max(0, x0 + innerW - 1 - viewX0),
        );
      }
      if (editIdx >= 0 && editX0 < x0 + innerW - 2) {
        buf.writeText(
          editX0,
          actionsY,
          "[o] Edit config.toml",
          { fg: this.theme.accent, bg: this.theme.statusBg, bold: true },
          Math.max(0, x0 + innerW - 1 - editX0),
        );
      }
    }

    const sepY = y0 + 2;
    if (sepY < y0 + bodyH) {
      buf.writeText(x0 + 1, sepY, this.glyphs.horiz.repeat(Math.max(0, innerW - 2)), {
        fg: this.theme.border,
      });
    }

    this.prefsSelected = Math.max(
      0,
      Math.min(this.prefsSelected, PERMISSION_CATEGORIES.length - 1),
    );
    const listTop = y0 + 3;
    const listH = Math.max(1, bodyH - 4);
    const cardHeight = 3;
    const maxVisible = Math.max(1, Math.floor(listH / cardHeight));
    const scrollStart = Math.max(
      0,
      Math.min(
        this.prefsSelected - Math.floor(maxVisible / 2),
        Math.max(0, PERMISSION_CATEGORIES.length - maxVisible),
      ),
    );
    const footerY = y0 + bodyH - 1;
    let footerLinkX0 = -1;
    let footerLinkX1 = -1;

    let y = listTop;
    for (let i = scrollStart; i < PERMISSION_CATEGORIES.length && y < listTop + listH; i++) {
      const cat = PERMISSION_CATEGORIES[i]!;
      const isSel = i === this.prefsSelected;
      const rowBg = isSel ? this.theme.selectedBg : undefined;
      const action = getPermissionCategoryAction(this.config.permissions, cat.id);
      const badge =
        action === "allow" ? "● AUTO-ALLOW" : action === "deny" ? "✕ BLOCK     " : "◐ ASK ME    ";
      const badgeFg =
        action === "allow"
          ? this.theme.success
          : action === "deny"
            ? this.theme.error
            : this.theme.warning;

      if (isSel) {
        for (let r = 0; r < cardHeight && y + r < listTop + listH; r++) {
          buf.writeText(x0 + 1, y + r, " ".repeat(Math.max(0, innerW - 2)), { bg: rowBg });
        }
      }

      buf.writeText(x0 + 2, y, isSel ? "▸" : " ", { fg: this.theme.accent, bg: rowBg, bold: true });
      buf.writeText(x0 + 4, y, `[${badge}]`, { fg: badgeFg, bg: rowBg, bold: true });
      buf.writeText(
        x0 + 20,
        y,
        cat.label,
        { fg: isSel ? this.theme.selectedFg : this.theme.fg, bg: rowBg, bold: true },
        Math.max(10, innerW - 22),
      );
      y++;

      if (y < listTop + listH) {
        buf.writeText(
          x0 + 6,
          y,
          cat.description,
          { fg: isSel ? this.theme.selectedMutedFg : this.theme.muted, bg: rowBg },
          innerW - 8,
        );
        y++;
      }
      if (y < listTop + listH) {
        buf.writeText(
          x0 + 6,
          y,
          `Matches: ${cat.examples}`,
          { fg: isSel ? this.theme.selectedMutedFg : this.theme.muted, bg: rowBg, dim: !isSel },
          innerW - 8,
        );
        y++;
      }
    }

    if (footerY > sepY) {
      const cfgPath = this.configPath ?? getDefaultConfigPath();
      const prefix = "Priority: Block > Ask Me > Auto-Allow  ·  ";
      const linkBtn = "[ Edit config.toml ]";
      buf.writeText(
        x0 + 2,
        footerY,
        prefix,
        { fg: this.theme.muted, dim: true },
        Math.max(0, innerW - 4),
      );
      const btnX = x0 + 2 + prefix.length;
      if (btnX < x0 + innerW - 4) {
        buf.writeText(
          btnX,
          footerY,
          linkBtn,
          { fg: this.theme.accent, bold: true },
          Math.max(0, x0 + innerW - 2 - btnX),
        );
        const pathX = btnX + linkBtn.length + 1;
        const maxPathW = Math.max(0, x0 + innerW - 2 - pathX);
        if (maxPathW > 4) {
          buf.writeText(pathX, footerY, cfgPath, { fg: this.theme.accent }, maxPathW);
        }
        footerLinkX0 = btnX;
        footerLinkX1 = Math.min(x0 + innerW - 2, pathX + Math.min(cfgPath.length, maxPathW));
      }
    }
    this.lastPrefsBox = {
      y0: listTop,
      listH,
      scrollStart,
      actionsY,
      footerY,
      viewX0,
      viewX1,
      editX0,
      editX1,
      footerLinkX0,
      footerLinkX1,
    };
  }

  private previewPreferencesConfig(): void {
    const cfgPath = this.configPath ?? getDefaultConfigPath();
    let raw = "";
    let sourceLabel = "current";
    try {
      if (existsSync(cfgPath)) {
        raw = readFileSync(cfgPath, "utf8");
        sourceLabel = cfgPath;
      } else {
        raw = serializeConfigToml(this.config);
        sourceLabel = `${cfgPath} (unsaved defaults)`;
      }
    } catch {
      raw = serializeConfigToml(this.config);
    }
    const rawLines = raw.split(/\r?\n/);
    const numW = Math.max(3, String(rawLines.length).length);
    const lines: StyledLine[] = rawLines.map((line, i) => {
      const trimmed = line.trim();
      const fg = trimmed.startsWith("#")
        ? this.theme.muted
        : trimmed.startsWith("[")
          ? this.theme.accent
          : trimmed.includes("=")
            ? this.theme.fg
            : this.theme.muted;
      return { text: `${String(i + 1).padStart(numW, " ")} │ ${line}`, fg };
    });
    const permIdx = rawLines.findIndex((l) => l.trim() === "[[permissions]]");
    this.drawer = {
      title: `Raw Config: ${sourceLabel}  ([o] edit in $EDITOR · [Esc] back)`,
      lines,
      scroll: permIdx > 0 ? Math.max(0, permIdx - 1) : 0,
      filePath: cfgPath,
    };
  }

  private openPreferencesConfigInEditor(): void {
    const cfgPath = this.configPath ?? getDefaultConfigPath();
    try {
      if (!existsSync(cfgPath)) saveConfig(this.config, cfgPath);
    } catch {
      // ignore
    }
    this.openInEditor(cfgPath);
    try {
      if (existsSync(cfgPath)) {
        const parsed = parseConfigToml(readFileSync(cfgPath, "utf8"));
        this.config = parsed;
        this.theme = resolveTheme(this.config.ui.theme, this.noColor);
        this.keepOpen = !this.config.ui.auto_collapse;
        applyHighlights(this.getSession(), this.config.highlights);
        this.statusToast = `Reloaded preferences & theme from ${cfgPath}`;
      }
    } catch (err) {
      // Never silently fall back to defaults and risk overwriting the user's custom rules!
      this.statusToast = `⚠ Invalid TOML in config.toml (${err instanceof Error ? err.message : "parse error"}) — kept previous config`;
    }
  }

  private handlePreferencesKey(ev: KeyEvent): void {
    if (ev.key === "escape" || ev.key === "q") {
      this.prefsOpen = false;
      return;
    }
    if (ev.key === "down" || ev.key === "j") {
      this.prefsSelected = Math.min(PERMISSION_CATEGORIES.length - 1, this.prefsSelected + 1);
      return;
    }
    if (ev.key === "up" || ev.key === "k") {
      this.prefsSelected = Math.max(0, this.prefsSelected - 1);
      return;
    }
    const cat = PERMISSION_CATEGORIES[this.prefsSelected];
    if (cat && (ev.key === "enter" || ev.key === " " || ev.key === "right" || ev.key === "l")) {
      const cur = getPermissionCategoryAction(this.config.permissions, cat.id);
      const next = cyclePermissionAction(cur, 1, cat.id);
      this.config.permissions = setPermissionCategoryAction(this.config.permissions, cat.id, next);
      let saved = false;
      try {
        saveConfig(this.config, this.configPath);
        saved = true;
      } catch {
        // read-only config dir
      }
      const label = next === "allow" ? "Auto-Allow" : next === "deny" ? "Block" : "Ask Me";
      this.statusToast = saved
        ? `${cat.label} -> ${label} (saved)`
        : `${cat.label} -> ${label} (session only — could not write config.toml)`;
      return;
    }
    if (cat && (ev.key === "left" || ev.key === "h")) {
      const cur = getPermissionCategoryAction(this.config.permissions, cat.id);
      const next = cyclePermissionAction(cur, -1, cat.id);
      this.config.permissions = setPermissionCategoryAction(this.config.permissions, cat.id, next);
      let saved = false;
      try {
        saveConfig(this.config, this.configPath);
        saved = true;
      } catch {
        // read-only config dir
      }
      const label = next === "allow" ? "Auto-Allow" : next === "deny" ? "Block" : "Ask Me";
      this.statusToast = saved
        ? `${cat.label} -> ${label} (saved)`
        : `${cat.label} -> ${label} (session only — could not write config.toml)`;
      return;
    }
    if (ev.key === "r") {
      this.config.permissions = resetPermissionCategories(this.config.permissions);
      let saved = false;
      try {
        saveConfig(this.config, this.configPath);
        saved = true;
      } catch {
        // read-only config dir
      }
      this.statusToast = saved
        ? "Reset permission categories to defaults (custom regex rules preserved)"
        : "Reset categories in memory (could not write config.toml)";
      return;
    }
    if (ev.key === "v") {
      this.previewPreferencesConfig();
      return;
    }
    if (ev.key === "o") {
      this.openPreferencesConfigInEditor();
    }
  }

  private renderInsights(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const session = this.getSession();
    const report = buildSessionInsights(session, this.config, {
      manualApprovals: Array.from(this.manualApprovals.values()),
      pivotKeywords: this.config.journey.pivot_keywords,
    });
    this.lastInsights = report;

    const x0 = 1;
    const innerW = Math.max(20, width - 2);
    const y0 = startY;

    for (let dy = 0; dy < bodyH; dy++) {
      const y = y0 + dy;
      buf.fillRow(y, " ", { fg: this.theme.fg });
      buf.setCell(0, y, this.glyphs.vert, { fg: this.theme.border });
      buf.setCell(width - 1, y, this.glyphs.vert, { fg: this.theme.border });
    }

    buf.writeText(x0, y0, " ".repeat(innerW), { bg: this.theme.statusBg });
    const tokLabel = `${(report.totalTokens / 1000).toFixed(1)}k tok`;
    const peakLabel =
      report.peakTurnInputTokens > 0
        ? ` · peak ${Math.round(report.peakTurnInputTokens / 1000)}k in`
        : "";
    const modelLabel = session.model
      ? `  ·  ${session.model} [${inferModelTier(session.model)}]`
      : "";
    buf.writeText(
      x0 + 1,
      y0,
      ` SESSION INSIGHTS (LOCAL · 0 TOKENS)${modelLabel}  ·  ${report.insights.length} finding(s)  ·  ${tokLabel}${peakLabel}`,
      { fg: this.theme.warning, bg: this.theme.statusBg, bold: true },
      innerW - 2,
    );

    const actionsY = y0 + 1;
    if (actionsY < y0 + bodyH) {
      buf.writeText(x0, actionsY, " ".repeat(innerW), { bg: this.theme.statusBg });
      buf.writeText(
        x0 + 1,
        actionsY,
        " [Enter] Jump  [a] Apply rule  [y] Copy .md  [J] Journey  [←/→] Menus  [Esc] Back",
        { fg: this.theme.muted, bg: this.theme.statusBg },
        innerW - 2,
      );
    }

    const sepY = y0 + 2;
    if (sepY < y0 + bodyH) {
      buf.writeText(x0 + 1, sepY, this.glyphs.horiz.repeat(Math.max(0, innerW - 2)), {
        fg: this.theme.border,
      });
    }

    if (report.insights.length === 0) {
      const msgY = y0 + 4;
      if (msgY < y0 + bodyH) {
        buf.writeText(
          x0 + 3,
          msgY,
          "✓ No repetitive loops, permission fatigue, or token spikes detected in this session.",
          { fg: this.theme.success, bold: true },
          innerW - 6,
        );
      }
      return;
    }

    this.insightsSelected = Math.max(
      0,
      Math.min(this.insightsSelected, report.insights.length - 1),
    );
    const listTop = y0 + 3;
    const listH = Math.max(1, bodyH - 3);
    const cardHeight = 4;
    const maxVisible = Math.max(1, Math.floor(listH / cardHeight));
    const scrollStart = Math.max(
      0,
      Math.min(
        this.insightsSelected - Math.floor(maxVisible / 2),
        Math.max(0, report.insights.length - maxVisible),
      ),
    );
    this.lastInsightsBox = { y0: listTop, listH, scrollStart };

    let y = listTop;
    for (let i = scrollStart; i < report.insights.length && y < listTop + listH; i++) {
      const ins = report.insights[i]!;
      const isSel = i === this.insightsSelected;
      const rowBg = isSel ? this.theme.selectedBg : undefined;
      const sevFg =
        ins.category === "praise"
          ? this.theme.success
          : ins.severity === "high"
            ? this.theme.error
            : ins.severity === "medium"
              ? this.theme.warning
              : this.theme.accent;
      const badge =
        ins.category === "praise"
          ? "✓ GREAT"
          : `${ins.severity.toUpperCase()}·${ins.category.toUpperCase()}`;

      if (isSel) {
        for (let r = 0; r < cardHeight && y + r < listTop + listH; r++) {
          buf.writeText(x0 + 1, y + r, " ".repeat(Math.max(0, innerW - 2)), { bg: rowBg });
        }
      }

      buf.writeText(x0 + 2, y, isSel ? "▸" : "•", { fg: sevFg, bg: rowBg, bold: true });
      buf.writeText(x0 + 4, y, `[${badge}]`, { fg: sevFg, bg: rowBg, bold: true });
      buf.writeText(
        x0 + 4 + badge.length + 3,
        y,
        ins.title,
        { fg: isSel ? this.theme.selectedFg : this.theme.fg, bg: rowBg, bold: isSel },
        Math.max(8, innerW - badge.length - 9),
      );
      y++;

      if (y < listTop + listH) {
        buf.writeText(
          x0 + 4,
          y,
          `Observed: ${ins.evidence}`,
          { fg: isSel ? this.theme.selectedMutedFg : this.theme.muted, bg: rowBg },
          innerW - 6,
        );
        y++;
      }
      if (y < listTop + listH) {
        buf.writeText(
          x0 + 4,
          y,
          `Next time: ${ins.recommendation}`,
          { fg: isSel ? this.theme.selectedFg : this.theme.fg, bg: rowBg },
          innerW - 6,
        );
        y++;
      }
      if (y < listTop + listH) {
        if (ins.applyAction) {
          buf.writeText(
            x0 + 4,
            y,
            `[a] ${ins.applyAction.label}`,
            { fg: this.theme.success, bg: rowBg, bold: true },
            innerW - 6,
          );
        }
        y++;
      }
    }
  }

  private handleInsightsKey(ev: KeyEvent): void {
    const items = this.lastInsights?.insights ?? [];
    if (ev.key === "escape" || ev.key === "q") {
      this.insightsOpen = false;
      return;
    }
    if (ev.key === "left") {
      this.cycleTopMenu("insights", -1);
      return;
    }
    if (ev.key === "right") {
      this.cycleTopMenu("insights", 1);
      return;
    }
    if (ev.key === "j" && !ev.shift) {
      if (items.length > 0 && this.insightsSelected < items.length - 1) {
        this.insightsSelected++;
      }
      return;
    }
    if (ev.key === "down") {
      this.insightsSelected = Math.min(Math.max(0, items.length - 1), this.insightsSelected + 1);
      return;
    }
    if (ev.key === "up" || ev.key === "k") {
      this.insightsSelected = Math.max(0, this.insightsSelected - 1);
      return;
    }
    if (ev.key === "J") {
      this.insightsOpen = false;
      this.openJourney();
      return;
    }
    const sel = items[this.insightsSelected];
    if (ev.key === "enter" && sel && sel.turnIndices.length > 0) {
      this.insightsOpen = false;
      this.jumpFromJourney(sel.turnIndices[0]!);
      return;
    }
    if (ev.key === "a" && sel?.applyAction) {
      const action = sel.applyAction;
      if (action.kind === "add_permission") {
        const dup = this.config.permissions.some(
          (p) =>
            p.action === action.rule.action &&
            (p.match_tool ?? "") === (action.rule.match_tool ?? "") &&
            p.pattern === action.rule.pattern,
        );
        if (!dup) {
          this.config.permissions.push({ ...action.rule });
        }
        let saved = false;
        try {
          saveConfig(this.config, this.configPath);
          saved = true;
        } catch {
          // ignore read-only config dir
        }
        this.statusToast = saved
          ? `✓ Saved [[permissions]] rule "${action.rule.name}" to config.toml`
          : `✓ Applied "${action.rule.name}" in memory (could not write config.toml)`;
      } else if (action.kind === "add_highlight") {
        const dup = this.config.highlights.some(
          (h) =>
            (h.match_tool ?? "") === (action.rule.match_tool ?? "") &&
            h.pattern === action.rule.pattern,
        );
        if (!dup) {
          this.config.highlights.push({ ...action.rule });
        }
        applyHighlights(this.getSession(), this.config.highlights);
        let saved = false;
        try {
          saveConfig(this.config, this.configPath);
          saved = true;
        } catch {
          // ignore read-only config dir
        }
        this.statusToast = saved
          ? `✓ Saved ★ highlight "${action.rule.name}" to config.toml`
          : `✓ Applied ★ highlight "${action.rule.name}" in memory (could not write config.toml)`;
      }
      return;
    }
    if (ev.key === "y" && this.lastInsights) {
      const md = formatInsightsMarkdown(this.lastInsights);
      copyToClipboard(md);
      this.statusToast = `✓ Copied Session Insights (${this.lastInsights.insights.length} finding(s)) to clipboard`;
    }
  }

  private triggerContextHandoff(journeyOverride?: DesignJourney): void {
    if (this.handoffInFlight) return;
    const session = this.getSession();
    const annotations = this.state.annotationsBySession[session.sessionID] ?? {};
    const journey =
      journeyOverride ??
      buildDesignJourney(session, annotations, this.config.journey.pivot_keywords);
    const brief = buildContextHandoffPrompt(session, journey, {
      redact: true,
      projectRoot: session.cwd,
      redactPatterns: this.config.redact.patterns,
    });
    copyToClipboard(brief);
    this.journeyOpen = false;

    if (!this.readOnly && this.onNewSession) {
      this.handoffInFlight = true;
      void Promise.resolve(this.onNewSession())
        .then((fresh) => {
          if (fresh) {
            this.loadSession(fresh);
            this.inputBuffer = brief;
            this.inputCursor = brief.length;
            this.mode = "INSERT";
            this.statusToast =
              "✓ Started fresh session with redacted Context Handoff brief (copied to clipboard)";
            this.renderIfMounted();
          }
        })
        .catch((err) => {
          this.statusToast = `Handoff failed (brief still copied to clipboard): ${err instanceof Error ? err.message : String(err)}`;
          this.renderIfMounted();
        })
        .finally(() => {
          this.handoffInFlight = false;
        });
    } else {
      this.statusToast = `✓ Copied redacted Context Handoff brief (${brief.length} chars) to clipboard`;
    }
  }

  private copyPrDescription(journeyOverride?: DesignJourney): void {
    const session = this.getSession();
    const annotations = this.state.annotationsBySession[session.sessionID] ?? {};
    const journey =
      journeyOverride ??
      buildDesignJourney(session, annotations, this.config.journey.pivot_keywords);
    const prMd = buildPrDescription(session, journey, {
      redact: true,
      projectRoot: session.cwd,
      redactPatterns: this.config.redact.patterns,
    });
    copyToClipboard(prMd);
    this.statusToast = `✓ Copied PR description (${journey.milestones.length} decisions, ${journey.filesModified.length} files) to clipboard`;
  }

  /** Lightweight, read-only Quick-Peek viewer for any file created/modified in the session. */
  private openFilePeek(explicitPath?: string): void {
    const session = this.getSession();
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    const turn = target ? session.turns[target.turnIndex] : session.turns[session.turns.length - 1];
    let filePath = explicitPath;
    let fallbackOutput = "";

    if (!filePath && turn) {
      if ((target?.kind === "step" || target?.kind === "pinned") && target.stepID) {
        const step = findStepById(turn.steps, target.stepID);
        if (step) {
          fallbackOutput = step.output;
          if (step.input && typeof step.input === "object") {
            const obj = step.input as Record<string, unknown>;
            const raw = obj.file_path ?? obj.filePath ?? obj.path ?? obj.Path;
            if (typeof raw === "string" && raw.trim()) {
              filePath = raw.replace(/^"+|"+$/g, "").trim();
            }
          }
        }
      }
      if (!filePath) {
        const touched = getTurnTouchedFiles(turn);
        filePath = touched[0];
      }
    }
    // If focused turn only ran commands (no Read/Edit), fall back to most recently touched file in session
    if (!filePath) {
      for (let i = session.turns.length - 1; i >= 0; i--) {
        const touched = getTurnTouchedFiles(session.turns[i]!);
        if (touched.length > 0) {
          filePath = touched[0];
          break;
        }
      }
    }

    if (!filePath) {
      this.statusToast = "No modified or read file found on the focused turn";
      return;
    }

    const workspaceRoot = resolve(session.cwd || process.cwd());
    const fullPath = resolve(workspaceRoot, filePath);
    let content = "";
    let sourceLabel = "disk";
    let truncatedBytes = false;
    let totalFileBytes = 0;
    const MAX_PEEK_BYTES = 256 * 1024;
    if (existsSync(fullPath)) {
      // Confine disk previews to the active workspace root (prevents untrusted transcripts reading outside files)
      try {
        const realRoot = existsSync(workspaceRoot) ? realpathSync(workspaceRoot) : workspaceRoot;
        const realTarget = realpathSync(fullPath);
        const rel = relative(realRoot, realTarget);
        if (rel.startsWith("..") || isAbsolute(rel)) {
          this.statusToast = `Quick-Peek blocked outside workspace: ${filePath}`;
          return;
        }
      } catch {
        this.statusToast = `Quick-Peek blocked: cannot verify workspace boundary for ${filePath}`;
        return;
      }
      try {
        const st = statSync(fullPath);
        totalFileBytes = st.size;
        const readBytes = Math.min(st.size, MAX_PEEK_BYTES);
        truncatedBytes = st.size > MAX_PEEK_BYTES;
        const fd = openSync(fullPath, "r");
        try {
          const buf = Buffer.alloc(readBytes);
          const bytesRead = readSync(fd, buf, 0, readBytes, 0);
          const slice = buf.subarray(0, bytesRead);
          if (slice.includes(0)) {
            this.drawer = {
              title: `Peek: ${filePath} (binary · ${totalFileBytes.toLocaleString()} bytes)  [o] $EDITOR  [Esc] close`,
              lines: [
                {
                  text: `Binary file detected (${totalFileBytes.toLocaleString()} bytes). Press [o] to open externally or [Esc] to close.`,
                  fg: this.theme.warning,
                },
              ],
              scroll: 0,
              filePath,
            };
            return;
          }
          content = slice.toString("utf8");
        } finally {
          closeSync(fd);
        }
      } catch (err) {
        this.statusToast = `Cannot read ${filePath}: ${err instanceof Error ? err.message : String(err)}`;
        return;
      }
    } else if (fallbackOutput) {
      totalFileBytes = Buffer.byteLength(fallbackOutput, "utf8");
      truncatedBytes = fallbackOutput.length > MAX_PEEK_BYTES;
      content = truncatedBytes ? fallbackOutput.slice(0, MAX_PEEK_BYTES) : fallbackOutput;
      sourceLabel = "transcript";
    } else {
      // Search session steps for captured content of this file (e.g. in offline --demo mode)
      for (const t of session.turns) {
        for (const s of t.steps) {
          if (s.title.includes(filePath) && s.output) {
            totalFileBytes = Buffer.byteLength(s.output, "utf8");
            truncatedBytes = s.output.length > MAX_PEEK_BYTES;
            content = truncatedBytes ? s.output.slice(0, MAX_PEEK_BYTES) : s.output;
            sourceLabel = "transcript";
          }
        }
      }
      if (!content) {
        this.statusToast = `File not found on disk: ${filePath}`;
        return;
      }
    }

    const rawLines = content.replace(/\r\n/g, "\n").split("\n");
    const maxLines = 400;
    const clipped = rawLines.slice(0, maxLines);
    const numW = String(clipped.length).length;
    const styled: StyledLine[] = clipped.map((line, i) => ({
      text: `${String(i + 1).padStart(numW, " ")} │ ${line}`,
      fg: this.theme.fg,
    }));
    if (truncatedBytes) {
      styled.push({
        text: `... (preview capped at 256 KB of ${(totalFileBytes / 1024).toFixed(0)} KB — press [o] to open full file in $EDITOR)`,
        fg: this.theme.muted,
      });
    } else if (rawLines.length > maxLines) {
      styled.push({
        text: `... (${rawLines.length - maxLines} more lines — press [o] to open full file in $EDITOR)`,
        fg: this.theme.muted,
      });
    }

    this.drawer = {
      title: `Peek: ${filePath} (${sourceLabel})  [j/k] scroll  [d] diff  [o] $EDITOR  [Esc] close`,
      lines: styled,
      scroll: 0,
      filePath,
    };
  }

  private renderHighlights(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const boxW = Math.min(width - 4, 76);
    const x0 = Math.max(2, Math.floor((width - boxW) / 2));
    const y0 = startY + 1;
    const maxH = Math.max(6, bodyH - 2);

    const drawBox = (lines: Array<{ text: string; fg?: string; bg?: string; bold?: boolean }>) => {
      const h = Math.min(maxH, lines.length + 2);
      for (let i = 0; i < h; i++) {
        buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.statusBg });
      }
      for (let i = 0; i < Math.min(h - 2, lines.length); i++) {
        const l = lines[i]!;
        if (l.bg) {
          buf.writeText(x0, y0 + 1 + i, " ".repeat(boxW), { bg: l.bg });
        }
        buf.writeText(
          x0 + 2,
          y0 + 1 + i,
          l.text,
          { fg: l.fg ?? this.theme.fg, bg: l.bg ?? this.theme.statusBg, bold: l.bold },
          boxW - 4,
        );
      }
    };

    if (this.highlightForm) {
      const f = this.highlightForm;
      const colorName = HIGHLIGHT_COLORS[f.colorIdx] ?? "yellow";
      const lines: Array<{ text: string; fg?: string; bg?: string; bold?: boolean }> = [
        {
          text: "★ Add Custom Highlight Rule  (Esc: cancel)",
          fg: this.theme.warning,
          bold: true,
        },
        { text: "─".repeat(Math.min(60, boxW - 4)), fg: this.theme.border },
        {
          text: `1. Keyword / Regex: ${f.pattern}${f.step === "pattern" ? "█" : ""}`,
          fg: f.step === "pattern" ? this.theme.inputAccent : this.theme.fg,
          bold: f.step === "pattern",
        },
        {
          text: `2. Rule Label:      ${f.name || (f.step === "name" ? "" : f.pattern)}${f.step === "name" ? "█" : ""}`,
          fg: f.step === "name" ? this.theme.inputAccent : this.theme.fg,
          bold: f.step === "name",
        },
        {
          text: `3. Color: [${colorName}] (←/→ change) · Auto-expand: [${f.autoExpand ? "ON" : "OFF"}] (Space)`,
          fg: f.step === "color" ? this.theme.inputAccent : this.theme.muted,
          bold: f.step === "color",
        },
        { text: "" },
        {
          text:
            f.step === "color"
              ? "Press Enter to save rule to config.toml & highlight immediately"
              : "Press Enter for next step (matches commands, files, and outputs)",
          fg: this.theme.muted,
        },
      ];
      drawBox(lines);
      return;
    }

    const rules = this.config.highlights;
    const cfgPath = this.configPath ?? getDefaultConfigPath();
    const lines: Array<{ text: string; fg?: string; bg?: string; bold?: boolean }> = [
      {
        text: "★ Watchlist Highlights  ([a] Add · [d] Delete · [o] Edit file · [Esc] Close)",
        fg: this.theme.warning,
        bold: true,
      },
      { text: `Config: ${cfgPath}`, fg: this.theme.muted },
      { text: "─".repeat(Math.min(68, boxW - 4)), fg: this.theme.border },
    ];
    if (rules.length === 0) {
      lines.push({
        text: "(no highlight rules yet — press [a] to add one!)",
        fg: this.theme.muted,
      });
    } else {
      const clamped = Math.max(0, Math.min(this.highlightsSelected, rules.length - 1));
      this.highlightsSelected = clamped;
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i]!;
        const sel = i === clamped;
        const badges = [
          r.pin_when_collapsed ? "PIN" : "",
          r.auto_expand ? "AUTO-EXPAND" : "",
          r.bell ? "BELL" : "",
        ]
          .filter(Boolean)
          .join(",");
        const toolTag = r.match_tool ? `[${r.match_tool}]` : "[any]";
        lines.push({
          text: `${sel ? "▸ " : "  "}★ ${r.name} (${r.color}) ${toolTag} /${r.pattern}/ ${badges ? `[${badges}]` : ""}`,
          fg: sel ? this.theme.inputAccent : this.theme.fg,
          bg: sel ? this.theme.selectedBg : this.theme.statusBg,
          bold: sel,
        });
      }
    }
    drawBox(lines);
  }

  private handleHighlightsKey(ev: KeyEvent): void {
    if (this.highlightForm) {
      const f = this.highlightForm;
      if (ev.key === "escape") {
        this.highlightForm = null;
        return;
      }
      if (f.step === "pattern") {
        if (ev.key === "enter") {
          if (!f.pattern.trim()) {
            this.statusToast = "Enter a keyword or regex pattern first";
            return;
          }
          f.step = "name";
          return;
        }
        if (ev.key === "backspace") {
          f.pattern = f.pattern.slice(0, -1);
          return;
        }
        if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
          f.pattern += ev.key;
        }
        return;
      }
      if (f.step === "name") {
        if (ev.key === "enter") {
          f.step = "color";
          return;
        }
        if (ev.key === "backspace") {
          f.name = f.name.slice(0, -1);
          return;
        }
        if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
          f.name += ev.key;
        }
        return;
      }
      // Step 3: color & auto-expand
      if (ev.key === "left" || ev.key === "h") {
        f.colorIdx = (f.colorIdx - 1 + HIGHLIGHT_COLORS.length) % HIGHLIGHT_COLORS.length;
        return;
      }
      if (ev.key === "right" || ev.key === "l") {
        f.colorIdx = (f.colorIdx + 1) % HIGHLIGHT_COLORS.length;
        return;
      }
      if (ev.key === " ") {
        f.autoExpand = !f.autoExpand;
        return;
      }
      if (ev.key === "enter") {
        const rule: HighlightRule = {
          name: f.name.trim() || f.pattern.trim(),
          match_output: true,
          pattern: f.pattern.trim(),
          color: HIGHLIGHT_COLORS[f.colorIdx] ?? "yellow",
          pin_when_collapsed: true,
          auto_expand: f.autoExpand,
        };
        this.config.highlights.push(rule);
        this.highlightsSelected = this.config.highlights.length - 1;
        this.highlightForm = null;
        try {
          const savedPath = saveConfig(this.config, this.configPath);
          this.statusToast = `Saved ★ highlight "${rule.name}" -> ${savedPath}`;
        } catch {
          this.statusToast = `Added ★ highlight "${rule.name}" (active in this session)`;
        }
        this.reapplyHighlights();
      }
      return;
    }

    if (ev.key === "escape" || ev.key === "q") {
      this.highlightsOpen = false;
      return;
    }
    if (ev.key === "left") {
      this.cycleTopMenu("highlights", -1);
      return;
    }
    if (ev.key === "right") {
      this.cycleTopMenu("highlights", 1);
      return;
    }
    if (ev.key === "down" || ev.key === "j") {
      this.highlightsSelected = Math.min(
        Math.max(0, this.config.highlights.length - 1),
        this.highlightsSelected + 1,
      );
      return;
    }
    if (ev.key === "up" || ev.key === "k") {
      this.highlightsSelected = Math.max(0, this.highlightsSelected - 1);
      return;
    }
    if (ev.key === "a" || ev.key === "+") {
      this.highlightForm = {
        step: "pattern",
        pattern: "",
        name: "",
        colorIdx: 0,
        autoExpand: false,
      };
      return;
    }
    if (ev.key === "d" || ev.key === "delete" || ev.key === "backspace") {
      if (this.config.highlights.length > 0) {
        const [removed] = this.config.highlights.splice(this.highlightsSelected, 1);
        this.highlightsSelected = Math.max(
          0,
          Math.min(this.highlightsSelected, this.config.highlights.length - 1),
        );
        try {
          saveConfig(this.config, this.configPath);
        } catch {
          // ignore disk write error in read-only env
        }
        this.reapplyHighlights();
        this.statusToast = removed ? `Deleted highlight "${removed.name}"` : "Deleted highlight";
      }
      return;
    }
    if (ev.key === "o") {
      this.openConfigInEditor();
    }
  }

  private renderHelp(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const helpLines = [
      "thryd Keybindings & Controls (Esc to close)",
      "── Everyday & Visual Controls ──────────────────────────────",
      "Top menu bar   Click Sessions · Search · ★ Highlights · Commands · Mode · Tools · View · Quit",
      "Alt shortcuts  Alt+S Sessions · Alt+L Highlights · Alt+C Commands · Alt+M Mode · Alt+T/V/H/Q",
      "Scroll         Mouse wheel · Click ▲/▼/track scrollbar · ↑/↓ · PageUp/PageDown",
      "Fold / Open    Click [+] or [−] on stages & @agent replies · or press ←/→ / Enter",
      "Search         Click Search or press Ctrl+F (searches prompts, replies & collapsed logs)",
      "Copy & Paste   Ctrl+V or Right-Click to paste · Right-Click or Tools->Copy (y) to copy",
      "Text Select    Hold Shift+drag to select text, or View -> Mouse: Drag-Select Text",
      "Type / Quit    Tab or click prompt to type · Quit / Alt+Q / /exit / Ctrl+D / :q to exit",
      "── Optional Vim & Unix Power Accelerators ──────────────────",
      "j / k / J / K  Move focus ({count}j) / Jump next or previous turn",
      "]h / [h        Jump next / previous ★ highlighted step",
      "zM / zR        Collapse all tool stages / Expand all stages & replies",
      "gg / G         Jump to first / latest turn (resumes live follow)",
      "/  ?  n  N  *  Regex search forward/back · next/prev match · word under cursor",
      "d / u / Ctrl+G Per-turn net Git diff / Safe revert / Quickfix files & errors",
      "y / Y / |      Yank text or Markdown / Pipe output to any shell command",
      "m{a-z} '{a-z}  Persistent bookmarks · Ctrl+P fuzzy turn/session picker",
      ":              Command line (:w, :filter, :theme, :highlights, :mode, :gc, :q)",
    ];
    const boxW = Math.min(width - 4, 76);
    const x0 = Math.max(2, Math.floor((width - boxW) / 2));
    const y0 = startY + 1;
    for (let i = 0; i < Math.min(bodyH - 2, helpLines.length + 2); i++) {
      buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.statusBg });
      if (i > 0 && helpLines[i - 1]) {
        const txt = helpLines[i - 1]!;
        const isHeading = i === 1 || txt.startsWith("── ");
        buf.writeText(
          x0 + 2,
          y0 + i,
          txt,
          {
            fg: isHeading ? this.theme.accent : this.theme.fg,
            bg: this.theme.statusBg,
            bold: isHeading,
          },
          boxW - 4,
        );
      }
    }
  }

  private renderMarks(buf: ScreenBuffer, startY: number, bodyH: number, width: number): void {
    const marks = this.state.marksBySession[this.getSession().sessionID] ?? {};
    const entries = Object.entries(marks);
    const boxW = Math.min(width - 4, 60);
    const x0 = Math.max(2, Math.floor((width - boxW) / 2));
    const y0 = startY + 1;
    const rows =
      entries.length > 0
        ? entries.map(([k, v]) => `'${k} -> Turn ${v.turnIndex + 1}`)
        : ["(no marks set)"];
    for (let i = 0; i < Math.min(bodyH - 2, rows.length + 2); i++) {
      buf.writeText(x0, y0 + i, " ".repeat(boxW), { bg: this.theme.statusBg });
      if (i === 0) {
        buf.writeText(x0 + 2, y0, "Marks (Esc to close)", {
          fg: this.theme.accent,
          bg: this.theme.statusBg,
          bold: true,
        });
      } else if (rows[i - 1]) {
        buf.writeText(
          x0 + 2,
          y0 + i,
          rows[i - 1]!,
          { fg: this.theme.fg, bg: this.theme.statusBg },
          boxW - 4,
        );
      }
    }
  }

  /** Handle a single parsed KeyEvent. Public for deterministic unit tests. */
  handleKey(ev: KeyEvent): void {
    // Preserve status toast set by mouse-press when the matching mouse-release arrives immediately after
    if (!(ev.mouse?.release && !this.mouseDrag)) {
      this.statusToast = "";
    }

    // Mouse support
    if (ev.mouse) {
      this.handleMouse(ev);
      return;
    }

    // Ctrl+C handling: copy active drag selection first, or clear unsent INSERT text, or interrupt running turn, or double Ctrl+C to quit
    if (ev.ctrl && ev.key === "c") {
      if (this.selection) {
        const text = this.extractSelectedText(this.selection);
        this.selection = null;
        if (text) {
          copyToClipboard(text);
          this.statusToast = `✓ Copied ${text.length} char(s) to clipboard`;
          return;
        }
      }
      const now = Date.now();
      if (this.mode === "INSERT" && this.inputBuffer.length > 0) {
        this.inputBuffer = "";
        this.inputCursor = 0;
        this.slashMenuSelected = 0;
        this.lastCtrlCTime = now;
        this.statusToast = "Cleared input (press Ctrl+C again to quit)";
        return;
      }
      const hasRunning = this.getSession().turns.some((t) => t.status === "running");
      if (hasRunning && now - this.lastCtrlCTime > 1500) {
        this.lastCtrlCTime = now;
        this.backend?.interrupt();
        this.statusToast = "Interrupted turn (Ctrl+C again to quit)";
        return;
      }
      if (now - this.lastCtrlCTime <= 1500) {
        this.stop();
        return;
      }
      this.lastCtrlCTime = now;
      this.statusToast = "Press Ctrl+C again to quit (or :q / Ctrl+D)";
      return;
    }

    // Universal Ctrl+Shift+F opens Global Search across all local CLI sessions; Ctrl+F searches current session
    if (ev.ctrl && ev.shift && ev.key.toLowerCase() === "f" && !this.highlightForm) {
      this.openGlobalSearch();
      return;
    }
    if (ev.ctrl && ev.key === "f" && !this.highlightForm) {
      this.activeMenu = null;
      this.drawer = null;
      this.globalSearchOpen = false;
      this.auditOpen = false;
      this.auditConfirmPath = undefined;
      this.prefsOpen = false;
      this.insightsOpen = false;
      this.journeyOpen = false;
      this.journeyNoteInput = null;
      this.highlightsOpen = false;
      this.picker = null;
      this.quickfixOpen = false;
      this.helpOpen = false;
      this.marksOpen = false;
      this.mode = "SEARCH";
      this.searchBackward = false;
      this.searchBuffer = "";
      return;
    }

    // Global Alt+menu shortcuts work from both NORMAL and INSERT modes
    if (ev.alt && !ev.ctrl) {
      const k = ev.key.toLowerCase();
      if (k === "g") {
        this.openGlobalSearch();
        return;
      }
      if (k === "s") {
        this.openTopMenu("sessions");
        return;
      }
      if (k === "l") {
        this.openTopMenu("highlights");
        return;
      }
      if (k === "j") {
        this.openJourney();
        return;
      }
      if (k === "i") {
        this.openInsights();
        return;
      }
      if (k === "p") {
        this.openPreferences();
        return;
      }
      if (k === "c") {
        this.openTopMenu("commands");
        return;
      }
      if (k === "m" && !this.readOnly) {
        this.openTopMenu("mode");
        return;
      }
      if (k === "t") {
        this.openTopMenu("tools");
        return;
      }
      if (k === "v") {
        this.openTopMenu("view");
        return;
      }
      if (k === "h") {
        this.openTopMenu("help");
        return;
      }
      if (k === "q") {
        this.openTopMenu("quit");
        return;
      }
    }

    // Active top-bar dropdown navigation (←/→ steps smoothly across the entire top menu bar!)
    if (this.activeMenu) {
      const menu = this.activeMenu;
      if (ev.key === "escape") {
        this.activeMenu = null;
        return;
      }
      if (ev.key === "down" || ev.key === "j") {
        menu.selected = (menu.selected + 1) % Math.max(1, menu.items.length);
        return;
      }
      if (ev.key === "up" || ev.key === "k") {
        menu.selected = (menu.selected - 1 + menu.items.length) % Math.max(1, menu.items.length);
        return;
      }
      if (ev.key === "right" || ev.key === "l") {
        this.cycleTopMenu(menu.id, 1);
        return;
      }
      if (ev.key === "left" || ev.key === "h") {
        this.cycleTopMenu(menu.id, -1);
        return;
      }
      if (ev.key === "enter") {
        const chosen = menu.items[menu.selected];
        this.activeMenu = null;
        chosen?.run();
        return;
      }
      return;
    }

    // Approval mode (strictly consumes keys so stray presses never fall through to undo/other actions)
    if (this.mode === "APPROVAL") {
      const pendingTurn = this.getSession().turns.find((t) => t.pendingPermission);
      if (!pendingTurn?.pendingPermission) {
        this.mode = "NORMAL";
      } else {
        const perm = pendingTurn.pendingPermission;
        const dequeuePermission = (): void => {
          if (pendingTurn.pendingPermissions && pendingTurn.pendingPermissions.length > 0) {
            pendingTurn.pendingPermissions = pendingTurn.pendingPermissions.filter(
              (p) => p.requestID !== perm.requestID,
            );
            pendingTurn.pendingPermission = pendingTurn.pendingPermissions[0];
          } else {
            pendingTurn.pendingPermission = undefined;
          }
          const hasMore = this.getSession().turns.some((t) => Boolean(t.pendingPermission));
          this.mode = hasMore ? "APPROVAL" : "NORMAL";
        };

        if (ev.key === "y") {
          const target = extractPermissionTarget(perm.tool, perm.input);
          const trackKey = JSON.stringify([perm.tool, target]);
          const existing = this.manualApprovals.get(trackKey);
          if (existing) {
            existing.count++;
          } else {
            this.manualApprovals.set(trackKey, { tool: perm.tool, target, count: 1 });
          }
          this.backend?.sendPermissionResponse?.({
            requestID: perm.requestID,
            allow: true,
            updatedInput: perm.input,
          });
          dequeuePermission();
          return;
        }
        if (ev.key === "a") {
          this.sessionAllowedTools.add(perm.tool);
          this.sessionAllowedExact.add(
            JSON.stringify([perm.tool, extractPermissionTarget(perm.tool, perm.input)]),
          );
          this.backend?.sendPermissionResponse?.({
            requestID: perm.requestID,
            allow: true,
            updatedInput: perm.input,
          });
          dequeuePermission();
          // Auto-approve any other queued requests for the same tool ONLY if policy permits
          // (never bypass deny, explicit ask, or built-in sensitive/destructive guards!)
          for (const t of this.getSession().turns) {
            if (!t.pendingPermissions) continue;
            const remaining = [];
            for (const q of t.pendingPermissions) {
              const qPolicy = evaluatePermissionPolicy(q.tool, q.input, this.config.permissions);
              const qExactKey = JSON.stringify([q.tool, extractPermissionTarget(q.tool, q.input)]);
              const qIsImplicitAsk =
                qPolicy?.action === "ask" && qPolicy.rule.name.endsWith(":default");
              const qAllowed =
                qPolicy?.action !== "deny" &&
                ((qPolicy?.action !== "ask" && this.sessionAllowedTools.has(q.tool)) ||
                  (qIsImplicitAsk && this.sessionAllowedExact.has(qExactKey)));
              if (qAllowed) {
                this.backend?.sendPermissionResponse?.({
                  requestID: q.requestID,
                  allow: true,
                  updatedInput: q.input,
                });
              } else {
                remaining.push(q);
              }
            }
            t.pendingPermissions = remaining;
            t.pendingPermission = remaining[0];
          }
          this.mode = this.getSession().turns.some((t) => Boolean(t.pendingPermission))
            ? "APPROVAL"
            : "NORMAL";
          return;
        }
        if (ev.key === "n") {
          this.backend?.sendPermissionResponse?.({
            requestID: perm.requestID,
            allow: false,
            message: "Denied by user",
          });
          dequeuePermission();
          return;
        }
        if (ev.key === "d") {
          this.drawer = {
            title: `Permission Request: ${perm.tool}`,
            lines: wrapText(JSON.stringify(perm.input, null, 2), Math.max(30, this.width - 6)).map(
              (text) => ({ text, fg: this.theme.fg }),
            ),
            scroll: 0,
          };
          return;
        }
        if (ev.key === "escape") {
          this.mode = "NORMAL";
          this.statusToast = `Approval still pending (${perm.tool}) — press y/a/n after clicking card or Esc`;
          return;
        }
        // Swallow all other keys in APPROVAL mode so they never trigger undo/delete/etc.
        return;
      }
    }

    // Undo confirmation card
    if (this.undoConfirm) {
      if (ev.key === "y") {
        const u = this.undoConfirm;
        this.undoConfirm = null;
        void revertTurnDiff(this.getSession().cwd, u.beforeTree, u.afterTree).then((res) => {
          this.statusToast = res.ok
            ? `Reverted ${res.filesAffected.length} file(s) from Turn ${u.turnIndex + 1}`
            : `Conflict: ${res.conflictMessage ?? "later turns edited same lines"}`;
          this.renderIfMounted();
        });
      } else if (ev.key === "n" || ev.key === "escape") {
        this.undoConfirm = null;
      }
      return;
    }

    // Overlays (priority matches render() top-to-bottom: Drawer on top of other views)
    if (this.drawer) {
      this.handleDrawerKey(ev);
      return;
    }
    if (this.globalSearchOpen) {
      this.handleGlobalSearchKey(ev);
      return;
    }
    if (this.auditOpen) {
      this.handleAuditKey(ev);
      return;
    }
    if (this.prefsOpen) {
      this.handlePreferencesKey(ev);
      return;
    }
    if (this.insightsOpen) {
      this.handleInsightsKey(ev);
      return;
    }
    if (this.journeyOpen) {
      this.handleJourneyKey(ev);
      return;
    }
    if (this.highlightsOpen) {
      this.handleHighlightsKey(ev);
      return;
    }
    if (this.helpOpen) {
      if (ev.key === "left") {
        this.cycleTopMenu("help", -1);
        return;
      }
      if (ev.key === "right") {
        this.cycleTopMenu("help", 1);
        return;
      }
      if (ev.key === "escape" || ev.key === "q" || ev.key === "f1") this.helpOpen = false;
      return;
    }
    if (this.marksOpen) {
      if (ev.key === "escape" || ev.key === "q") this.marksOpen = false;
      return;
    }
    if (this.picker) {
      this.handlePickerKey(ev);
      return;
    }
    if (this.quickfixOpen) {
      this.handleQuickfixKey(ev);
      return;
    }

    // Modal text entry modes
    if (this.mode === "INSERT") {
      this.handleInsertKey(ev);
      return;
    }
    if (this.mode === "COMMAND") {
      this.handleCommandKey(ev);
      return;
    }
    if (this.mode === "SEARCH") {
      this.handleSearchKey(ev);
      return;
    }
    if (this.mode === "PIPE") {
      this.handlePipeKey(ev);
      return;
    }

    this.handleNormalKey(ev);
  }

  private handleMouse(ev: KeyEvent): void {
    const m = ev.mouse!;
    if (m.button === "wheelUp") {
      if (this.drawer) {
        this.drawer.scroll = Math.max(0, this.drawer.scroll - 3);
        return;
      }
      if (this.globalSearchOpen) {
        this.globalSearchSelected = Math.max(0, this.globalSearchSelected - 1);
        return;
      }
      if (this.auditOpen) {
        this.auditSelected = Math.max(0, this.auditSelected - 1);
        return;
      }
      if (this.prefsOpen) {
        this.prefsSelected = Math.max(0, this.prefsSelected - 1);
        return;
      }
      if (this.insightsOpen) {
        this.insightsSelected = Math.max(0, this.insightsSelected - 1);
        return;
      }
      if (this.journeyOpen) {
        this.journeySelected = Math.max(0, this.journeySelected - 1);
        return;
      }
      if (this.picker) {
        this.picker.selected = Math.max(0, this.picker.selected - 1);
        return;
      }
      this.selection = null;
      this.followMode = false;
      this.scrollTop = Math.max(0, this.scrollTop - 3);
      return;
    }
    if (m.button === "wheelDown") {
      if (this.drawer) {
        this.drawer.scroll = Math.min(
          Math.max(0, this.drawer.lines.length - 5),
          this.drawer.scroll + 3,
        );
        return;
      }
      if (this.globalSearchOpen) {
        this.globalSearchSelected = Math.min(
          Math.max(0, this.globalSearchHits.length - 1),
          this.globalSearchSelected + 1,
        );
        return;
      }
      if (this.auditOpen) {
        this.auditSelected = Math.min(
          Math.max(0, this.auditFiles.length - 1),
          this.auditSelected + 1,
        );
        return;
      }
      if (this.prefsOpen) {
        this.prefsSelected = Math.min(PERMISSION_CATEGORIES.length - 1, this.prefsSelected + 1);
        return;
      }
      if (this.insightsOpen) {
        const len = this.lastInsights?.insights.length ?? 0;
        this.insightsSelected = Math.min(Math.max(0, len - 1), this.insightsSelected + 1);
        return;
      }
      if (this.journeyOpen) {
        const len = this.lastJourney?.milestones.length ?? 0;
        this.journeySelected = Math.min(Math.max(0, len - 1), this.journeySelected + 1);
        return;
      }
      if (this.picker) {
        const len = this.getPickerItems().length;
        this.picker.selected = Math.min(Math.max(0, len - 1), this.picker.selected + 1);
        return;
      }
      this.selection = null;
      this.followMode = false;
      this.scrollTop = Math.min(this.lastBodyRange.maxScroll, this.scrollTop + 3);
      return;
    }
    // Right-click: paste into prompt in INSERT mode (or prompt box area), copy selection/focused text in NORMAL mode
    const inPromptArea =
      this.lastPromptRows > 0 &&
      m.y >= this.height - 1 - this.lastPromptRows &&
      m.y < this.height - 1;
    if (m.button === "right" && !m.release) {
      if (!this.readOnly && this.backend && (this.mode === "INSERT" || inPromptArea)) {
        this.mode = "INSERT";
        const clip = pasteFromClipboard();
        if (clip) {
          this.insertTextAtCursor(clip);
          this.statusToast = `Pasted ${clip.length} char(s) from clipboard`;
        } else {
          this.statusToast = "Clipboard is empty";
        }
        return;
      }
      if (this.selection) {
        const text = this.extractSelectedText(this.selection);
        if (text) {
          copyToClipboard(text);
          this.statusToast = `✓ Copied ${text.length} char(s) to clipboard`;
          return;
        }
      }
      const clickedRow = this.scrollTop + Math.max(0, m.y - 2);
      const row = this.cachedLayout.rows[clickedRow];
      if (row?.focusId) {
        const idx = this.cachedLayout.focusTargets.findIndex((f) => f.id === row.focusId);
        if (idx !== -1) this.focusedIdx = idx;
      }
      this.yankFocused(false);
      return;
    }
    // Left-button drag motion: live VS Code text selection highlight
    if (m.button === "left" && m.drag && !m.release) {
      if (this.mouseDrag) {
        this.mouseDrag.curX = m.x;
        this.mouseDrag.curY = m.y;
        if (m.x !== this.mouseDrag.startX || m.y !== this.mouseDrag.startY) {
          this.mouseDrag.dragging = true;
          this.selection = {
            startX: this.mouseDrag.startX,
            startY: this.mouseDrag.startY,
            endX: m.x,
            endY: m.y,
          };
        }
      }
      return;
    }
    // Left-button release: finish drag-select & auto-copy, OR execute genuine single click-to-fold!
    if (m.button === "left" && m.release) {
      if (!this.mouseDrag) return;
      const drag = this.mouseDrag;
      this.mouseDrag = null;
      if (drag.dragging || m.x !== drag.startX || m.y !== drag.startY) {
        this.selection = {
          startX: drag.startX,
          startY: drag.startY,
          endX: m.x,
          endY: m.y,
        };
        const selected = this.extractSelectedText(this.selection);
        if (selected) {
          copyToClipboard(selected);
          this.statusToast = `✓ Copied ${selected.length} char(s) to clipboard`;
        }
        return;
      }
      // Single click at same cell -> focus & toggle stage/reply cleanly
      this.selection = null;
      const clickedRow = this.scrollTop + Math.max(0, m.y - 2);
      const row = this.cachedLayout.rows[clickedRow];
      if (row?.focusId) {
        const idx = this.cachedLayout.focusTargets.findIndex((f) => f.id === row.focusId);
        if (idx !== -1) {
          this.focusedIdx = idx;
          this.followMode = false;
          this.activateFocused();
        }
      }
      return;
    }
    if (m.button === "left" && !m.release) {
      // Top menu bar click (row y = 1)
      if (m.y === 1) {
        this.selection = null;
        const hit = this.menuBarHitboxes.find((h) => m.x >= h.x0 && m.x <= h.x1);
        if (hit) {
          this.openTopMenu(hit.id);
        }
        return;
      }
      // Click inside or outside Sessions / Turn Picker modal
      if (this.picker) {
        const pb = this.lastPickerBox;
        const inBox =
          m.x >= pb.x0 && m.x < pb.x0 + pb.boxW && m.y >= pb.y0 && m.y < pb.y0 + pb.boxH;
        if (!inBox) {
          this.picker = null;
          return;
        }
        const rowOffset = m.y - (pb.y0 + 2);
        const items = this.getPickerItems();
        if (rowOffset >= 0 && pb.scrollStart + rowOffset < items.length) {
          const chosen = items[pb.scrollStart + rowOffset];
          this.picker = null;
          if (chosen?.isNewSession && this.onNewSession) {
            void this.onNewSession().then((sess) => {
              if (sess) {
                this.loadSession(sess);
                this.mode = "INSERT";
                this.statusToast = `Started new ${sess.backend} session`;
                this.renderIfMounted();
              }
            });
          } else if (chosen?.turnIndex !== undefined) {
            this.jumpToTurn(chosen.turnIndex);
          } else if (chosen?.session && this.onSwitchSession) {
            void this.onSwitchSession(chosen.session).then((sess) => {
              if (sess) {
                this.loadSession(sess);
                this.statusToast = `Resumed ${chosen.session!.backend} session (${chosen.session!.sessionID.slice(0, 8)})`;
                this.renderIfMounted();
              }
            });
          }
        }
        return;
      }
      // Consume clicks inside open Drawer (Quick-Peek / Diff / Raw Config) BEFORE any background overlay
      if (this.drawer) {
        return;
      }
      // Click inside Global Search opens clicked match
      if (this.globalSearchOpen) {
        const gb = this.lastGlobalSearchBox;
        if (m.y >= gb.y0 && m.y < gb.y0 + gb.listH) {
          const idx = gb.scrollStart + Math.floor((m.y - gb.y0) / 2);
          const hit = this.globalSearchHits[idx];
          if (hit) {
            this.globalSearchSelected = idx;
            this.openGlobalSearchHit(hit);
          }
        }
        return;
      }
      // Click inside Session Net Audit selects file (clicking again Quick-Peeks it)
      if (this.auditOpen) {
        const ab = this.lastAuditBox;
        if (m.y >= ab.y0 && m.y < ab.y0 + ab.listH) {
          const idx = ab.scrollStart + Math.floor((m.y - ab.y0) / 2);
          const entry = this.auditFiles[idx];
          if (entry) {
            if (idx === this.auditSelected) {
              this.auditOpen = false;
              this.openFilePeek(entry.filePath);
            } else {
              this.auditSelected = idx;
            }
          }
        }
        return;
      }
      // Click inside Preferences view: clickable [v] View raw, [o] Edit config.toml, footer link, or category row
      if (this.prefsOpen) {
        const pb = this.lastPrefsBox;
        if (m.y === pb.actionsY) {
          if (pb.viewX0 >= 0 && m.x >= pb.viewX0 && m.x <= pb.viewX1) {
            this.previewPreferencesConfig();
            return;
          }
          if (pb.editX0 >= 0 && m.x >= pb.editX0 && m.x <= pb.editX1) {
            this.openPreferencesConfigInEditor();
            return;
          }
          return;
        }
        if (
          m.y === pb.footerY &&
          pb.footerLinkX0 >= 0 &&
          m.x >= pb.footerLinkX0 &&
          m.x <= pb.footerLinkX1
        ) {
          this.openPreferencesConfigInEditor();
          return;
        }
        if (m.y >= pb.y0 && m.y < pb.y0 + pb.listH) {
          const idx = pb.scrollStart + Math.floor((m.y - pb.y0) / 3);
          const cat = PERMISSION_CATEGORIES[idx];
          if (cat) {
            this.prefsSelected = idx;
            const cur = getPermissionCategoryAction(this.config.permissions, cat.id);
            const next = cyclePermissionAction(cur, 1, cat.id);
            this.config.permissions = setPermissionCategoryAction(
              this.config.permissions,
              cat.id,
              next,
            );
            let saved = false;
            try {
              saveConfig(this.config, this.configPath);
              saved = true;
            } catch {
              // read-only config dir
            }
            const label = next === "allow" ? "Auto-Allow" : next === "deny" ? "Block" : "Ask Me";
            this.statusToast = saved
              ? `${cat.label} -> ${label} (saved)`
              : `${cat.label} -> ${label} (session only — could not write config.toml)`;
          }
        }
        return;
      }
      // Click inside Session Insights selects finding (clicking again jumps to turn)
      if (this.insightsOpen) {
        const ib = this.lastInsightsBox;
        const items = this.lastInsights?.insights ?? [];
        if (m.y >= ib.y0 && m.y < ib.y0 + ib.listH) {
          const idx = ib.scrollStart + Math.floor((m.y - ib.y0) / 4);
          if (idx >= 0 && idx < items.length) {
            const clicked = items[idx]!;
            if (idx === this.insightsSelected && clicked.turnIndices.length > 0) {
              this.insightsOpen = false;
              this.jumpFromJourney(clicked.turnIndices[0]!);
            } else {
              this.insightsSelected = idx;
            }
          }
        }
        return;
      }
      // Click inside dedicated Design Journey view jumps straight to that milestone turn
      if (this.journeyOpen && !this.journeyNoteInput) {
        const jb = this.lastJourneyBox;
        if (m.y >= jb.y0 && m.y < jb.y0 + jb.boxH) {
          const offset = Math.floor((m.y - jb.y0) / 3);
          const milestones = this.lastJourney?.milestones ?? [];
          if (offset >= 0 && jb.scrollStart + offset < milestones.length) {
            const chosen = milestones[jb.scrollStart + offset]!;
            this.jumpFromJourney(chosen.turnIndex);
          }
        }
        return;
      }
      // Click inside or outside Highlights / Help / Marks / Quickfix overlays
      if (this.highlightsOpen && !this.highlightForm) {
        const boxW = Math.min(this.width - 4, 76);
        const x0 = Math.max(2, Math.floor((this.width - boxW) / 2));
        const y0 = this.lastBodyRange.startY + 1;
        const inBox = m.x >= x0 && m.x < x0 + boxW && m.y >= y0;
        if (!inBox) {
          this.highlightsOpen = false;
          return;
        }
        const ruleIdx = m.y - (y0 + 4);
        if (ruleIdx >= 0 && ruleIdx < this.config.highlights.length) {
          this.highlightsSelected = ruleIdx;
        }
        return;
      }
      if (this.helpOpen) {
        this.helpOpen = false;
        return;
      }
      if (this.marksOpen) {
        this.marksOpen = false;
        return;
      }
      if (this.quickfixOpen) {
        const qfH = Math.max(6, Math.floor(this.lastBodyRange.bodyH * 0.45));
        const topY = this.lastBodyRange.startY + this.lastBodyRange.bodyH - qfH;
        if (m.y < topY) {
          this.quickfixOpen = false;
          return;
        }
        const idx = m.y - (topY + 1);
        const entry = this.quickfixEntries[idx];
        if (entry) {
          this.quickfixOpen = false;
          this.collapsedTurns.delete(entry.turnID);
          this.expandedSteps.add(entry.stepID);
          this.jumpToTurn(entry.turnIndex, entry.stepID);
        }
        return;
      }
      // Click inside or outside an open dropdown menu
      if (this.activeMenu) {
        this.selection = null;
        const menu = this.activeMenu;
        const maxItems = Math.min(menu.items.length, Math.max(2, this.height - 6), 10);
        const scrollStart = Math.max(0, menu.selected - maxItems + 1);
        const inBox =
          m.x >= menu.x0 &&
          m.x < menu.x0 + menu.boxW &&
          m.y >= menu.y0 + 1 &&
          m.y < menu.y0 + 1 + maxItems;
        if (inBox) {
          const idx = scrollStart + (m.y - (menu.y0 + 1));
          const chosen = menu.items[idx];
          this.activeMenu = null;
          chosen?.run();
        } else {
          this.activeMenu = null;
        }
        return;
      }
      // Click on interactive right-edge scrollbar (▲ / track / ▼)
      if (
        m.x === this.width - 1 &&
        this.lastBodyRange.maxScroll > 0 &&
        m.y >= this.lastBodyRange.startY &&
        m.y < this.lastBodyRange.startY + this.lastBodyRange.bodyH
      ) {
        this.selection = null;
        this.followMode = false;
        const { startY, bodyH, maxScroll } = this.lastBodyRange;
        if (m.y === startY) {
          this.scrollTop = Math.max(0, this.scrollTop - 3);
        } else if (m.y === startY + bodyH - 1) {
          this.scrollTop = Math.min(maxScroll, this.scrollTop + 3);
        } else {
          const trackLen = Math.max(1, bodyH - 3);
          const ratio = Math.max(0, Math.min(1, (m.y - (startY + 1)) / trackLen));
          this.scrollTop = Math.round(ratio * maxScroll);
        }
        return;
      }
      // Clicking anywhere in the docked/expanded bottom prompt area enters INSERT mode
      if (!this.readOnly && this.backend && inPromptArea) {
        this.selection = null;
        this.mode = "INSERT";
        return;
      }
      // Inside thread body: switch focus out of INSERT so arrow/fold keys work immediately,
      // and defer click-to-expand until mouse-up so click-and-drag selects text cleanly!
      if (this.mode === "INSERT") {
        this.mode = "NORMAL";
      }
      this.selection = null;
      this.mouseDrag = { startX: m.x, startY: m.y, curX: m.x, curY: m.y, dragging: false };
    }
  }

  private handleDrawerKey(ev: KeyEvent): void {
    if (!this.drawer) return;
    if (ev.key === "escape" || ev.key === "q") {
      this.drawer = null;
      return;
    }
    if (ev.key === "j" || ev.key === "down") {
      this.drawer.scroll = Math.min(
        Math.max(0, this.drawer.lines.length - 5),
        this.drawer.scroll + 1,
      );
    } else if (ev.key === "k" || ev.key === "up") {
      this.drawer.scroll = Math.max(0, this.drawer.scroll - 1);
    } else if (ev.ctrl && ev.key === "d") {
      this.drawer.scroll = Math.min(
        Math.max(0, this.drawer.lines.length - 5),
        this.drawer.scroll + 10,
      );
    } else if (ev.ctrl && ev.key === "u") {
      this.drawer.scroll = Math.max(0, this.drawer.scroll - 10);
    } else if (ev.key === "o" && this.drawer.filePath) {
      const cfgPath = this.configPath ?? getDefaultConfigPath();
      if (resolve(this.drawer.filePath) === resolve(cfgPath)) {
        this.openPreferencesConfigInEditor();
      } else {
        this.openWorkspaceFileInEditor(this.drawer.filePath);
      }
    } else if (ev.key === "d" && this.drawer.filePath) {
      const peekPath = this.drawer.filePath;
      const auditMatch = buildSessionAudit(this.getSession()).find(
        (f) => f.filePath === peekPath && f.beforeTree && f.afterTree,
      );
      this.drawer = null;
      if (auditMatch?.beforeTree && auditMatch.afterTree) {
        const cwd = this.getSession().cwd || process.cwd();
        void getPerFileTreeDiff(cwd, auditMatch.beforeTree, auditMatch.afterTree, peekPath)
          .then((diff) => {
            if (diff.trim()) {
              const lines: StyledLine[] = diff.split(/\r?\n/).map((line) => ({
                text: line,
                fg: line.startsWith("+")
                  ? this.theme.diffAdd
                  : line.startsWith("-")
                    ? this.theme.diffDel
                    : line.startsWith("@@")
                      ? this.theme.diffHunk
                      : this.theme.fg,
              }));
              this.drawer = {
                title: `Net Diff: ${peekPath} (q/Esc to close)`,
                lines,
                scroll: 0,
                filePath: peekPath,
              };
            } else {
              this.openTurnDiffDrawer();
            }
            this.renderIfMounted();
          })
          .catch(() => {
            this.openTurnDiffDrawer();
            this.renderIfMounted();
          });
      } else {
        this.openTurnDiffDrawer();
      }
    }
  }

  private handlePickerKey(ev: KeyEvent): void {
    const picker = this.picker!;
    const items = this.getPickerItems();
    if (ev.key === "escape") {
      this.picker = null;
      return;
    }
    if (picker.kind === "sessions" && picker.query.length === 0) {
      if (ev.key === "left") {
        this.cycleTopMenu("sessions", -1);
        return;
      }
      if (ev.key === "right") {
        this.cycleTopMenu("sessions", 1);
        return;
      }
    }
    if (ev.key === "tab") {
      picker.kind = picker.kind === "turns" ? "sessions" : "turns";
      picker.selected = 0;
      return;
    }
    if (ev.key === "down" || (ev.ctrl && ev.key === "n")) {
      picker.selected = Math.min(Math.max(0, items.length - 1), picker.selected + 1);
      return;
    }
    if (ev.key === "up" || (ev.ctrl && ev.key === "p")) {
      picker.selected = Math.max(0, picker.selected - 1);
      return;
    }
    if (ev.key === "backspace") {
      picker.query = picker.query.slice(0, -1);
      picker.selected = 0;
      return;
    }
    if (ev.key === "enter") {
      const chosen = items[picker.selected];
      this.picker = null;
      if (chosen?.isNewSession && this.onNewSession) {
        void this.onNewSession().then((sess) => {
          if (sess) {
            this.loadSession(sess);
            this.mode = "INSERT";
            this.statusToast = `Started new ${sess.backend} session`;
            this.renderIfMounted();
          }
        });
      } else if (chosen?.turnIndex !== undefined) {
        this.jumpToTurn(chosen.turnIndex);
      } else if (chosen?.session && this.onSwitchSession) {
        void this.onSwitchSession(chosen.session).then((sess) => {
          if (sess) {
            this.loadSession(sess);
            this.statusToast = `Resumed ${chosen.session!.backend} session (${chosen.session!.sessionID.slice(0, 8)})`;
            this.renderIfMounted();
          }
        });
      }
      return;
    }
    if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
      picker.query += ev.key;
      picker.selected = 0;
    }
  }

  private handleQuickfixKey(ev: KeyEvent): void {
    if (ev.key === "escape" || ev.key === "q") {
      this.quickfixOpen = false;
      return;
    }
    if (ev.key === "j" || ev.key === "down") {
      this.quickfixSelected = Math.min(
        Math.max(0, this.quickfixEntries.length - 1),
        this.quickfixSelected + 1,
      );
      return;
    }
    if (ev.key === "k" || ev.key === "up") {
      this.quickfixSelected = Math.max(0, this.quickfixSelected - 1);
      return;
    }
    const entry = this.quickfixEntries[this.quickfixSelected];
    if (ev.key === "enter" && entry) {
      this.quickfixOpen = false;
      this.collapsedTurns.delete(entry.turnID);
      this.expandedSteps.add(entry.stepID);
      this.jumpToTurn(entry.turnIndex, entry.stepID);
      return;
    }
    if (ev.key === "o" && entry?.filePath) {
      this.openWorkspaceFileInEditor(entry.filePath, entry.line);
      return;
    }
    if ((ev.key === "v" || ev.key === "p") && entry?.filePath) {
      this.quickfixOpen = false;
      this.openFilePeek(entry.filePath);
    }
  }

  private handleInsertKey(ev: KeyEvent): void {
    const slashMatches = filterSlashCommands(this.slashCatalog, this.inputBuffer);
    const hasSlashMenu = slashMatches.length > 0;

    if (ev.key === "escape") {
      const hasPendingPerm = this.getSession().turns.some((t) => Boolean(t.pendingPermission));
      this.mode = hasPendingPerm ? "APPROVAL" : "NORMAL";
      this.pendingKey = "";
      this.slashMenuSelected = 0;
      return;
    }
    // Ctrl+D on empty input quits cleanly (standard Unix / Claude Code / agy convention)
    if (ev.ctrl && ev.key === "d" && this.inputBuffer.length === 0) {
      this.stop();
      return;
    }
    if (ev.paste !== undefined) {
      this.insertTextAtCursor(ev.paste);
      return;
    }
    // Ctrl+V pastes plain text directly from OS clipboard
    if (ev.ctrl && ev.key === "v") {
      const clip = pasteFromClipboard();
      if (clip) {
        this.insertTextAtCursor(clip);
        this.statusToast = `Pasted ${clip.length} char(s) from clipboard`;
      } else {
        this.statusToast = "Clipboard is empty";
      }
      return;
    }
    if (ev.ctrl && ev.key === "x") {
      this.pendingKey = "ctrl+x";
      return;
    }
    if (this.pendingKey === "ctrl+x" && ev.ctrl && ev.key === "e") {
      this.pendingKey = "";
      this.editPromptInExternalEditor();
      return;
    }
    this.pendingKey = "";

    // Slash-command popup navigation
    if (hasSlashMenu) {
      if (ev.key === "up" || (ev.ctrl && ev.key === "p")) {
        this.slashMenuSelected =
          (this.slashMenuSelected - 1 + slashMatches.length) % slashMatches.length;
        return;
      }
      if (ev.key === "down" || (ev.ctrl && ev.key === "n")) {
        this.slashMenuSelected = (this.slashMenuSelected + 1) % slashMatches.length;
        return;
      }
      if (ev.key === "tab") {
        const chosen = slashMatches[this.slashMenuSelected];
        if (chosen) {
          this.inputBuffer = `${chosen.name} `;
          this.inputCursor = this.inputBuffer.length;
          this.slashMenuSelected = 0;
        }
        return;
      }
    }

    // @file workspace path autocomplete navigation
    const atToken = !hasSlashMenu ? extractActiveAtToken(this.inputBuffer, this.inputCursor) : null;
    const atMatches = atToken ? filterWorkspaceFiles(this.workspaceFiles, atToken.query, 8) : [];
    const hasAtMenu = atMatches.length > 0;
    if (hasAtMenu && atToken) {
      if (ev.key === "up" || (ev.ctrl && ev.key === "p")) {
        this.fileMenuSelected = (this.fileMenuSelected - 1 + atMatches.length) % atMatches.length;
        return;
      }
      if (ev.key === "down" || (ev.ctrl && ev.key === "n")) {
        this.fileMenuSelected = (this.fileMenuSelected + 1) % atMatches.length;
        return;
      }
      if (ev.key === "tab" || (ev.key === "enter" && !ev.shift && !ev.alt)) {
        const chosen = atMatches[this.fileMenuSelected];
        if (chosen) {
          const replacement = `@${chosen} `;
          this.inputBuffer =
            this.inputBuffer.slice(0, atToken.start) +
            replacement +
            this.inputBuffer.slice(this.inputCursor);
          this.inputCursor = atToken.start + replacement.length;
          this.fileMenuSelected = 0;
        }
        return;
      }
    }

    // Tab (outside slash/@file autocomplete) smoothly switches focus back to the chat thread!
    if (ev.key === "tab" && !hasSlashMenu && !hasAtMenu) {
      const hasPendingPerm = this.getSession().turns.some((t) => Boolean(t.pendingPermission));
      this.mode = hasPendingPerm ? "APPROVAL" : "NORMAL";
      this.pendingKey = "";
      this.slashMenuSelected = 0;
      return;
    }
    // PageUp in empty prompt box smoothly switches to chat and scrolls up
    if (ev.key === "pageup" && this.inputBuffer.length === 0) {
      this.mode = "NORMAL";
      this.followMode = false;
      this.scrollTop = Math.max(0, this.scrollTop - Math.max(3, this.lastBodyRange.bodyH - 2));
      this.moveFocus(-Math.max(1, Math.floor((this.height - 4) / 3)));
      return;
    }

    if (ev.key === "enter" && (ev.shift || ev.alt)) {
      this.insertTextAtCursor("\n");
      return;
    }
    if (ev.key === "enter") {
      let prompt = this.inputBuffer.trim();
      if (hasSlashMenu && slashMatches[this.slashMenuSelected]) {
        const chosen = slashMatches[this.slashMenuSelected]!;
        if (prompt !== chosen.name) {
          prompt = chosen.name;
        }
      }
      this.inputBuffer = "";
      this.inputCursor = 0;
      this.slashMenuSelected = 0;
      this.historyIdx = -1;
      this.mode = "NORMAL";
      if (prompt) {
        this.state.promptHistory.push(prompt);
        if (this.state.promptHistory.length > 200) {
          this.state.promptHistory.shift();
        }
        if (this.handleSlashCommandInInsert(prompt)) {
          return;
        }
        if (this.backend) {
          this.followMode = true;
          const sess = this.getSession();
          if (
            this.host &&
            !this.readOnly &&
            this.gitInfo.isRepo &&
            sess.cwd &&
            existsSync(sess.cwd)
          ) {
            const backendRef = this.backend;
            this.statusToast = "Snapshotting working tree...";
            this.renderIfMounted();
            void createGitSnapshot(sess.cwd, sess.sessionID, `pre-${Date.now()}`, "before").then(
              (snap) => {
                if (snap) {
                  this.pendingBeforeSnapshot = { ref: snap.ref, tree: snap.tree };
                }
                if (this.statusToast === "Snapshotting working tree...") {
                  this.statusToast = "";
                }
                backendRef.sendPrompt(prompt);
                this.renderIfMounted();
              },
            );
          } else {
            this.backend.sendPrompt(prompt);
          }
        } else {
          this.statusToast = "Read-only mode (--view): no live backend attached";
        }
      }
      return;
    }

    // Cursor movement & readline-style editing
    if (ev.key === "left") {
      this.inputCursor = Math.max(0, this.inputCursor - 1);
      return;
    }
    if (ev.key === "right") {
      this.inputCursor = Math.min(this.inputBuffer.length, this.inputCursor + 1);
      return;
    }
    if (ev.key === "home" || (ev.ctrl && ev.key === "a")) {
      this.inputCursor = 0;
      return;
    }
    if (ev.key === "end" || (ev.ctrl && ev.key === "e")) {
      this.inputCursor = this.inputBuffer.length;
      return;
    }
    if (ev.ctrl && ev.key === "u") {
      this.inputBuffer = this.inputBuffer.slice(this.inputCursor);
      this.inputCursor = 0;
      this.slashMenuSelected = 0;
      return;
    }
    if (ev.ctrl && ev.key === "w") {
      const before = this.inputBuffer.slice(0, this.inputCursor);
      const trimmed = before.replace(/\S+\s*$/, "");
      this.inputBuffer = trimmed + this.inputBuffer.slice(this.inputCursor);
      this.inputCursor = trimmed.length;
      this.slashMenuSelected = 0;
      return;
    }
    if (ev.key === "backspace") {
      if (this.inputCursor > 0) {
        this.inputBuffer =
          this.inputBuffer.slice(0, this.inputCursor - 1) +
          this.inputBuffer.slice(this.inputCursor);
        this.inputCursor--;
        this.slashMenuSelected = 0;
      }
      return;
    }
    if (ev.key === "delete") {
      if (this.inputCursor < this.inputBuffer.length) {
        this.inputBuffer =
          this.inputBuffer.slice(0, this.inputCursor) +
          this.inputBuffer.slice(this.inputCursor + 1);
        this.slashMenuSelected = 0;
      }
      return;
    }
    if (ev.key === "up") {
      const avail = Math.max(8, this.width - 15);
      const wrapped = wrapPromptBuffer(this.inputBuffer, avail);
      const curPos = findCursorInWrappedPrompt(wrapped, this.inputCursor);
      if (wrapped.length > 1 && curPos.row > 0) {
        const prev = wrapped[curPos.row - 1]!;
        this.inputCursor = Math.min(prev.endOffset, prev.startOffset + curPos.col);
        return;
      }
      if (!this.inputBuffer.includes("\n")) {
        const hist = this.state.promptHistory;
        if (hist.length > 0) {
          this.historyIdx =
            this.historyIdx === -1 ? hist.length - 1 : Math.max(0, this.historyIdx - 1);
          this.inputBuffer = hist[this.historyIdx] ?? "";
          this.inputCursor = this.inputBuffer.length;
        }
      }
      return;
    }
    if (ev.key === "down") {
      const avail = Math.max(8, this.width - 15);
      const wrapped = wrapPromptBuffer(this.inputBuffer, avail);
      const curPos = findCursorInWrappedPrompt(wrapped, this.inputCursor);
      if (wrapped.length > 1 && curPos.row < wrapped.length - 1) {
        const next = wrapped[curPos.row + 1]!;
        this.inputCursor = Math.min(next.endOffset, next.startOffset + curPos.col);
        return;
      }
      if (!this.inputBuffer.includes("\n")) {
        const hist = this.state.promptHistory;
        if (this.historyIdx !== -1) {
          if (this.historyIdx + 1 >= hist.length) {
            this.historyIdx = -1;
            this.inputBuffer = "";
          } else {
            this.historyIdx++;
            this.inputBuffer = hist[this.historyIdx] ?? "";
          }
          this.inputCursor = this.inputBuffer.length;
        }
      }
      return;
    }
    if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
      this.insertTextAtCursor(ev.key);
    }
  }

  private insertTextAtCursor(text: string): void {
    const clean = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const pos = Math.max(0, Math.min(this.inputCursor, this.inputBuffer.length));
    this.inputBuffer = this.inputBuffer.slice(0, pos) + clean + this.inputBuffer.slice(pos);
    this.inputCursor = pos + clean.length;
    this.slashMenuSelected = 0;
  }

  private handleSlashCommandInInsert(prompt: string): boolean {
    if (!prompt.startsWith("/")) return false;
    const parts = prompt.slice(1).trim().split(/\s+/);
    const cmd = (parts[0] ?? "").toLowerCase();
    const arg = parts.slice(1).join(" ").trim();
    if (!cmd) return false;

    // Explicit exit commands (/q, /exit, /quit) exit thryd cleanly without spending tokens
    if (cmd === "q" || cmd === "exit" || cmd === "quit") {
      this.stop();
      return true;
    }

    // Dedicated /thryd-* namespace never collides with native CLI /help, /clear, /compact, etc.
    const thrydCommandMap: Record<string, string> = {
      "thryd-help": "help",
      "thryd-journey": "journey",
      "thryd-insights": "insights",
      "thryd-prefs": "prefs",
      "thryd-preferences": "prefs",
      "thryd-audit": "audit",
      "thryd-gsearch": arg ? `gsearch ${arg}` : "gsearch",
      "thryd-handoff": "handoff",
      "thryd-pr": "pr",
      "thryd-update": "update",
      "thryd-peek": arg ? `peek ${arg}` : "peek",
      "thryd-highlights": "highlights",
      "thryd-mode": arg ? `mode ${arg}` : "mode",
      "thryd-theme": arg ? `theme ${arg}` : "theme",
      "thryd-sessions": "sessions",
      "thryd-resume": arg ? `resume ${arg}` : "sessions",
      "thryd-export": arg ? `w ${arg}` : `w thryd-${this.getSession().sessionID}.md`,
      "thryd-filter": arg ? `filter ${arg}` : "filter",
      "thryd-marks": "marks",
      "thryd-files": "copen",
      "thryd-gc": "gc",
      "thryd-quit": "q",
    };

    if (cmd in thrydCommandMap) {
      this.executeCommand(thrydCommandMap[cmd]!);
      return true;
    }

    const hostInteractiveOnly = new Set([
      "plugin",
      "plugins",
      "login",
      "logout",
      "config",
      "mcp",
      "permissions",
      "hooks",
      "vim",
    ]);
    if (hostInteractiveOnly.has(cmd)) {
      if (!this.openNativeCli(`/${cmd}`)) {
        const backend = this.getSession().backend;
        this.statusToast = `Run '${backend}' directly once for /${cmd} — thryd never handles auth/host setup`;
      }
      return true;
    }

    // All native CLI /commands (e.g. /help, /compact, /clear, /review, skills) pass straight through!
    return false;
  }

  private handleCommandKey(ev: KeyEvent): void {
    if (ev.key === "escape") {
      this.mode = "NORMAL";
      this.commandBuffer = "";
      return;
    }
    if (ev.key === "backspace") {
      this.commandBuffer = this.commandBuffer.slice(0, -1);
      return;
    }
    if (ev.key === "tab") {
      const prefix = this.commandBuffer.trim();
      const match = COMMANDS.find((c) => c.startsWith(prefix));
      if (match) this.commandBuffer = `${match} `;
      return;
    }
    if (ev.key === "enter") {
      const cmd = this.commandBuffer.trim();
      this.commandBuffer = "";
      this.mode = "NORMAL";
      this.executeCommand(cmd);
      return;
    }
    if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
      this.commandBuffer += ev.key;
    }
  }

  private handleSearchKey(ev: KeyEvent): void {
    if (ev.key === "escape") {
      this.mode = "NORMAL";
      this.searchBuffer = "";
      return;
    }
    if (this.searchBuffer.length === 0 && ev.key === "left") {
      this.cycleTopMenu("search", -1);
      return;
    }
    if (this.searchBuffer.length === 0 && ev.key === "right") {
      this.cycleTopMenu("search", 1);
      return;
    }
    if (ev.key === "backspace") {
      this.searchBuffer = this.searchBuffer.slice(0, -1);
      return;
    }
    if (ev.key === "enter") {
      const query = this.searchBuffer;
      this.searchBuffer = "";
      this.mode = "NORMAL";
      if (!this.searchBackward && query.trim() === "q") {
        // Explicit `/q` + Enter in view (NORMAL) mode exits cleanly without accidental single-key quit
        this.stop();
        return;
      }
      if (!query && this.searchBackward) {
        // `?` on an empty search line opens Help overlay (per thryd.md)
        this.helpOpen = true;
        return;
      }
      this.runSearch(query, this.searchBackward);
      return;
    }
    if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
      this.searchBuffer += ev.key;
    }
  }

  private handlePipeKey(ev: KeyEvent): void {
    if (ev.key === "escape") {
      this.mode = "NORMAL";
      this.pipeBuffer = "";
      return;
    }
    if (ev.key === "backspace") {
      this.pipeBuffer = this.pipeBuffer.slice(0, -1);
      return;
    }
    if (ev.key === "enter") {
      const cmd = this.pipeBuffer.trim();
      this.pipeBuffer = "";
      this.mode = "NORMAL";
      if (cmd) this.runPipeCommand(cmd);
      return;
    }
    if (ev.key.length === 1 && !ev.ctrl && !ev.alt) {
      this.pipeBuffer += ev.key;
    }
  }

  private handleNormalKey(ev: KeyEvent): void {
    if (ev.key === "escape" && this.selection) {
      this.selection = null;
      return;
    }
    // Handle multi-key prefixes: g..., z..., m{a-z}, '{a-z}
    if (this.pendingKey === "g") {
      this.pendingKey = "";
      if (ev.key === "g") {
        this.jumpToTurn(0);
        this.scrollTop = 0;
      }
      return;
    }
    if (this.pendingKey === "]" || this.pendingKey === "[") {
      const dir: 1 | -1 = this.pendingKey === "]" ? 1 : -1;
      this.pendingKey = "";
      this.followMode = false;
      if (ev.key === "h") {
        this.jumpHighlight(dir);
      } else if (ev.key === "]" || ev.key === "[" || ev.key === "t") {
        this.jumpRelativeTurn(dir);
      }
      return;
    }
    if (this.pendingKey === "z") {
      this.pendingKey = "";
      if (ev.key === "a") {
        this.activateFocused();
      } else if (ev.key === "M") {
        for (const t of this.getSession().turns) {
          this.collapsedTurns.add(t.id);
          this.manuallyExpandedTurnIDs.delete(t.id);
          this.manuallyCollapsedTurnIDs.add(t.id);
        }
      } else if (ev.key === "R") {
        this.collapsedTurns.clear();
        this.collapsedReplies.clear();
        this.manuallyCollapsedTurnIDs.clear();
        for (const t of this.getSession().turns) {
          this.manuallyExpandedTurnIDs.add(t.id);
        }
      }
      return;
    }
    if (this.pendingKey === "m") {
      this.pendingKey = "";
      if (/^[a-z]$/.test(ev.key)) {
        const target = this.cachedLayout.focusTargets[this.focusedIdx];
        if (target) {
          const sid = this.getSession().sessionID;
          this.state.marksBySession[sid] ??= {};
          this.state.marksBySession[sid]![ev.key] = {
            turnIndex: target.turnIndex,
            turnID: target.turnID,
            stepID: target.stepID,
          };
          saveState(this.state);
          this.statusToast = `Mark '${ev.key}' set`;
        }
      }
      return;
    }
    if (this.pendingKey === "'") {
      this.pendingKey = "";
      if (/^[a-z]$/.test(ev.key)) {
        const sid = this.getSession().sessionID;
        const mark = this.state.marksBySession[sid]?.[ev.key];
        if (mark) {
          this.jumpToTurn(mark.turnIndex, mark.stepID);
        } else {
          this.statusToast = `Mark '${ev.key}' not set`;
        }
      }
      return;
    }

    // Numeric count prefix {count}j / {count}k
    if (!ev.ctrl && !ev.alt && /^[1-9]$/.test(ev.key) && this.countPrefix === "") {
      this.countPrefix = ev.key;
      return;
    }
    if (!ev.ctrl && !ev.alt && /^[0-9]$/.test(ev.key) && this.countPrefix !== "") {
      this.countPrefix += ev.key;
      return;
    }
    const count = this.countPrefix ? Number.parseInt(this.countPrefix, 10) : 1;
    this.countPrefix = "";

    // Ctrl shortcuts
    if (ev.ctrl && ev.key === "d") {
      this.followMode = false;
      this.moveFocus(Math.max(1, Math.floor((this.height - 4) / 4)));
      return;
    }
    if (ev.ctrl && ev.key === "u") {
      this.followMode = false;
      this.moveFocus(-Math.max(1, Math.floor((this.height - 4) / 4)));
      return;
    }
    if (ev.ctrl && ev.key === "p") {
      this.picker = { kind: "turns", query: "", selected: 0 };
      return;
    }
    if (ev.ctrl && ev.key === "g") {
      this.openQuickfix();
      return;
    }
    if (ev.ctrl && ev.key === "e") {
      this.executeCommand(`w thryd-${this.getSession().sessionID}.md`);
      return;
    }

    // Tab in NORMAL mode jumps cleanly into the prompt box (mirroring Tab in INSERT -> chat!)
    if (ev.key === "tab" && !ev.ctrl && !ev.alt) {
      if (!this.readOnly && this.backend) {
        this.mode = "INSERT";
      } else {
        this.jumpRelativeTurn(1);
      }
      return;
    }
    // Ctrl+Up / Ctrl+Down quick-jump between turns/sections
    if (ev.ctrl && ev.key === "up") {
      this.followMode = false;
      this.jumpRelativeTurn(-1);
      return;
    }
    if (ev.ctrl && ev.key === "down") {
      this.followMode = false;
      this.jumpRelativeTurn(1);
      return;
    }

    // Remappable toggle key
    const toggleKey = this.getKeyBinding("toggle", "enter");
    if (ev.key === toggleKey || ev.key === "enter" || ev.key === " ") {
      this.activateFocused();
      return;
    }

    switch (ev.key) {
      case "j":
      case "down":
        this.followMode = false;
        this.moveFocus(count);
        break;
      case "k":
      case "up":
        this.followMode = false;
        this.moveFocus(-count);
        break;
      case "right":
      case "l":
        this.followMode = false;
        this.expandFocused();
        break;
      case "left":
      case "h":
        this.followMode = false;
        this.collapseFocused();
        break;
      case "J":
        this.followMode = false;
        this.jumpRelativeTurn(1);
        break;
      case "K":
        this.followMode = false;
        this.jumpRelativeTurn(-1);
        break;
      case "]":
        this.pendingKey = "]";
        break;
      case "[":
        this.pendingKey = "[";
        break;
      case "g":
        this.pendingKey = "g";
        break;
      case "G":
        this.followMode = true;
        this.hasNewActivity = false;
        this.focusedIdx = Math.max(0, this.cachedLayout.focusTargets.length - 1);
        break;
      case "z":
        this.pendingKey = "z";
        break;
      case "m":
        this.pendingKey = "m";
        break;
      case "'":
        this.pendingKey = "'";
        break;
      case "/":
        this.mode = "SEARCH";
        this.searchBackward = false;
        this.searchBuffer = "";
        break;
      case "?":
        this.mode = "SEARCH";
        this.searchBackward = true;
        this.searchBuffer = "";
        break;
      case "f1":
        this.helpOpen = true;
        break;
      case "n":
        this.jumpSearchHit(1);
        break;
      case "N":
        this.jumpSearchHit(-1);
        break;
      case "*":
        this.searchWordUnderCursor();
        break;
      case ":":
        this.mode = "COMMAND";
        this.commandBuffer = "";
        break;
      case "i":
      case "a":
        if (this.readOnly) {
          this.statusToast = "Read-only viewer (--view)";
        } else {
          this.mode = "INSERT";
        }
        break;
      case "d":
        this.openTurnDiffDrawer();
        break;
      case "p":
        this.openFilePeek();
        break;
      case "r":
        this.openAudit();
        break;
      case "u":
        this.promptUndoTurn();
        break;
      case "y":
        this.yankFocused(false);
        break;
      case "Y":
        this.yankFocused(true);
        break;
      case "|":
        this.mode = "PIPE";
        this.pipeBuffer = "";
        break;
      case "pageup":
        this.followMode = false;
        this.scrollTop = Math.max(0, this.scrollTop - Math.max(3, this.lastBodyRange.bodyH - 2));
        this.moveFocus(-Math.max(1, Math.floor((this.height - 4) / 3)));
        break;
      case "pagedown":
        this.followMode = false;
        this.scrollTop = Math.min(
          this.lastBodyRange.maxScroll,
          this.scrollTop + Math.max(3, this.lastBodyRange.bodyH - 2),
        );
        this.moveFocus(Math.max(1, Math.floor((this.height - 4) / 3)));
        break;
      case "q":
        if (this.readOnly) {
          this.stop();
        } else {
          this.statusToast = "To exit live session: type /q, /exit, :q, Ctrl+D, or click Quit";
        }
        break;
    }
  }

  private moveFocus(delta: number): void {
    const len = this.cachedLayout.focusTargets.length;
    if (len === 0) return;
    this.focusedIdx = Math.max(0, Math.min(len - 1, this.focusedIdx + delta));
  }

  private jumpRelativeTurn(dir: 1 | -1): void {
    const targets = this.cachedLayout.focusTargets;
    if (targets.length === 0) return;
    const curTurn = targets[this.focusedIdx]?.turnIndex ?? 0;
    const targetTurn = curTurn + dir;
    const nextIdx = targets.findIndex((t) => t.kind === "turn" && t.turnIndex === targetTurn);
    if (nextIdx !== -1) {
      this.focusedIdx = nextIdx;
    }
  }

  private jumpToTurn(turnIndex: number, stepID?: string): void {
    this.followMode = false;
    const allVisible = this.getVisibleTurns();
    const windowSize = Math.max(30, this.height);
    const turns =
      allVisible.length > windowSize * 2
        ? allVisible.slice(
            Math.max(0, turnIndex - Math.floor(windowSize / 2)),
            turnIndex + windowSize,
          )
        : allVisible;
    this.cachedLayout = buildThreadLayout({
      session: this.getSession(),
      turns,
      width: this.width,
      theme: this.theme,
      glyphs: this.glyphs,
      collapsedTurns: this.collapsedTurns,
      expandedSteps: this.expandedSteps,
      showLineNumbers: this.config.ui.show_line_numbers,
      spinnerFrame: this.spinnerFrame,
      nowMs: this.fixedNowMs,
    });
    const idx = this.cachedLayout.focusTargets.findIndex(
      (f) => f.turnIndex === turnIndex && (stepID ? f.stepID === stepID : f.kind === "turn"),
    );
    if (idx !== -1) {
      this.focusedIdx = idx;
    }
  }

  private activateFocused(): void {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    if (!target) return;
    const turn = this.getSession().turns[target.turnIndex];
    if (!turn) return;

    if (target.kind === "reply") {
      if (this.collapsedReplies.has(turn.id)) {
        this.collapsedReplies.delete(turn.id);
      } else if (turn.reply) {
        this.collapsedReplies.add(turn.id);
      }
      return;
    }

    if (target.kind === "subthread" || target.kind === "turn") {
      if (target.kind === "turn" && turn.steps.length === 0 && turn.reply) {
        if (this.collapsedReplies.has(turn.id)) {
          this.collapsedReplies.delete(turn.id);
        } else {
          this.collapsedReplies.add(turn.id);
        }
        return;
      }
      if (this.collapsedTurns.has(turn.id)) {
        this.collapsedTurns.delete(turn.id);
        this.manuallyExpandedTurnIDs.add(turn.id);
        this.manuallyCollapsedTurnIDs.delete(turn.id);
      } else {
        this.collapsedTurns.add(turn.id);
        this.manuallyExpandedTurnIDs.delete(turn.id);
        this.manuallyCollapsedTurnIDs.add(turn.id);
      }
      return;
    }

    if ((target.kind === "step" || target.kind === "pinned") && target.stepID) {
      const step = findStepById(turn.steps, target.stepID);
      if (!step) return;
      if (target.kind === "pinned") {
        // Enter on a pinned badge opens its full stdout/diff drawer
        this.drawer = {
          title: step.title,
          lines: formatStepDetailLines(step, this.theme),
          scroll: 0,
        };
      } else if (this.expandedSteps.has(step.id)) {
        this.expandedSteps.delete(step.id);
      } else {
        this.expandedSteps.add(step.id);
      }
    }
  }

  private expandFocused(): void {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    if (!target) return;
    const turn = this.getSession().turns[target.turnIndex];
    if (!turn) return;

    if (target.kind === "reply") {
      this.collapsedReplies.delete(turn.id);
      return;
    }

    if (target.kind === "subthread" || target.kind === "turn") {
      if (target.kind === "turn") {
        this.collapsedReplies.delete(turn.id);
      }
      if (this.collapsedTurns.has(turn.id)) {
        this.collapsedTurns.delete(turn.id);
        this.manuallyExpandedTurnIDs.add(turn.id);
        this.manuallyCollapsedTurnIDs.delete(turn.id);
      }
      return;
    }

    if ((target.kind === "step" || target.kind === "pinned") && target.stepID) {
      const step = findStepById(turn.steps, target.stepID);
      if (!step) return;
      if (target.kind === "pinned") {
        this.drawer = {
          title: step.title,
          lines: formatStepDetailLines(step, this.theme),
          scroll: 0,
        };
      } else {
        this.expandedSteps.add(step.id);
      }
    }
  }

  private collapseFocused(): void {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    if (!target) return;
    const turn = this.getSession().turns[target.turnIndex];
    if (!turn) return;

    if (target.kind === "step" && target.stepID) {
      if (this.expandedSteps.has(target.stepID)) {
        this.expandedSteps.delete(target.stepID);
        return;
      }
      // Collapse parent stage and move focus to its [+] subthread bar
      this.collapsedTurns.add(turn.id);
      this.manuallyExpandedTurnIDs.delete(turn.id);
      this.manuallyCollapsedTurnIDs.add(turn.id);
      const subIdx = this.cachedLayout.focusTargets.findIndex(
        (f) => f.turnIndex === target.turnIndex && f.kind === "subthread",
      );
      if (subIdx !== -1) this.focusedIdx = subIdx;
      return;
    }

    if (target.kind === "reply") {
      if (turn.reply) this.collapsedReplies.add(turn.id);
      return;
    }

    if (target.kind === "subthread" || target.kind === "turn") {
      if (
        target.kind === "turn" &&
        turn.reply &&
        (turn.steps.length === 0 || this.collapsedTurns.has(turn.id))
      ) {
        this.collapsedReplies.add(turn.id);
      }
      this.collapsedTurns.add(turn.id);
      this.manuallyExpandedTurnIDs.delete(turn.id);
      this.manuallyCollapsedTurnIDs.add(turn.id);
    }
  }

  private jumpHighlight(dir: 1 | -1): void {
    const visibleTurns = this.getVisibleTurns();
    const allHighlights: Array<{ turnIndex: number; turn: ThreadTurn; step: StepNode }> = [];
    for (let ti = 0; ti < visibleTurns.length; ti++) {
      const turn = visibleTurns[ti]!;
      if (!this.highlightedTurns.has(turn.id)) {
        applyHighlightsToTurn(turn, this.config.highlights);
        this.highlightedTurns.add(turn.id);
      }
      for (const step of getHighlightedSteps(turn)) {
        allHighlights.push({ turnIndex: ti, turn, step });
      }
    }

    if (allHighlights.length === 0) {
      this.statusToast = "No highlighted steps";
      return;
    }

    if (this.activeHighlightIdx < 0) {
      this.activeHighlightIdx = dir === 1 ? 0 : allHighlights.length - 1;
    } else {
      this.activeHighlightIdx =
        (this.activeHighlightIdx + dir + allHighlights.length) % allHighlights.length;
    }

    const hit = allHighlights[this.activeHighlightIdx]!;
    if (!hit.step.pinned && this.collapsedTurns.has(hit.turn.id)) {
      this.collapsedTurns.delete(hit.turn.id);
      this.autoExpandedTurnIDs.add(hit.turn.id);
    }
    this.jumpToTurn(hit.turnIndex, hit.step.id);
    const ruleLabel = hit.step.highlights[0]?.ruleName ?? hit.step.title;
    this.statusToast = `Highlight ${this.activeHighlightIdx + 1}/${allHighlights.length}: ${ruleLabel}`;
  }

  private runSearch(query: string, backward: boolean): void {
    const trimmed = query.trim();
    if (!trimmed) {
      this.activeSearchQuery = "";
      this.searchHits = [];
      this.activeHitIdx = -1;
      return;
    }
    this.activeSearchQuery = trimmed;
    this.searchHits = searchTurns(this.getVisibleTurns(), trimmed, { isRegex: true });
    if (this.searchHits.length === 0) {
      this.activeHitIdx = -1;
      this.statusToast = `Pattern not found: ${trimmed}`;
      return;
    }
    this.activeHitIdx = backward ? this.searchHits.length - 1 : 0;
    this.focusSearchHit(this.searchHits[this.activeHitIdx]!);
  }

  private jumpSearchHit(dir: 1 | -1): void {
    if (this.searchHits.length === 0) {
      this.statusToast = "No active search";
      return;
    }
    this.activeHitIdx = (this.activeHitIdx + dir + this.searchHits.length) % this.searchHits.length;
    this.focusSearchHit(this.searchHits[this.activeHitIdx]!);
  }

  private focusSearchHit(hit: SearchHit): void {
    // Re-collapse previously auto-expanded turns that weren't manually expanded
    for (const prevID of this.autoExpandedTurnIDs) {
      if (prevID !== hit.turnID && !this.manuallyExpandedTurnIDs.has(prevID) && !this.keepOpen) {
        this.collapsedTurns.add(prevID);
      }
    }
    this.autoExpandedTurnIDs.clear();

    if (hit.target === "step") {
      if (this.collapsedTurns.has(hit.turnID)) {
        this.collapsedTurns.delete(hit.turnID);
        this.autoExpandedTurnIDs.add(hit.turnID);
      }
      if (hit.stepID) {
        this.expandedSteps.add(hit.stepID);
      }
    }

    this.jumpToTurn(hit.turnIndex, hit.stepID);
    this.statusToast = `Match ${this.activeHitIdx + 1}/${this.searchHits.length}`;
  }

  private searchWordUnderCursor(): void {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    const row = target ? this.cachedLayout.rows[target.rowIndex] : undefined;
    const text = row?.rawText ?? "";
    const match = text.match(/[A-Za-z0-9_./-]{3,}/);
    if (match?.[0]) {
      this.runSearch(match[0], false);
    }
  }

  private openQuickfix(): void {
    this.quickfixEntries = buildQuickfixList(this.getSession().turns);
    this.quickfixSelected = 0;
    this.quickfixOpen = true;
  }

  private openTurnDiffDrawer(): void {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    const turn = target ? this.getSession().turns[target.turnIndex] : undefined;
    if (!turn) return;
    if (!this.gitInfo.isRepo) {
      this.statusToast = "Git diff unavailable outside a git repository";
      return;
    }
    if (!turn.gitSnapshot?.beforeTree || !turn.gitSnapshot?.afterTree) {
      this.statusToast = `No git snapshot recorded for Turn ${turn.index + 1}`;
      return;
    }
    void getTreeDiff(
      this.getSession().cwd,
      turn.gitSnapshot.beforeTree,
      turn.gitSnapshot.afterTree,
    ).then((diff) => {
      this.drawer = {
        title: `Net Git Diff — Turn ${turn.index + 1}`,
        lines: colorizeDiffLines(diff, this.theme),
        scroll: 0,
      };
      this.renderIfMounted();
    });
  }

  private promptUndoTurn(): void {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    const turn = target ? this.getSession().turns[target.turnIndex] : undefined;
    if (!turn) return;
    if (!this.gitInfo.isRepo) {
      this.statusToast = "Git undo unavailable outside a git repository";
      return;
    }
    if (turn.status === "running" || this.getSession().turns.some((t) => t.status === "running")) {
      this.statusToast = "Wait for the active turn to finish before undoing";
      return;
    }
    if (!turn.gitSnapshot?.beforeTree || !turn.gitSnapshot?.afterTree) {
      this.statusToast = `No git snapshot recorded for Turn ${turn.index + 1}`;
      return;
    }
    const beforeTree = turn.gitSnapshot.beforeTree;
    const afterTree = turn.gitSnapshot.afterTree;
    void getChangedFiles(this.getSession().cwd, beforeTree, afterTree).then((files) => {
      if (files.length === 0) {
        this.statusToast = `Turn ${turn.index + 1} made no file changes`;
      } else {
        this.undoConfirm = {
          turnIndex: turn.index,
          turnID: turn.id,
          files,
          beforeTree,
          afterTree,
        };
      }
      this.renderIfMounted();
    });
  }

  private getFocusedText(fullTurnMarkdown: boolean): string {
    const target = this.cachedLayout.focusTargets[this.focusedIdx];
    const turn = target ? this.getSession().turns[target.turnIndex] : undefined;
    if (!turn) return "";
    if (fullTurnMarkdown) {
      return exportMarkdown(this.getSession(), { turns: [turn] });
    }
    if ((target?.kind === "step" || target?.kind === "pinned") && target.stepID) {
      const step = findStepById(turn.steps, target.stepID);
      return step ? step.output || step.title : "";
    }
    return turn.reply || turn.prompt;
  }

  private yankFocused(fullTurn: boolean): void {
    if (!fullTurn && this.selection) {
      const selected = this.extractSelectedText(this.selection);
      if (selected) {
        copyToClipboard(selected);
        this.statusToast = `✓ Copied ${selected.length} char(s) to clipboard`;
        return;
      }
    }
    const text = this.getFocusedText(fullTurn);
    if (!text) return;
    copyToClipboard(text);
    this.statusToast = fullTurn
      ? `✓ Copied turn as Markdown (${text.length} chars)`
      : `✓ Copied ${text.length} chars to clipboard`;
  }

  private runPipeCommand(cmd: string): void {
    const input = this.getFocusedText(false);
    try {
      const stdout = execSync(cmd, {
        input,
        encoding: "utf8",
        cwd: this.getSession().cwd,
        timeout: 15_000,
        maxBuffer: 5 * 1024 * 1024,
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.drawer = {
        title: `Pipe: | ${cmd}`,
        lines: stdout.split(/\r?\n/).map((text) => ({ text, fg: this.theme.fg })),
        scroll: 0,
      };
    } catch (err) {
      const errObj = err as { stderr?: string | Buffer; message?: string };
      const stderrText = errObj.stderr ? String(errObj.stderr).trim() : "";
      const msg = stderrText || (err instanceof Error ? err.message : String(err));
      this.drawer = {
        title: `Pipe Error: | ${cmd}`,
        lines: msg.split(/\r?\n/).map((text) => ({ text, fg: this.theme.error })),
        scroll: 0,
      };
    }
  }

  private editPromptInExternalEditor(): void {
    const editorRaw =
      process.env.VISUAL || process.env.EDITOR || (process.platform === "win32" ? "notepad" : "vi");
    const parsed = parseCommandString(editorRaw);
    const resolved = resolveExecutable(parsed.cmd || "vi");
    const dir = mkdtempSync(join(tmpdir(), "thryd-edit-"));
    const file = join(dir, "prompt.md");
    writeFileSync(file, this.inputBuffer, "utf8");
    const run = (): void => {
      spawnSync(resolved.command, [...resolved.prefixArgs, ...parsed.baseArgs, file], {
        stdio: "inherit",
        shell: false,
      });
    };
    if (this.host) {
      this.host.suspendForExternal(run);
    } else {
      run();
    }
    try {
      this.inputBuffer = readFileSync(file, "utf8").trimEnd();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  private openInEditor(filePath: string, line?: number): void {
    const editorRaw =
      process.env.VISUAL || process.env.EDITOR || (process.platform === "win32" ? "notepad" : "vi");
    const parsed = parseCommandString(editorRaw);
    const baseName = (parsed.cmd.split(/[\\/]/).pop() ?? "").toLowerCase().replace(/\.exe$/i, "");
    const safePath = resolve(this.getSession().cwd || process.cwd(), filePath);
    const resolved = resolveExecutable(parsed.cmd || "vi");
    const args = [...resolved.prefixArgs, ...parsed.baseArgs];
    const usesDoubleDash =
      baseName === "vi" ||
      baseName === "vim" ||
      baseName === "nvim" ||
      baseName === "nano" ||
      baseName === "emacs" ||
      baseName === "hx" ||
      baseName === "helix";
    if (line && line > 0) {
      if (baseName === "code" || baseName === "code-insiders" || baseName === "cursor") {
        args.push("--goto", `${safePath}:${line}`);
      } else if (usesDoubleDash) {
        args.push(`+${line}`, "--", safePath);
      } else {
        args.push(safePath);
      }
    } else if (usesDoubleDash) {
      args.push("--", safePath);
    } else {
      args.push(safePath);
    }
    const run = (): void => {
      spawnSync(resolved.command, args, {
        stdio: "inherit",
        cwd: this.getSession().cwd,
        shell: false,
      });
    };
    if (this.host) {
      this.host.suspendForExternal(run);
    } else {
      run();
    }
  }

  /** Confine transcript-supplied file paths to the active workspace before opening $EDITOR. */
  private openWorkspaceFileInEditor(rawPath: string, line?: number): void {
    const workspaceRoot = resolve(this.getSession().cwd || process.cwd());
    const fullPath = resolve(workspaceRoot, rawPath);
    try {
      const realRoot = existsSync(workspaceRoot) ? realpathSync(workspaceRoot) : workspaceRoot;
      const realTarget = existsSync(fullPath) ? realpathSync(fullPath) : fullPath;
      const rel = relative(realRoot, realTarget);
      if (rel.startsWith("..") || isAbsolute(rel)) {
        this.statusToast = `Editor launch blocked outside workspace: ${rawPath}`;
        return;
      }
      this.openInEditor(realTarget, line);
    } catch {
      this.statusToast = `Editor launch blocked: cannot verify workspace boundary for ${rawPath}`;
    }
  }

  private loadSession(sess: ThreadSession): void {
    this.grouper = new TurnGrouper({
      sessionID: sess.sessionID,
      backend: sess.backend,
      model: sess.model,
      cwd: sess.cwd,
    });
    const target = this.grouper.getSession();
    target.turns = sess.turns;
    target.totalUsage = sess.totalUsage;
    target.totalCostUSD = sess.totalCostUSD;
    this.collapsedTurns.clear();
    this.collapsedReplies.clear();
    this.expandedSteps.clear();
    this.liveSlashCommands = [];
    this.refreshSlashCatalog();
    this.initCollapseState();
  }

  /**
   * Incrementally refresh the displayed session in `--watch` live sidecar mode
   * while preserving manual expand/collapse choices, scroll position, and open overlays.
   */
  updateWatchedSession(sess: ThreadSession): void {
    const target = this.grouper.getSession();
    // Reset stale tracking sets if the watched file rotated to a brand-new session ID
    if (sess.sessionID && sess.sessionID !== target.sessionID) {
      target.sessionID = sess.sessionID;
      target.cwd = sess.cwd || target.cwd;
      this.watchedCompletedTurnIds.clear();
      this.collapsedTurns.clear();
      this.seenLoopKeys.clear();
    }
    const prevTurnIds = new Set(target.turns.map((t) => t.id));
    target.turns = sess.turns;
    target.totalUsage = sess.totalUsage;
    target.totalCostUSD = sess.totalCostUSD;
    target.model = sess.model || target.model;
    applyHighlights(target, this.config.highlights);

    for (const turn of target.turns) {
      const isNewlySeen = !prevTurnIds.has(turn.id);
      const justFinished = turn.status !== "running" && !this.watchedCompletedTurnIds.has(turn.id);
      if (!isNewlySeen && !justFinished) continue;

      if (turn.status !== "running") {
        this.watchedCompletedTurnIds.add(turn.id);
      }
      if (
        !this.keepOpen &&
        turn.status !== "running" &&
        !this.manuallyExpandedTurnIDs.has(turn.id) &&
        !shouldAutoExpandTurn(turn)
      ) {
        this.collapsedTurns.add(turn.id);
      } else if (shouldAutoExpandTurn(turn) && !this.manuallyCollapsedTurnIDs.has(turn.id)) {
        this.collapsedTurns.delete(turn.id);
      }
      if (justFinished && turn.steps.some((s) => s.highlights.some((h) => h.bell))) {
        sendNotification(`thryd watch alert on Turn #${turn.index + 1}`);
      }
    }

    const loops = detectSessionLoops(target);
    for (const alert of loops) {
      const key = `${alert.kind}:${alert.target ?? ""}`;
      if (!this.seenLoopKeys.has(key)) {
        this.seenLoopKeys.add(key);
        this.statusToast = `⚠ ${alert.summary} (Alt+I: Insights)`;
        break;
      }
    }
    if (!this.followMode) {
      this.hasNewActivity = true;
    }
    this.renderIfMounted();
  }

  /** Execute a `:` command-line command. Public for testing. */
  executeCommand(rawCmd: string): void {
    const parts = rawCmd.trim().split(/\s+/);
    const cmd = parts[0] ?? "";
    const arg = parts.slice(1).join(" ");

    switch (cmd) {
      case "q":
      case "quit":
        this.stop();
        break;
      case "filter":
        this.filterQuery = arg;
        this.focusedIdx = 0;
        this.scrollTop = 0;
        this.statusToast = arg ? `Filter: ${arg}` : "Filter cleared";
        break;
      case "marks":
        this.marksOpen = true;
        break;
      case "copen":
        this.openQuickfix();
        break;
      case "diff":
        this.openTurnDiffDrawer();
        break;
      case "undo":
        this.promptUndoTurn();
        break;
      case "sessions":
        this.picker = { kind: "sessions", query: "", selected: 0 };
        break;
      case "theme":
        if (arg && THEMES[arg]) {
          this.theme = resolveTheme(arg, this.noColor);
          this.config.ui.theme = arg;
          try {
            saveConfig(this.config, this.configPath);
          } catch {
            // ignore in read-only environments
          }
          this.statusToast = `Theme: ${arg} (saved)`;
        } else {
          this.statusToast = `Available themes: ${Object.keys(THEMES).join(", ")}`;
        }
        break;
      case "set":
        if (arg === "keepopen") {
          this.keepOpen = true;
          this.statusToast = "keepopen enabled";
        } else if (arg === "nokeepopen") {
          this.keepOpen = false;
          this.statusToast = "keepopen disabled";
        }
        break;
      case "edit":
        this.editPromptInExternalEditor();
        break;
      case "gc":
        void gcGitSnapshots(this.getSession().cwd, this.config.git.snapshot_max_age_days).then(
          (n) => {
            this.statusToast = `Pruned ${n} thryd git snapshot ref(s)`;
            this.renderIfMounted();
          },
        );
        break;
      case "w": {
        if (!arg) {
          this.statusToast = "Usage: :w <file.md|file.html>";
          break;
        }
        const turns = this.getVisibleTurns();
        const session = this.getSession();
        const content = arg.endsWith(".html")
          ? exportHtml(session, { turns, redactPatterns: this.config.redact.patterns })
          : exportMarkdown(session, { turns, redactPatterns: this.config.redact.patterns });
        writeFileSync(arg, content, "utf8");
        this.statusToast = `Exported ${turns.length} turn(s) to ${arg}`;
        break;
      }
      case "journey":
        this.openJourney();
        break;
      case "insights":
        this.openInsights();
        break;
      case "prefs":
      case "preferences":
        this.openPreferences();
        break;
      case "peek":
        this.openFilePeek(arg || undefined);
        break;
      case "audit":
        this.openAudit();
        break;
      case "gsearch":
      case "globalsearch":
        this.openGlobalSearch(arg);
        break;
      case "update":
      case "check-update":
        this.checkUpdatesNow();
        break;
      case "handoff":
        this.triggerContextHandoff();
        break;
      case "pr":
        this.copyPrDescription();
        break;
      case "highlights":
        this.highlightsOpen = true;
        this.highlightForm = null;
        break;
      case "mode":
        if (arg) {
          this.permissionMode = arg;
          if (this.backend?.setPermissionMode) {
            this.backend.setPermissionMode(arg);
            this.statusToast = `Permission mode -> ${arg}`;
          } else {
            this.statusToast = `Restart with --permission-mode ${arg}`;
          }
        } else {
          this.openTopMenu("mode");
        }
        break;
      case "help":
        this.helpOpen = true;
        break;
      default:
        if (cmd) this.statusToast = `Unknown command: :${cmd}`;
    }
  }
}
