#!/usr/bin/env node
/**
 * Repository hygiene & privacy guard for thryd.
 *
 * Scans public repository files (excluding gitignored/local/build dirs) for:
 *  - Local machine filesystem paths (Windows C:\, /Users/<user>/, /home/<user>/)
 *  - Private / secret files accidentally staged
 *  - Credential or token patterns
 *  - Corporate / personal work identifiers
 *
 * With `--strict-git` (used by .githooks/pre-commit):
 *  - Also verifies local git user.name and user.email are configured cleanly
 *    and do not fall back to a work/corporate identity.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, relative } from "node:path";

const ROOT = process.cwd();
const STRICT_GIT = process.argv.includes("--strict-git");

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".local",
  "private",
  "scratch",
  "tmp",
  "temp",
]);

const SKIP_FILES = new Set(["pnpm-lock.yaml", "check-hygiene.mjs"]);

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".toml",
  ".txt",
  ".svg",
  ".jsonl",
  ".tape",
  ".sh",
  "",
]);

/** Patterns that must never appear in public tracked files. */
const FORBIDDEN_PATTERNS = [
  {
    name: "Windows local drive path",
    regex: /\b[A-Za-z]:\\(?:Users|WS|SW|Program Files|Work|Projects)\\/g,
  },
  {
    name: "POSIX local user home path",
    regex: /\/(?:Users|home)\/(?!<user>|you|username|alice|bob|runner)[a-zA-Z0-9._-]+\//g,
  },
  {
    name: "Private key header",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
  },
  {
    name: "Hardcoded API secret token",
    regex: /\b(?:sk-ant-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  },
];

/** Optional extra blocklist words loaded from .local/privacy-blocklist.txt if present. */
function loadLocalBlocklist() {
  const blocklistPath = join(ROOT, ".local", "privacy-blocklist.txt");
  if (!existsSync(blocklistPath)) return [];
  return readFileSync(blocklistPath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((word) => ({
      name: "Local blocklist term",
      regex: new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
    }));
}

function collectPublicFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectPublicFiles(full));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      if (entry.name.endsWith(".tsbuildinfo")) continue;
      const ext = extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext) || entry.name === "Makefile" || entry.name === "LICENSE") {
        results.push(full);
      }
    }
  }
  return results;
}

let violations = 0;
const patterns = [...FORBIDDEN_PATTERNS, ...loadLocalBlocklist()];

for (const filePath of collectPublicFiles(ROOT)) {
  const rel = relative(ROOT, filePath).replace(/\\/g, "/");
  const content = readFileSync(filePath, "utf8");
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of patterns) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(line)) {
        console.error(`[hygiene] ${rule.name} in ${rel}:${i + 1}`);
        violations++;
      }
    }
  }
}

// Check staged files if running inside a git repository
try {
  const staged = execFileSync("git", ["diff", "--cached", "--name-only"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const file of staged) {
    if (
      file.startsWith(".local/") ||
      file.startsWith("private/") ||
      file.startsWith("tmp/") ||
      file.startsWith("scratch/") ||
      file === ".env" ||
      file.endsWith(".local") ||
      file.includes(".local.")
    ) {
      console.error(`[hygiene] Forbidden private/local file staged: ${file}`);
      violations++;
    }
  }
} catch {
  // Not inside a git worktree or no staged files
}

if (STRICT_GIT) {
  const readGitConfig = (args) => {
    try {
      return execFileSync("git", ["config", ...args], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "";
    }
  };

  const localName = readGitConfig(["--local", "user.name"]);
  const localEmail = readGitConfig(["--local", "user.email"]);

  if (!localName || !localEmail) {
    console.error(
      "[hygiene] Local git user.name / user.email not set! Run `pnpm run setup:git` before committing so your global/work identity is never leaked.",
    );
    violations++;
  } else {
    const localBlocklist = loadLocalBlocklist();
    for (const rule of localBlocklist) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(`${localName} ${localEmail}`)) {
        console.error(
          `[hygiene] Refusing commit: local git identity matched .local/privacy-blocklist.txt (${localName} <${localEmail}>). Run \`pnpm run setup:git\`.`,
        );
        violations++;
      }
    }
    if (!localEmail.endsWith("@users.noreply.github.com")) {
      console.warn(
        `[hygiene] Notice: local git email (${localEmail}) is not a GitHub noreply address. Verify this is intentional before pushing.`,
      );
    }
  }
}

if (violations > 0) {
  console.error(`\nHygiene check failed with ${violations} issue(s).`);
  process.exit(1);
}

console.log("Hygiene & privacy check passed.");
