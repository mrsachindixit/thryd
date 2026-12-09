import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  ".local",
  ".turbo",
  "coverage",
]);

/**
 * Fast, bounded, read-only workspace file scan for `@file` prompt autocomplete.
 * Never throws and caps traversal at `maxFiles` so startup remains instantaneous.
 */
export function scanWorkspaceFiles(cwd: string, maxFiles = 500): string[] {
  if (!cwd || cwd === ".") return [];
  const results: string[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: cwd, depth: 0 }];

  while (queue.length > 0 && results.length < maxFiles) {
    const current = queue.shift()!;
    if (current.depth > 5) continue;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
          queue.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 });
        }
      } else if (entry.isFile()) {
        const rel = relative(cwd, join(current.dir, entry.name)).replace(/\\/g, "/");
        results.push(rel);
      }
    }
  }
  return results.sort();
}

/** Extract the active `@query` token directly before the cursor in the prompt buffer, if any. */
export function extractActiveAtToken(
  buffer: string,
  cursor: number,
): { start: number; query: string } | null {
  const before = buffer.slice(0, Math.max(0, Math.min(cursor, buffer.length)));
  const m = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  const query = m[1] ?? "";
  const start = before.length - query.length - 1; // index of '@'
  return { start, query };
}

/** Filter workspace file paths matching the active `@query` token (fuzzy substring, max 8). */
export function filterWorkspaceFiles(files: readonly string[], query: string, limit = 8): string[] {
  const q = query.toLowerCase();
  if (!q) return files.slice(0, limit);
  const exactPrefix: string[] = [];
  const baseMatch: string[] = [];
  const subMatch: string[] = [];
  for (const f of files) {
    const low = f.toLowerCase();
    const base = low.slice(low.lastIndexOf("/") + 1);
    if (low.startsWith(q) || base.startsWith(q)) {
      exactPrefix.push(f);
    } else if (base.includes(q)) {
      baseMatch.push(f);
    } else if (low.includes(q)) {
      subMatch.push(f);
    }
  }
  return [...exactPrefix, ...baseMatch, ...subMatch].slice(0, limit);
}
