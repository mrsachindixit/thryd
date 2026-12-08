#!/usr/bin/env node
/**
 * Configures local repository Git identity, hooks, line endings, and remote
 * so commits strictly use your personal GitHub identity (never a global/work email).
 *
 * Usage:
 *   pnpm run setup:git
 *   node scripts/setup-git.mjs --name mrsachindixit --email mrsachindixit@users.noreply.github.com
 */

import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const name = getArg("--name", "mrsachindixit");
const email = getArg("--email", "mrsachindixit@users.noreply.github.com");
const repoUrl = getArg("--remote", "https://github.com/mrsachindixit/thryd.git");

function runGit(gitArgs) {
  execFileSync("git", gitArgs, { stdio: "inherit" });
}

console.log("Configuring local git identity for thryd:");
console.log(`  user.name     = ${name}`);
console.log(`  user.email    = ${email}`);
console.log("  core.hooksPath = .githooks");
console.log(`  origin        = ${repoUrl}`);

runGit(["config", "--local", "user.name", name]);
runGit(["config", "--local", "user.email", email]);
runGit(["config", "--local", "core.autocrlf", "input"]);
runGit(["config", "--local", "core.hooksPath", ".githooks"]);

try {
  execFileSync("git", ["remote", "get-url", "origin"], { stdio: "ignore" });
  runGit(["remote", "set-url", "origin", repoUrl]);
} catch {
  runGit(["remote", "add", "origin", repoUrl]);
}

console.log("\nDone! Local git configuration verified:");
runGit(["config", "--local", "--list"]);
