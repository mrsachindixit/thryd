import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";

export interface UiConfig {
  auto_collapse: boolean;
  show_line_numbers: boolean;
  theme: string;
}

export interface HighlightRule {
  name: string;
  match_tool?: string;
  match_output?: boolean;
  pattern: string;
  color: string;
  pin_when_collapsed: boolean;
  auto_expand?: boolean;
  bell?: boolean;
}

export interface RedactConfig {
  patterns: string[];
}

export interface GitConfig {
  snapshot_max_age_days: number;
}

export interface ThrydConfig {
  ui: UiConfig;
  keymap: Record<string, string>;
  highlights: HighlightRule[];
  redact: RedactConfig;
  git: GitConfig;
}

export const DEFAULT_CONFIG: ThrydConfig = {
  ui: {
    auto_collapse: true,
    show_line_numbers: true,
    theme: "catppuccin-mocha",
  },
  keymap: {},
  highlights: [
    {
      name: "Test Suites",
      match_tool: "Bash",
      pattern: "(npm test|pytest|go test|cargo test|vitest)",
      color: "green",
      pin_when_collapsed: true,
    },
    {
      name: "Failures & Errors",
      match_tool: "Bash",
      match_output: true,
      pattern: "(FAIL|Error:|exit [1-9]|panic:)",
      color: "red",
      pin_when_collapsed: true,
      bell: true,
    },
    {
      name: "Critical Files",
      match_tool: "Edit|Write",
      pattern: "(migrations/|auth/|schema\\.sql)",
      color: "yellow",
      pin_when_collapsed: true,
    },
    {
      name: "Dangerous Commands",
      match_tool: "Bash",
      pattern: "(git push --force|rm -rf|DROP TABLE)",
      color: "magenta",
      pin_when_collapsed: true,
    },
  ],
  redact: {
    patterns: ["(?i)api[_-]?key\\s*[:=]\\s*\\S+", "sk-[A-Za-z0-9_-]{20,}"],
  },
  git: {
    snapshot_max_age_days: 14,
  },
};

/**
 * Compile a regex pattern safely, translating leading PCRE inline flags like `(?i)`
 * into JavaScript RegExp flags so TOML configs work portably.
 */
export function compileSafeRegex(pattern: string, extraFlags = ""): RegExp | null {
  try {
    let source = pattern;
    let flags = extraFlags;
    const flagMatch = source.match(/^\(\?([ims]+)\)/);
    if (flagMatch) {
      for (const ch of flagMatch[1] ?? "") {
        if (!flags.includes(ch)) flags += ch;
      }
      source = source.slice(flagMatch[0].length);
    }
    return new RegExp(source, flags);
  } catch {
    return null;
  }
}

export function getDefaultConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg) return join(xdg, "thryd", "config.toml");
  if (process.platform === "win32" && process.env.APPDATA) {
    return join(process.env.APPDATA, "thryd", "config.toml");
  }
  return join(homedir(), ".config", "thryd", "config.toml");
}

/** Parse TOML content into a ThrydConfig merged with defaults. */
export function parseConfigToml(tomlText: string): ThrydConfig {
  const raw = parseToml(tomlText) as Record<string, unknown>;
  const uiRaw = (raw.ui ?? {}) as Record<string, unknown>;
  const keymapRaw = (raw.keymap ?? {}) as Record<string, unknown>;
  const redactRaw = (raw.redact ?? {}) as Record<string, unknown>;
  const gitRaw = (raw.git ?? {}) as Record<string, unknown>;
  const highlightsRaw = Array.isArray(raw.highlights) ? raw.highlights : null;

  const keymap: Record<string, string> = {};
  for (const [k, v] of Object.entries(keymapRaw)) {
    if (typeof v === "string") keymap[k] = v;
  }

  const highlights: HighlightRule[] = highlightsRaw
    ? highlightsRaw
        .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === "object"))
        .map((h) => ({
          name: typeof h.name === "string" ? h.name : "Rule",
          match_tool: typeof h.match_tool === "string" ? h.match_tool : undefined,
          match_output: typeof h.match_output === "boolean" ? h.match_output : false,
          pattern: typeof h.pattern === "string" ? h.pattern : "",
          color: typeof h.color === "string" ? h.color : "yellow",
          pin_when_collapsed:
            typeof h.pin_when_collapsed === "boolean" ? h.pin_when_collapsed : false,
          auto_expand: typeof h.auto_expand === "boolean" ? h.auto_expand : false,
          bell: typeof h.bell === "boolean" ? h.bell : false,
        }))
        .filter((h) => h.pattern.length > 0)
    : DEFAULT_CONFIG.highlights;

  const redactPatterns = Array.isArray(redactRaw.patterns)
    ? redactRaw.patterns.filter((p): p is string => typeof p === "string")
    : DEFAULT_CONFIG.redact.patterns;

  return {
    ui: {
      auto_collapse:
        typeof uiRaw.auto_collapse === "boolean"
          ? uiRaw.auto_collapse
          : DEFAULT_CONFIG.ui.auto_collapse,
      show_line_numbers:
        typeof uiRaw.show_line_numbers === "boolean"
          ? uiRaw.show_line_numbers
          : DEFAULT_CONFIG.ui.show_line_numbers,
      theme: typeof uiRaw.theme === "string" ? uiRaw.theme : DEFAULT_CONFIG.ui.theme,
    },
    keymap,
    highlights,
    redact: {
      patterns: redactPatterns,
    },
    git: {
      snapshot_max_age_days:
        typeof gitRaw.snapshot_max_age_days === "number"
          ? gitRaw.snapshot_max_age_days
          : DEFAULT_CONFIG.git.snapshot_max_age_days,
    },
  };
}

/** Load config from explicit path or standard user config path, falling back to defaults. */
export function loadConfig(configPath?: string): ThrydConfig {
  const candidates = configPath
    ? [configPath]
    : [getDefaultConfigPath(), join(homedir(), ".config", "thryd", "config.toml")];

  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        return parseConfigToml(readFileSync(p, "utf8"));
      } catch {
        return structuredClone(DEFAULT_CONFIG);
      }
    }
  }
  return structuredClone(DEFAULT_CONFIG);
}
