import { type PermissionAction, type PermissionPolicyRule, compileSafeRegex } from "./config.js";

export interface PermissionDecisionMatch {
  action: PermissionAction;
  rule: PermissionPolicyRule;
}

export interface PermissionCategoryDef {
  id: string;
  label: string;
  description: string;
  examples: string;
  defaultAction: PermissionAction;
  rules: ReadonlyArray<{ match_tool?: string; pattern: string }>;
}

const SHELL_TOOL_MATCH = "^(Bash|PowerShell|pwsh|powershell|run_command|shell|terminal|exec)$";
const SHELL_TOOL_RE = /^(?:bash|powershell|pwsh|run_command|shell|terminal|exec)$/i;

const regexCache = new Map<string, RegExp | null>();
function getCachedRegex(pattern: string, flags = "i"): RegExp | null {
  const key = `${flags}::${pattern}`;
  if (regexCache.has(key)) return regexCache.get(key) ?? null;
  const compiled = compileSafeRegex(pattern, flags);
  if (regexCache.size > 512) regexCache.clear();
  regexCache.set(key, compiled);
  return compiled;
}

/**
 * Detect shell command chaining, subshells, redirections, or multi-line commands
 * so a broad `allow` prefix (e.g. `^npm test`) can never auto-approve `npm test && rm -rf /`.
 */
