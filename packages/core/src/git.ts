import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    const { stdout: gitDirOut } = await runGit(cwd, ["rev-parse", "--git-dir"]);
    const gitDir = join(cwd, gitDirOut.trim());
    const realIndex = join(gitDir, "index");
    if (existsSync(realIndex)) {
      copyFileSync(realIndex, tempIndex);
    }

    const env = { GIT_INDEX_FILE: tempIndex };
    await runGit(cwd, ["add", "-A"], env);
    const { stdout: treeOut } = await runGit(cwd, ["write-tree"], env);
    const tree = treeOut.trim();
    if (!tree) return null;

    const message = `thryd snapshot ${sessionID} ${turnID} (${phase})`;
    const { stdout: commitOut } = await runGit(cwd, ["commit-tree", tree, "-m", message]);
    const commit = commitOut.trim();
    const ref = `refs/thryd/${sanitizeRefSegment(sessionID)}/${sanitizeRefSegment(turnID)}-${phase}`;
    await runGit(cwd, ["update-ref", ref, commit]);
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
    const { stdout } = await runGit(cwd, ["diff", "--no-ext-diff", beforeTree, afterTree]);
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
    const { stdout } = await runGit(cwd, ["diff", "--name-only", beforeTree, afterTree]);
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
 * Checks applicability cleanly first (`git apply --check --reverse`) and refuses
 * with conflict details if later turns touched overlapping lines.
 */
export async function revertTurnDiff(
  cwd: string,
  beforeTree: string,
  afterTree: string,
): Promise<RevertResult> {
  const diff = await getTreeDiff(cwd, beforeTree, afterTree);
  const filesAffected = await getChangedFiles(cwd, beforeTree, afterTree);
  if (!diff.trim()) {
    return { ok: true, filesAffected: [] };
  }

  const tempDir = mkdtempSync(join(tmpdir(), "thryd-patch-"));
  const patchFile = join(tempDir, "turn.patch");
  try {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(patchFile, diff, "utf8");

    try {
      await runGit(cwd, ["apply", "--check", "--reverse", patchFile]);
    } catch (err) {
      const stderr =
        err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
      return {
        ok: false,
        filesAffected,
        conflictMessage: stderr.trim() || "Patch reverse check failed due to later edits.",
      };
    }

    await runGit(cwd, ["apply", "--reverse", patchFile]);
    return { ok: true, filesAffected };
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
