import { execFile } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface GitBranchInfo {
  isRepo: boolean;
  branch: string;
  dirty: boolean;
}

export interface GitSnapshot {
  ref: string;
  tree: string;
  commit: string;
}

export interface RevertResult {
  ok: boolean;
  filesAffected: string[];
  conflictMessage?: string;
}

async function runGit(
  cwd: string,
  args: string[],
  env?: Record<string, string>,
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
  });
}

function sanitizeRefSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "default";
}

async function getRepoRoot(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
    const root = stdout.trim();
    return root ? resolve(root) : null;
  } catch {
    return null;
  }
}

/** Check if cwd is inside a git worktree and return branch + dirty status. */
export async function getGitBranchInfo(cwd: string): Promise<GitBranchInfo> {
  try {
    const { stdout: top } = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
    if (top.trim() !== "true") {
      return { isRepo: false, branch: "", dirty: false };
    }
    const { stdout: branchOut } = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(
      () => ({ stdout: "HEAD" }),
    );
    const { stdout: statusOut } = await runGit(cwd, ["status", "--porcelain"]).catch(() => ({
      stdout: "",
    }));
    return {
      isRepo: true,
      branch: branchOut.trim() || "HEAD",
      dirty: statusOut.trim().length > 0,
    };
  } catch {
    return { isRepo: false, branch: "", dirty: false };
  }
}

/**
 * Snapshot the current working tree (tracked + untracked) into a private ref
 * `refs/thryd/<session>/<turn>-<phase>` using a temporary GIT_INDEX_FILE so
 * the user's real index, HEAD, and stash list are never touched.
 */
