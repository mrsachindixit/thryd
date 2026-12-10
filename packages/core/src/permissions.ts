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

/**
 * High-level human-friendly permission categories for the Preferences view (`Alt+P` / `:prefs`).
 * Each category compiles directly to standard `[[permissions]]` rules (`pref:<id>`) in `config.toml`
 * so users get simple toggles without losing full raw-config control.
 */
export const PERMISSION_CATEGORIES: readonly PermissionCategoryDef[] = [
  {
    id: "readonly",
    label: "Read-only inspection",
    description: "Reading files, searching code, and read-only git inspection",
    examples: "Read, Glob, Grep, git status, git diff, git log",
    defaultAction: "ask",
    rules: [
      { match_tool: "^(Read|Glob|Grep|LS|List|Search|read_file)$", pattern: ".*" },
      {
        match_tool: "Bash|run_command",
        pattern: "^(git\\s+(status|diff|log|branch|show)|ls|dir|cat|head|tail|pwd|which|where)\\b",
      },
    ],
  },
  {
    id: "tests",
    label: "Local tests & linters",
    description: "Running unit tests, typechecks, and code linters",
    examples: "npm test, pnpm test, vitest, pytest, go test, cargo test, tsc, biome",
    defaultAction: "ask",
    rules: [
      {
        match_tool: "Bash|run_command",
        pattern:
          "^(npm\\s+(test|run\\s+(test|lint|typecheck|check))|pnpm\\s+(test|run\\s+(test|lint|typecheck|check))|npx\\s+(vitest|jest|tsc|biome)|vitest|jest|pytest|go\\s+test|cargo\\s+(test|check|clippy)|eslint|biome\\s+check|tsc\\b)",
      },
    ],
  },
  {
    id: "builds",
    label: "Builds & compilers",
    description: "Compiling projects and running local build scripts",
    examples: "npm run build, pnpm build, mvn, gradle, javac, cargo build, make",
    defaultAction: "ask",
    rules: [
      {
        match_tool: "Bash|run_command",
        pattern:
          "^(npm\\s+run\\s+build|pnpm\\s+(run\\s+)?build|yarn\\s+build|mvn\\b|gradle\\b|./gradlew|javac\\b|go\\s+build|cargo\\s+build|make\\b)",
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
      "Edits to migrations, auth, env files, or CI/CD workflows (overrides Workspace edits)",
    examples: "migrations/, auth/, .env, schema.sql, .github/workflows/",
    defaultAction: "ask",
    rules: [
      {
        match_tool: "^(Edit|Write|MultiEdit|edit_file|write_file)$",
        pattern: "(migrations/|auth/|schema\\.sql|\\.env|\\.github/workflows/|secrets?\\.)",
      },
    ],
  },
  {
    id: "destructive",
    label: "Destructive & remote commands",
    description:
      "Force pushes, recursive deletes, hard resets, and DB drops (always checked first)",
    examples: "rm -rf, git push --force, git reset --hard, DROP TABLE, chmod 777",
    defaultAction: "ask",
    rules: [
      {
        match_tool: "Bash|run_command",
        pattern:
          "(rm\\s+-rf|git\\s+push\\s+.*--force|git\\s+reset\\s+--hard|DROP\\s+TABLE|TRUNCATE\\s+TABLE|chmod\\s+777|mkfs\\b)",
      },
    ],
  },
];

const PREF_PREFIX = "pref:";

export function isCategoryPrefRule(rule: PermissionPolicyRule): boolean {
  return rule.name.startsWith(PREF_PREFIX);
}

/** Read the current action ("allow" | "ask" | "deny") for a human-friendly category. */
export function getPermissionCategoryAction(
  rules: readonly PermissionPolicyRule[],
  categoryId: string,
): PermissionAction {
  const tag = `${PREF_PREFIX}${categoryId}`;
  const found = rules.find((r) => r.name === tag || r.name.startsWith(`${tag}:`));
  if (found) return found.action;
  const def = PERMISSION_CATEGORIES.find((c) => c.id === categoryId);
  return def?.defaultAction ?? "ask";
}

/** Cycle Ask -> Auto-Allow -> Block -> Ask (or reverse with delta = -1). */
export function cyclePermissionAction(
  current: PermissionAction,
  delta: 1 | -1 = 1,
): PermissionAction {
  const order: PermissionAction[] = ["ask", "allow", "deny"];
  const idx = order.indexOf(current);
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
  const kept = rules.filter((r) => r.name !== tag && !r.name.startsWith(`${tag}:`));
  const def = PERMISSION_CATEGORIES.find((c) => c.id === categoryId);
  if (!def) return kept;

  // For default "ask" on non-sensitive categories, we only need an explicit "ask" rule
  // on sensitive/destructive categories (so they override a broader "allow" on Workspace edits!).
  if (action === "ask" && categoryId !== "sensitive" && categoryId !== "destructive") {
    return kept;
  }

  const generated: PermissionPolicyRule[] = def.rules.map((r, idx) => ({
    name: def.rules.length === 1 ? tag : `${tag}:${idx + 1}`,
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

/** Extract a concise target string (command, file path, or serialized input) for permission matching. */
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
      return filePath.trim();
    }
    try {
      return JSON.stringify(obj);
    } catch {
      return tool;
    }
  }
  return tool;
}

function ruleMatches(rule: PermissionPolicyRule, tool: string, target: string): boolean {
  if (rule.match_tool) {
    const toolRe = compileSafeRegex(rule.match_tool, "i");
    if (!toolRe || !toolRe.test(tool)) return false;
  }
  const patRe = compileSafeRegex(rule.pattern, "i");
  if (!patRe) return false;
  return patRe.test(target);
}

/**
 * Evaluate declarative `[[permissions]]` policy rules deterministically.
 * Priority is safety-first: explicit `deny` always wins over `ask`, which wins over `allow`.
 * Returns `null` when no rule matches (fall back to interactive approval card).
 */
export function evaluatePermissionPolicy(
  tool: string,
  input: unknown,
  rules: readonly PermissionPolicyRule[],
): PermissionDecisionMatch | null {
  if (rules.length === 0) return null;
  const target = extractPermissionTarget(tool, input);

  for (const priority of ["deny", "ask", "allow"] as const) {
    for (const rule of rules) {
      if (rule.action !== priority) continue;
      if (ruleMatches(rule, tool, target)) {
        return { action: rule.action, rule };
      }
    }
  }
  return null;
}