export function containsShellMetacharacters(command: string): boolean {
  return /[;&|`><\r\n]|\$\(/.test(command);
}

/**
 * High-level human-friendly permission categories for the Preferences view (`Alt+P` / `:prefs`).
 * Each category compiles directly to standard `[[permissions]]` rules (`pref:<id>`) in `config.toml`
 * so users get simple toggles without losing full raw-config control.
 */
export const PERMISSION_CATEGORIES: readonly PermissionCategoryDef[] = [
  {
    id: "readonly",
    label: "Read-only inspection",
    description: "Reading non-sensitive files, searching code, and read-only git inspection",
    examples: "Read, Glob, Grep, git status, git diff, git log (excludes secret files)",
    defaultAction: "ask",
    rules: [
      { match_tool: "^(Read|Glob|Grep|LS|List|Search|read_file)$", pattern: ".*" },
      {
        match_tool: SHELL_TOOL_MATCH,
        pattern:
          "^(git(?![^\\n]*--output)\\s+(status|diff|show|branch(\\s+--list|\\s+-a|\\s+-v)?$|log)|ls|dir|pwd|which|where)(\\s|$)",
      },
    ],
  },
  {
    id: "tests",
    label: "Local tests & linters",
    description: "Running unit tests, typechecks, and code linters (single command, no chaining)",
    examples: "npm test, pnpm test, vitest, pytest, go test, cargo test, tsc, biome",
    defaultAction: "ask",
    rules: [
      {
        match_tool: SHELL_TOOL_MATCH,
        pattern:
          "^(npm\\s+(test|run\\s+(test|lint|typecheck|check))|pnpm\\s+(test|run\\s+(test|lint|typecheck|check))|npx\\s+(vitest|jest|tsc|biome)|vitest|jest|pytest|go\\s+test|cargo\\s+(test|check|clippy)|eslint|biome\\s+check|tsc)(\\s|$)",
      },
    ],
  },
  {
    id: "builds",
    label: "Builds & compilers",
    description: "Compiling projects and running local build scripts (single command, no chaining)",
    examples: "npm run build, pnpm build, mvn, gradle, javac, cargo build, make",
    defaultAction: "ask",
    rules: [
      {
        match_tool: SHELL_TOOL_MATCH,
        pattern:
          "^(npm\\s+run\\s+build|pnpm\\s+(run\\s+)?build|yarn\\s+build|mvn|gradle|\\./gradlew|javac|go\\s+build|cargo\\s+build|make)(\\s|$)",
      },
    ],
  },
  {
    id: "edits",
    label: "Workspace code edits",
    description: "Creating or modifying normal source files in the project",
    examples: "Edit, Write, MultiEdit, edit_file, write_file",
    defaultAction: "ask",
    rules: [{ match_tool: "^(Edit|Write|MultiEdit|edit_file|write_file)$", pattern: ".*" }],
  },
  {
    id: "sensitive",
    label: "Sensitive files & secrets",
    description:
      "Reads or edits to migrations, auth, .env, SSH/PEM keys, or CI workflows (always enforced)",
    examples: "migrations/, auth/, .env, .ssh/, *.pem, .npmrc, credentials, .github/workflows/",
    defaultAction: "ask",
    rules: [
      {
        match_tool:
          "^(Read|Grep|Glob|LS|List|Search|Edit|Write|MultiEdit|read_file|edit_file|write_file|Bash|PowerShell|pwsh|powershell|run_command|shell|terminal|exec)$",
        pattern:
          "(migrations[/\\\\]|auth[/\\\\]|schema\\.sql|(^|[/\\\\\\s\"'])\\.env($|\\.)|\\.github[/\\\\]workflows[/\\\\]|\\.ssh([/\\\\]|$)|id_rsa|id_ed25519|\\.pem\\b|\\.key\\b|\\.npmrc|credentials|secrets?\\.)",
      },
    ],
  },
  {
    id: "destructive",
    label: "Destructive & remote commands",
    description:
      "Force pushes, recursive deletes, hard resets, and DB drops (always checked first)",
    examples:
      "rm -rf/--recursive --force, Remove-Item -Recurse, del /s, git push -f/--force, DROP TABLE",
    defaultAction: "ask",
    rules: [
      {
        match_tool: SHELL_TOOL_MATCH,
        pattern:
          "(rm\\s+[^\\n]*(?:-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\\b|-r\\b[^\\n]*-f\\b|-f\\b[^\\n]*-r\\b|--recursive\\b[^\\n]*--force\\b|--force\\b[^\\n]*--recursive\\b|--recursive\\b[^\\n]*-f\\b|-r\\b[^\\n]*--force\\b)|Remove-Item\\b[^\\n]*-Recurse|\\bdel\\s+/[sqf]|git\\b[^\\n]*\\bpush\\b[^\\n]*(\\s-f\\b|--force\\b|--delete\\b|\\s-d\\b)|git\\b[^\\n]*\\breset\\b[^\\n]*--hard\\b|git\\b[^\\n]*\\bbranch\\b[^\\n]*\\s-D\\b|DROP\\s+TABLE|TRUNCATE\\s+TABLE|chmod\\s+777|mkfs\\b|curl\\b[^\\n]*\\|\\s*(sh|bash))",
      },
    ],
  },
];

const PREF_PREFIX = "pref:";

export function isCategoryPrefRule(rule: PermissionPolicyRule): boolean {
  return Boolean(rule.category) || rule.name.startsWith(PREF_PREFIX);
}

/** Check whether a tool+input matches built-in destructive or sensitive safety patterns. */
export function isHighRiskPermissionTarget(tool: string, input: unknown): boolean {
  const target = extractPermissionTarget(tool, input);
  if (SHELL_TOOL_RE.test(tool) && containsShellMetacharacters(target)) {
    return true;
  }
  const guardCats = PERMISSION_CATEGORIES.filter(
    (c) => c.id === "destructive" || c.id === "sensitive",
  );
  for (const cat of guardCats) {
    for (const r of cat.rules) {
      if (ruleMatches({ name: cat.id, action: "ask", ...r }, tool, target)) {
        return true;
      }
    }
  }
  return false;
}

/** Read the current action ("allow" | "ask" | "deny") for a human-friendly category. */
export function getPermissionCategoryAction(
  rules: readonly PermissionPolicyRule[],
  categoryId: string,
): PermissionAction {
  const tag = `${PREF_PREFIX}${categoryId}`;
  const found = rules.find(
    (r) => r.category === categoryId || r.name === tag || r.name.startsWith(`${tag}:`),
  );
  if (found) return found.action;
  const def = PERMISSION_CATEGORIES.find((c) => c.id === categoryId);
  return def?.defaultAction ?? "ask";
}

/**
 * Cycle Ask -> Auto-Allow -> Block -> Ask (or reverse with delta = -1).
 * For high-risk categories (`sensitive`, `destructive`), restrict UI cycling to Ask <-> Block
 * so a stray keypress can never accidentally auto-allow secrets or destructive commands.
 */
export function cyclePermissionAction(
  current: PermissionAction,
  delta: 1 | -1 = 1,
  categoryId?: string,
): PermissionAction {
  const order: PermissionAction[] =
    categoryId === "sensitive" || categoryId === "destructive"
      ? ["ask", "deny"]
      : ["ask", "allow", "deny"];
  const idx = order.indexOf(current);
  if (idx === -1) return "ask";
  const next = (idx + delta + order.length) % order.length;
  return order[next]!;
}

/**
 * Update a single human-friendly category inside `config.permissions` while preserving
 * all other categories and all user-authored custom regex `[[permissions]]` rules.
 */
export function setPermissionCategoryAction(
  rules: readonly PermissionPolicyRule[],
  categoryId: string,
  action: PermissionAction,
): PermissionPolicyRule[] {
  const tag = `${PREF_PREFIX}${categoryId}`;
  const kept = rules.filter(
    (r) => r.category !== categoryId && r.name !== tag && !r.name.startsWith(`${tag}:`),
  );
  const def = PERMISSION_CATEGORIES.find((c) => c.id === categoryId);
  if (!def) return kept;

  if (action === "ask" && categoryId !== "sensitive" && categoryId !== "destructive") {
    return kept;
  }

  const generated: PermissionPolicyRule[] = def.rules.map((r, idx) => ({
    name: def.rules.length === 1 ? tag : `${tag}:${idx + 1}`,
    category: categoryId,
    action,
    match_tool: r.match_tool,
    pattern: r.pattern,
  }));
  return [...kept, ...generated];
}

/** Reset all preset categories to default ("ask") while preserving user-defined custom rules. */
export function resetPermissionCategories(
  rules: readonly PermissionPolicyRule[],
): PermissionPolicyRule[] {
  return rules.filter((r) => !isCategoryPrefRule(r));
}

/**
 * Extract a concise, normalized target string (command, POSIX-normalized file path, or serialized input)
 * for permission matching. Normalizing `\` -> `/` ensures Windows paths match sensitive-path rules reliably.
 */
export function extractPermissionTarget(tool: string, input: unknown): string {
  if (typeof input === "string") return input;
  if (input && typeof input === "object") {
    const obj = input as Record<string, unknown>;
    const command = obj.command ?? obj.CommandLine ?? obj.cmd;
    if (typeof command === "string" && command.trim().length > 0) {
      return command.trim();
    }
    const filePath = obj.file_path ?? obj.filePath ?? obj.path ?? obj.Path ?? obj.TargetFile;
    if (typeof filePath === "string" && filePath.trim().length > 0) {
      return filePath.trim().replace(/\\/g, "/");
    }
    try {
      return JSON.stringify(obj).replace(/\\\\/g, "/");
    } catch {
      return tool;
    }
  }
  return tool;
}

function ruleMatches(rule: PermissionPolicyRule, tool: string, target: string): boolean {
  if (rule.match_tool) {
    const toolRe = getCachedRegex(rule.match_tool, "i");
    if (!toolRe || !toolRe.test(tool)) return false;
  }
  const patRe = getCachedRegex(rule.pattern, "i");
  if (!patRe) return false;
  return patRe.test(target);
}

/**
 * Evaluate declarative `[[permissions]]` policy rules deterministically.
 *
 * Safety invariants:
 * 1. Priority: explicit `deny` > `ask` > `allow`.
 * 2. Built-in `sensitive` and `destructive` categories ALWAYS act as implicit `ask` guards
 *    unless explicitly overridden by the user — so enabling `Auto-Allow` on Workspace edits
 *    or Read-only inspection can never silently bypass `.env`, `migrations/`, `.ssh/`, or `rm -rf`.
 * 3. Shell commands containing chaining/redirection/newlines (`;`, `&`, `|`, `` ` ``, `$(`, `>`, `<`, `\n`)
 *    are NEVER auto-allowed by an `allow` rule.
 */
export function evaluatePermissionPolicy(
  tool: string,
  input: unknown,
  rules: readonly PermissionPolicyRule[],
): PermissionDecisionMatch | null {
  const target = extractPermissionTarget(tool, input);
  const isShell = SHELL_TOOL_RE.test(tool);
  const hasChaining = isShell && containsShellMetacharacters(target);

  // Build effective rule list: expand any shorthand `category = "..."` rules, then append
  // implicit default `ask` guards for unconfigured sensitive/destructive categories
  const effectiveRules: PermissionPolicyRule[] = [];
  for (const r of rules) {
    if (r.category && !r.pattern) {
      const def = PERMISSION_CATEGORIES.find((c) => c.id === r.category);
      if (def) {
        for (const sub of def.rules) {
          effectiveRules.push({
            name: r.name,
            category: r.category,
            action: r.action,
            match_tool: sub.match_tool,
            pattern: sub.pattern,
          });
        }
      }
    } else {
      effectiveRules.push(r);
    }
  }
  for (const guardId of ["destructive", "sensitive"] as const) {
    const tag = `${PREF_PREFIX}${guardId}`;
    const configured = rules.some(
      (r) => r.category === guardId || r.name === tag || r.name.startsWith(`${tag}:`),
    );
    if (!configured) {
      const def = PERMISSION_CATEGORIES.find((c) => c.id === guardId);
      if (def) {
        for (const r of def.rules) {
          effectiveRules.push({
            name: `${tag}:default`,
            category: guardId,
            action: "ask",
            match_tool: r.match_tool,
            pattern: r.pattern,
          });
        }
      }
    }
  }

  for (const priority of ["deny", "ask", "allow"] as const) {
    if (priority === "allow" && hasChaining) {
      // Never auto-allow chained / multi-line / redirected shell commands
      continue;
    }
    for (const rule of effectiveRules) {
      if (rule.action !== priority) continue;
      if (ruleMatches(rule, tool, target)) {
        return { action: rule.action, rule };
      }
    }
  }
  return null;
}