export async function createGitSnapshot(
  cwd: string,
  sessionID: string,
  turnID: string,
  phase: "before" | "after",
): Promise<GitSnapshot | null> {
  const tempDir = mkdtempSync(join(tmpdir(), "thryd-git-"));
  const tempIndex = join(tempDir, "index");

  try {
    const repoRoot = (await getRepoRoot(cwd)) ?? cwd;
    const env = { GIT_INDEX_FILE: tempIndex };
    // Seed from HEAD with zeroed stat cache (avoids racy-git stale stat hits from copying .git/index
    // when same-size edits land within the same 1-second tick, e.g. macOS Git with NO_NSEC).
    await runGit(repoRoot, ["read-tree", "HEAD"], env).catch(() => {
      // Unborn repository (no HEAD commit yet) — start from an empty temporary index.
    });
    await runGit(repoRoot, ["add", "-A"], env);
    const { stdout: treeOut } = await runGit(repoRoot, ["write-tree"], env);
    const tree = treeOut.trim();
    if (!tree) return null;

    const message = `thryd snapshot ${sessionID} ${turnID} (${phase})`;
    const { stdout: commitOut } = await runGit(repoRoot, ["commit-tree", tree, "-m", message]);
    const commit = commitOut.trim();
    const ref = `refs/thryd/${sanitizeRefSegment(sessionID)}/${sanitizeRefSegment(turnID)}-${phase}`;
    await runGit(repoRoot, ["update-ref", ref, commit]);
    return { ref, tree, commit };
  } catch {
    return null;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/** Compute the unified net diff between two snapshot trees. */
export async function getTreeDiff(
  cwd: string,
  beforeTree: string,
  afterTree: string,
): Promise<string> {
  try {
    const repoRoot = (await getRepoRoot(cwd)) ?? cwd;
    const { stdout } = await runGit(repoRoot, [
      "diff",
      "--no-ext-diff",
      "--binary",
      beforeTree,
      afterTree,
    ]);
    return stdout;
  } catch {
    return "";
  }
}

/** List file paths modified between two snapshot trees. */
export async function getChangedFiles(
  cwd: string,
  beforeTree: string,
  afterTree: string,
): Promise<string[]> {
  try {
    const repoRoot = (await getRepoRoot(cwd)) ?? cwd;
    const { stdout } = await runGit(repoRoot, ["diff", "--name-only", beforeTree, afterTree]);
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Safely revert only the changes introduced by a single turn.
 * Checks applicability cleanly first (`git apply --check --reverse`) from the
 * repository root and refuses with conflict details if later turns touched overlapping lines.
 */
export async function revertTurnDiff(
  cwd: string,
  beforeTree: string,
  afterTree: string,
): Promise<RevertResult> {
  const repoRoot = (await getRepoRoot(cwd)) ?? cwd;
  const [diffRes, filesRes] = await Promise.all([
    runGit(repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-color",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      beforeTree,
      afterTree,
    ]).catch(() => ({
      stdout: "",
    })),
    runGit(repoRoot, ["diff", "--name-only", beforeTree, afterTree]).catch(() => ({
      stdout: "",
    })),
  ]);
  const diff = diffRes.stdout;
  const filesAffected = filesRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!diff.trim()) {
    return { ok: true, filesAffected: [] };
  }
  if (/^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff)) {
    return {
      ok: false,
      filesAffected,
      conflictMessage: "Binary file changes cannot be auto-reverted cleanly with git apply.",
    };
  }

  const tempDir = mkdtempSync(join(tmpdir(), "thryd-patch-"));
  const patchFile = join(tempDir, "turn.patch");
  try {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(patchFile, diff, "utf8");

    try {
      await runGit(repoRoot, ["apply", "--check", "--reverse", patchFile]);
    } catch (err) {
      const stderr =
        err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
      return {
        ok: false,
        filesAffected,
        conflictMessage: stderr.trim() || "Patch reverse check failed due to later edits.",
      };
    }

    await runGit(repoRoot, ["apply", "--reverse", patchFile]);
    return { ok: true, filesAffected };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function toRepoLiteralPathspec(repoRoot: string, cwd: string, filePath: string): string | null {
  const canonicalize = (p: string): string => {
    try {
      return realpathSync.native(p);
    } catch {
      return resolve(p);
    }
  };
  const realRoot = canonicalize(repoRoot);
  const realCwd = canonicalize(cwd);
  const abs = resolve(realCwd, filePath);
  const rel = relative(realRoot, abs).replace(/\\/g, "/");
  if (!rel || rel === "." || rel.startsWith("../") || rel === ".." || isAbsolute(rel)) {
    return null;
  }
  return `:(literal)${rel}`;
}

/** Return the net unified diff for a single file between two tree SHAs (literal pathspec, safe against globs). */
export async function getPerFileTreeDiff(
  cwd: string,
  beforeTree: string,
  afterTree: string,
  filePath: string,
): Promise<string> {
  const repoRoot = await getRepoRoot(cwd);
  if (!repoRoot || !filePath.trim()) return "";
  const pathspec = toRepoLiteralPathspec(repoRoot, cwd, filePath);
  if (!pathspec) return "";
  try {
    const { stdout } = await runGit(repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-color",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      beforeTree,
      afterTree,
      "--",
      pathspec,
    ]);
    return stdout;
  } catch {
    return "";
  }
}

/**
 * Conflict-checked single-file revert between two tree SHAs.
 * Uses literal pathspec `:(literal)<relPath>` and `git apply --check --reverse` so metacharacters
 * like `[ab].ts` never match sibling files and later overlapping edits are never harmed.
 */
export async function revertSingleFileDiff(
  cwd: string,
  beforeTree: string,
  afterTree: string,
  filePath: string,
): Promise<RevertResult> {
  const repoRoot = await getRepoRoot(cwd);
  if (!repoRoot) {
    return { ok: false, filesAffected: [], conflictMessage: "Not inside a git repository." };
  }
  if (!filePath.trim()) {
    return { ok: false, filesAffected: [], conflictMessage: "No file path specified." };
  }
  const pathspec = toRepoLiteralPathspec(repoRoot, cwd, filePath);
  if (!pathspec) {
    return {
      ok: false,
      filesAffected: [],
      conflictMessage: `Path "${filePath}" is outside the git repository.`,
    };
  }

  let diff = "";
  try {
    const diffRes = await runGit(repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-color",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      beforeTree,
      afterTree,
      "--",
      pathspec,
    ]);
    diff = diffRes.stdout;
  } catch (err) {
    const stderr =
      err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
    return {
      ok: false,
      filesAffected: [],
      conflictMessage: stderr.trim() || `Could not compute diff for ${filePath}.`,
    };
  }
  if (!diff.trim()) {
    return { ok: true, filesAffected: [] };
  }
  if (/^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff)) {
    return {
      ok: false,
      filesAffected: [filePath],
      conflictMessage: `Binary file "${filePath}" cannot be auto-reverted cleanly with git apply.`,
    };
  }

  const tempDir = mkdtempSync(join(tmpdir(), "thryd-file-patch-"));
  const patchFile = join(tempDir, "file.patch");
  try {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(patchFile, diff, "utf8");
    try {
      await runGit(repoRoot, ["apply", "--check", "--reverse", patchFile]);
    } catch (err) {
      const stderr =
        err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
      return {
        ok: false,
        filesAffected: [filePath],
        conflictMessage: stderr.trim() || `Conflict reverting ${filePath} due to later edits.`,
      };
    }
    try {
      await runGit(repoRoot, ["apply", "--reverse", patchFile]);
    } catch (err) {
      const stderr =
        err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
      return {
        ok: false,
        filesAffected: [filePath],
        conflictMessage: stderr.trim() || `Failed to apply reverse patch for ${filePath}.`,
      };
    }
    return { ok: true, filesAffected: [filePath] };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/** Prune private `refs/thryd/*` refs older than maxAgeDays (0 deletes all). */
export async function gcGitSnapshots(cwd: string, maxAgeDays = 14): Promise<number> {
  try {
    const { stdout } = await runGit(cwd, [
      "for-each-ref",
      "--format=%(refname) %(committerdate:unix)",
      "refs/thryd",
    ]);
    const nowSec = Math.floor(Date.now() / 1000);
    const cutoff = nowSec - maxAgeDays * 86400;
    let deleted = 0;

    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [ref, tsStr] = trimmed.split(/\s+/);
      if (!ref) continue;
      const ts = Number.parseInt(tsStr ?? "0", 10);
      if (maxAgeDays <= 0 || (Number.isFinite(ts) && ts < cutoff)) {
        await runGit(cwd, ["update-ref", "-d", ref]).catch(() => undefined);
        deleted++;
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}
