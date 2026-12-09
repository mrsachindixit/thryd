#!/usr/bin/env node
/**
 * Configures local repository Git hooks (`.githooks`) and line endings (`core.autocrlf=input`)
 * safely for any contributor or fork — without touching your existing git identity or `origin`
 * remote unless explicitly passed via flags.
 *
 * Usage:
 *   pnpm run setup:git
 *   node scripts/setup-git.mjs --name your-handle --email your-handle@users.noreply.github.com
 *   node scripts/setup-git.mjs --remote https://github.com/your-handle/thryd.git
 */

import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
};

const name = getArg("--name");
const email = getArg("--email");
const repoUrl = getArg("--remote");

function runGit(gitArgs) {
  execFileSync("git", gitArgs, { stdio: "inherit" });
}

console.log("Configuring local git hooks & line endings for thryd:");
console.log("  core.autocrlf  = input");
console.log("  core.hooksPath = .githooks");

runGit(["config", "--local", "core.autocrlf", "input"]);
runGit(["config", "--local", "core.hooksPath", ".githooks"]);

if (name) {
  console.log(`  user.name      = ${name}`);
  runGit(["config", "--local", "user.name", name]);
}
if (email) {
  console.log(`  user.email     = ${email}`);
  runGit(["config", "--local", "user.email", email]);
}
if (repoUrl) {
  console.log(`  origin         = ${repoUrl}`);
  try {
    execFileSync("git", ["remote", "get-url", "origin"], { stdio: "ignore" });
    runGit(["remote", "set-url", "origin", repoUrl]);
  } catch {
    runGit(["remote", "add", "origin", repoUrl]);
  }
}

console.log(
  "\nDone! Existing git identity and remotes were preserved unless explicitly overridden.",
);
