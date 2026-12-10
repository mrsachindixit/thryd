import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { BackendName } from "@thryd/core";

export interface SlashCommandItem {
  /** Leading-slash command name, e.g. `/compact` or `/thryd-help`. */
  name: string;
  /** Origin tag shown in the popup: `claude` | `agy` | `pi` | `opencode` | `skill` | `thryd`. */
  source: string;
  description: string;
  /** If set, executing this command runs the corresponding local `thryd` `:` command. */
  thrydCommand?: string;
  /** If true, requires host interactive TTY (e.g. `/login`) and cannot run headless. */
  hostInteractiveOnly?: boolean;
}

export const THRYD_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    name: "/thryd-help",
    source: "thryd",
    description: "Show thryd visual controls & keyboard shortcuts",
    thrydCommand: "help",
  },
  {
    name: "/thryd-highlights",
    source: "thryd",
    description: "Manage custom ★ watchlist highlights (add/delete rules live)",
    thrydCommand: "highlights",
  },
  {
    name: "/thryd-mode",
    source: "thryd",
    description: "Switch permission mode (default | acceptEdits | plan | auto)",
    thrydCommand: "mode",
  },
  {
    name: "/thryd-theme",
    source: "thryd",
    description: "Switch thryd theme (catppuccin-mocha | nord | high-contrast | ansi-16)",
    thrydCommand: "theme",
  },
  {
    name: "/thryd-sessions",
    source: "thryd",
    description: "Open multi-backend sessions picker (Claude / Pi / OpenCode / agy)",
    thrydCommand: "sessions",
  },
  {
    name: "/thryd-journey",
    source: "thryd",
    description: "Open Design Journey timeline (key decisions, notes & PR export)",
    thrydCommand: "journey",
  },
  {
    name: "/thryd-insights",
    source: "thryd",
    description: "Open Session Insights (loops, token spikes, model-tier & rule tips)",
    thrydCommand: "insights",
  },
  {
    name: "/thryd-prefs",
    source: "thryd",
    description: "Open human-friendly permission Preferences (Ask / Auto-Allow / Block)",
    thrydCommand: "prefs",
  },
  {
    name: "/thryd-audit",
    source: "thryd",
    description: "Open End-of-Session Net Audit (all modified files, diff & per-file undo)",
    thrydCommand: "audit",
  },
  {
    name: "/thryd-gsearch",
    source: "thryd",
    description: "Search across all local CLI session transcripts (Ctrl+Shift+F / Alt+G)",
    thrydCommand: "gsearch",
  },
  {
    name: "/thryd-handoff",
    source: "thryd",
    description: "Start a fresh session with a distilled Design Journey Context Handoff",
    thrydCommand: "handoff",
  },
  {
    name: "/thryd-pr",
    source: "thryd",
    description: "Copy ready-to-paste Pull Request description from Design Journey",
    thrydCommand: "pr",
  },
  {
    name: "/thryd-update",
    source: "thryd",
    description: "Check npm registry for a newer thryd-cli release (explicit, never automatic)",
    thrydCommand: "update",
  },
  {
    name: "/thryd-export",
    source: "thryd",
    description: "Export current conversation to Markdown or HTML (:w <file>)",
    thrydCommand: "w",
  },
  {
    name: "/thryd-filter",
    source: "thryd",
    description: "Filter visible turns by regex pattern (empty clears)",
    thrydCommand: "filter",
  },
  {
    name: "/thryd-files",
    source: "thryd",
    description: "Open Quickfix drawer of touched files & failed commands",
    thrydCommand: "copen",
  },
  {
    name: "/thryd-marks",
    source: "thryd",
    description: "List persistent Vim marks for this session",
    thrydCommand: "marks",
  },
  {
    name: "/thryd-gc",
    source: "thryd",
    description: "Prune old refs/thryd/* git undo snapshots",
    thrydCommand: "gc",
  },
  {
    name: "/exit",
    source: "thryd",
    description: "Exit thryd and close the active session cleanly",
    thrydCommand: "q",
  },
  {
    name: "/thryd-quit",
    source: "thryd",
    description: "Quit thryd cleanly",
    thrydCommand: "q",
  },
];

