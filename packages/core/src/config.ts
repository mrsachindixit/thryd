import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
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

export interface JourneyConfig {
  pivot_keywords: string[];
}

export type PermissionAction = "allow" | "deny" | "ask";

export interface PermissionPolicyRule {
  name: string;
  action: PermissionAction;
  category?: string;
  match_tool?: string;
  pattern: string;
}

export interface ThrydConfig {
  ui: UiConfig;
  keymap: Record<string, string>;
  highlights: HighlightRule[];
  permissions: PermissionPolicyRule[];
  redact: RedactConfig;
  git: GitConfig;
  journey: JourneyConfig;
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
  permissions: [],
  redact: {
    patterns: [
      "(?i)api[_-]?key[\"']?\\s*[:=]\\s*[\"']?[^\\s\"',}]+",
      "sk-[A-Za-z0-9_-]{20,}",
      "\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\\b",
      "\\bgithub_pat_[A-Za-z0-9_]{20,}\\b",
      "\\bAKIA[0-9A-Z]{16}\\b",
      "(?i)Bearer\\s+[A-Za-z0-9._~+/=-]{16,}",
      "-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\\s\\S]*)",
    ],
  },
  git: {
    snapshot_max_age_days: 14,
  },
  journey: {
    pivot_keywords: [
      "instead",
      "rather than",
      "switch to",
      "don't use",
      "do not use",
      "actually",
      "let's use",
      "prefer",
      "revert",
      "change to",
      "replace with",
      "approach",
      "architecture",
      "design",
      "trade-off",
      "why not",
      "stick to",
      "separate",
      "refactor",
    ],
  },
};

/**
 * Compile a regex pattern safely, translating leading PCRE inline flags like `(?i)`
 * into JavaScript RegExp flags and rejecting obvious catastrophic-backtracking patterns
 * (nested quantifiers or overly long patterns).
 */
export function compileSafeRegex(pattern: string, extraFlags = ""): RegExp | null {
  if (!pattern || pattern.length > 512) return null;
  // Reject nested quantifiers such as (a+)+, (.*)*, ([a-z]+){2,} that cause exponential ReDoS
  if (
    /\([^()]*[+*][^()]*\)[+*{]/.test(pattern) ||
    /\([^()]*\{[0-9,]+\}[^()]*\)[+*{]/.test(pattern)
  ) {
    return null;
  }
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
  const journeyRaw = (raw.journey ?? {}) as Record<string, unknown>;
  const highlightsRaw = Array.isArray(raw.highlights) ? raw.highlights : null;
  const permissionsRaw = Array.isArray(raw.permissions) ? raw.permissions : null;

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

  const permissions: PermissionPolicyRule[] = permissionsRaw
    ? permissionsRaw
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
        .map((p) => {
          const rawAct = typeof p.action === "string" ? p.action.toLowerCase() : "ask";
          const action: PermissionAction =
            rawAct === "allow" || rawAct === "deny" || rawAct === "ask" ? rawAct : "ask";
          const category =
            typeof p.category === "string" && p.category.trim().length > 0
              ? p.category.trim().toLowerCase()
              : undefined;
          return {
            name:
              typeof p.name === "string" && p.name.trim().length > 0
                ? p.name
                : category
                  ? `pref:${category}`
                  : `${action} rule`,
            action,
            category,
            match_tool: typeof p.match_tool === "string" ? p.match_tool : undefined,
            pattern: typeof p.pattern === "string" ? p.pattern : "",
          };
        })
        .filter((p) => p.pattern.length > 0 || Boolean(p.category))
    : DEFAULT_CONFIG.permissions;

  const redactPatterns = Array.isArray(redactRaw.patterns)
    ? redactRaw.patterns.filter((p): p is string => typeof p === "string")
    : DEFAULT_CONFIG.redact.patterns;

  const pivotKeywords = Array.isArray(journeyRaw.pivot_keywords)
    ? journeyRaw.pivot_keywords.filter(
        (p): p is string => typeof p === "string" && p.trim().length > 0,
      )
    : DEFAULT_CONFIG.journey.pivot_keywords;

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
    permissions,
    redact: {
      patterns: redactPatterns,
    },
    git: {
      snapshot_max_age_days:
        typeof gitRaw.snapshot_max_age_days === "number"
          ? gitRaw.snapshot_max_age_days
          : DEFAULT_CONFIG.git.snapshot_max_age_days,
    },
    journey: {
      pivot_keywords: pivotKeywords,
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

function escapeTomlString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

/** Serialize a ThrydConfig back to clean, human-editable TOML. */
export function serializeConfigToml(config: ThrydConfig): string {
  const lines: string[] = [
    "[ui]",
    `auto_collapse = ${config.ui.auto_collapse}`,
    `show_line_numbers = ${config.ui.show_line_numbers}`,
    `theme = "${escapeTomlString(config.ui.theme)}"`,
    "",
  ];

  const keyEntries = Object.entries(config.keymap);
  if (keyEntries.length > 0) {
    lines.push("[keymap]");
    for (const [k, v] of keyEntries) {
      lines.push(`${k} = "${escapeTomlString(v)}"`);
    }
    lines.push("");
  }

  for (const h of config.highlights) {
    lines.push("[[highlights]]");
    lines.push(`name = "${escapeTomlString(h.name)}"`);
    if (h.match_tool) lines.push(`match_tool = "${escapeTomlString(h.match_tool)}"`);
    if (h.match_output) lines.push("match_output = true");
    lines.push(`pattern = "${escapeTomlString(h.pattern)}"`);
    lines.push(`color = "${escapeTomlString(h.color)}"`);
    lines.push(`pin_when_collapsed = ${Boolean(h.pin_when_collapsed)}`);
    if (h.auto_expand) lines.push("auto_expand = true");
    if (h.bell) lines.push("bell = true");
    lines.push("");
  }

  for (const p of config.permissions) {
    lines.push("[[permissions]]");
    lines.push(`name = "${escapeTomlString(p.name)}"`);
    if (p.category) lines.push(`category = "${escapeTomlString(p.category)}"`);
    lines.push(`action = "${escapeTomlString(p.action)}"`);
    if (p.match_tool) lines.push(`match_tool = "${escapeTomlString(p.match_tool)}"`);
    if (p.pattern) lines.push(`pattern = "${escapeTomlString(p.pattern)}"`);
    lines.push("");
  }

  lines.push("[redact]");
  const pats = config.redact.patterns.map((p) => `"${escapeTomlString(p)}"`).join(", ");
  lines.push(`patterns = [${pats}]`);
  lines.push("");
  lines.push("[git]");
  lines.push(`snapshot_max_age_days = ${config.git.snapshot_max_age_days}`);
  lines.push("");
  lines.push("[journey]");
  const pivots = config.journey.pivot_keywords.map((p) => `"${escapeTomlString(p)}"`).join(", ");
  lines.push(`pivot_keywords = [${pivots}]`);
  lines.push("");
  return lines.join("\n");
}

/** Persist ThrydConfig to disk (creating parent directories if needed). Returns saved file path. */
export function saveConfig(config: ThrydConfig, configPath?: string): string {
  const target = configPath ?? getDefaultConfigPath();
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, serializeConfigToml(config), "utf8");
  return target;
}