const BACKEND_BUILTIN_COMMANDS: Record<BackendName, readonly SlashCommandItem[]> = {
  claude: [
    { name: "/compact", source: "claude", description: "Compact conversation context" },
    { name: "/clear", source: "claude", description: "Clear conversation history" },
    { name: "/usage", source: "claude", description: "Show account & plan quota usage" },
    { name: "/cost", source: "claude", description: "Show token & cost usage" },
    { name: "/review", source: "claude", description: "Request a code review" },
    { name: "/init", source: "claude", description: "Initialize CLAUDE.md for this project" },
    { name: "/memory", source: "claude", description: "Inspect or edit CLAUDE.md memory" },
    { name: "/model", source: "claude", description: "Switch active Claude model" },
    { name: "/status", source: "claude", description: "Show Claude Code session status" },
    { name: "/help", source: "claude", description: "Show Claude Code CLI help" },
    {
      name: "/plugin",
      source: "claude",
      description: "Manage Claude Code plugins (native CLI hand-off)",
      hostInteractiveOnly: true,
    },
    {
      name: "/login",
      source: "claude",
      description: "Authenticate Claude (native CLI hand-off)",
      hostInteractiveOnly: true,
    },
    {
      name: "/config",
      source: "claude",
      description: "Configure Claude settings (native CLI hand-off)",
      hostInteractiveOnly: true,
    },
    {
      name: "/mcp",
      source: "claude",
      description: "Manage MCP servers (native CLI hand-off)",
      hostInteractiveOnly: true,
    },
  ],
  agy: [
    { name: "/compact", source: "agy", description: "Compact conversation context" },
    { name: "/plan", source: "agy", description: "Create a step-by-step plan before editing" },
    { name: "/goal", source: "agy", description: "Run thoroughly until goal is achieved" },
    { name: "/boost", source: "agy", description: "Deep thinking & rigorous verification mode" },
    { name: "/grill-me", source: "agy", description: "Interactive design alignment interview" },
    { name: "/learn", source: "agy", description: "Persist a rule or workflow for future tasks" },
    { name: "/usage", source: "agy", description: "Show account quota usage" },
    { name: "/help", source: "agy", description: "Show Antigravity CLI help" },
    {
      name: "/plugin",
      source: "agy",
      description: "Manage Antigravity plugins (native CLI hand-off)",
      hostInteractiveOnly: true,
    },
    {
      name: "/mcp",
      source: "agy",
      description: "Manage MCP servers (native CLI hand-off)",
      hostInteractiveOnly: true,
    },
  ],
  pi: [
    { name: "/compact", source: "pi", description: "Compact Pi conversation context" },
    { name: "/model", source: "pi", description: "Inspect or change Pi model" },
    { name: "/help", source: "pi", description: "Show Pi CLI help" },
    {
      name: "/login",
      source: "pi",
      description: "Authenticate Pi provider (run `pi` directly once)",
      hostInteractiveOnly: true,
    },
  ],
  opencode: [
    { name: "/compact", source: "opencode", description: "Compact OpenCode session context" },
    { name: "/review", source: "opencode", description: "Review changes in current repo" },
    { name: "/help", source: "opencode", description: "Show OpenCode help" },
  ],
};

function discoverMarkdownCommands(dir: string, source: string): SlashCommandItem[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".md"))
      .map((e) => {
        const slug = basename(e.name, ".md");
        return {
          name: `/${slug}`,
          source,
          description: `Custom command (${e.name})`,
        };
      });
  } catch {
    return [];
  }
}

function discoverSkillCommands(dir: string, source: string): SlashCommandItem[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "SKILL.md")))
      .map((e) => ({
        name: `/${e.name}`,
        source,
        description: `Skill (${e.name})`,
      }));
  } catch {
    return [];
  }
}

/**
 * Build the deduplicated slash-command catalog for the active backend + cwd,
 * combining live backend `init` commands, workspace/user custom commands & skills,
 * built-in backend commands, and `/thryd-*` controls.
 */
export function buildSlashCommandCatalog(
  backend: BackendName,
  cwd: string,
  liveBackendCommands: readonly string[] = [],
): SlashCommandItem[] {
  const byName = new Map<string, SlashCommandItem>();
  const add = (item: SlashCommandItem) => {
    const key = item.name.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, item);
    }
  };

  // 1. Live commands reported directly by the backend's init event (highest authority)
  const builtinMap = new Map(
    (BACKEND_BUILTIN_COMMANDS[backend] ?? []).map((c) => [c.name.toLowerCase(), c]),
  );
  for (const rawName of liveBackendCommands) {
    const normalized = rawName.startsWith("/") ? rawName : `/${rawName}`;
    const known = builtinMap.get(normalized.toLowerCase());
    add(
      known ?? {
        name: normalized,
        source: backend,
        description: `${backend} command`,
      },
    );
  }

  // 2. Built-in commands for the active backend
  for (const item of BACKEND_BUILTIN_COMMANDS[backend] ?? []) {
    add(item);
  }

  // 3. Project & user custom slash commands / skills across all CLIs (read-only)
  const home = homedir();
  const safeCwd = cwd && cwd !== "." ? cwd : "";
  if (safeCwd) {
    for (const item of discoverMarkdownCommands(join(safeCwd, ".claude", "commands"), "project")) {
      add(item);
    }
    for (const item of discoverMarkdownCommands(
      join(safeCwd, ".opencode", "commands"),
      "project",
    )) {
      add(item);
    }
    for (const item of discoverSkillCommands(join(safeCwd, ".agents", "skills"), "skill")) {
      add(item);
    }
  }
  for (const item of discoverMarkdownCommands(join(home, ".claude", "commands"), "user")) {
    add(item);
  }
  for (const item of discoverMarkdownCommands(
    join(home, ".config", "opencode", "commands"),
    "user",
  )) {
    add(item);
  }
  for (const item of discoverSkillCommands(join(home, ".agents", "skills"), "skill")) {
    add(item);
  }
  for (const item of discoverSkillCommands(join(home, ".gemini", "config", "skills"), "skill")) {
    add(item);
  }

  // 4. thryd's own non-colliding `/thryd-*` controls
  for (const item of THRYD_SLASH_COMMANDS) {
    add(item);
  }

  return Array.from(byName.values());
}

/** Filter slash commands matching the typed prefix (e.g. `/`, `/co`, `/thryd-`). */
export function filterSlashCommands(
  catalog: readonly SlashCommandItem[],
  input: string,
): SlashCommandItem[] {
  if (!input.startsWith("/") || input.includes("\n") || input.includes(" ")) {
    return [];
  }
  const q = input.toLowerCase();
  if (q === "/") return [...catalog];
  const starts = catalog.filter((c) => c.name.toLowerCase().startsWith(q));
  const contains = catalog.filter(
    (c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q.slice(1)),
  );
  return [...starts, ...contains];
}
