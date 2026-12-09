import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const PACKAGES_DIR = join(ROOT, "packages");

/** Allowed workspace dependencies per package (enforces ARCHITECTURE.md boundaries). */
const ALLOWED_WORKSPACE_DEPS = {
  core: [],
  "adapter-claude": ["@thryd/core"],
  "adapter-pi": ["@thryd/core"],
  "adapter-opencode": ["@thryd/core"],
  "adapter-agy": ["@thryd/core"],
  tui: ["@thryd/core"],
  "pi-thryd": ["@thryd/core"],
  "opencode-thryd": ["@thryd/core"],
  cli: [
    "@thryd/core",
    "@thryd/tui",
    "@thryd/adapter-claude",
    "@thryd/adapter-pi",
    "@thryd/adapter-opencode",
    "@thryd/adapter-agy",
  ],
};

const FORBIDDEN_IN_CORE = [
  "@thryd/tui",
  "@thryd/adapter-",
  "@thryd/cli",
  "setRawMode",
  "\\x1b[?1049h",
];

function collectTsFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "dist" && entry.name !== "node_modules") {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
      results.push(full);
    }
  }
  return results;
}

let errors = 0;

for (const [pkgDirName, allowed] of Object.entries(ALLOWED_WORKSPACE_DEPS)) {
  const pkgJsonPath = join(PACKAGES_DIR, pkgDirName, "package.json");
  if (!existsSync(pkgJsonPath)) continue;
  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
  const deps = {
    ...(pkgJson.dependencies ?? {}),
    ...(pkgJson.devDependencies ?? {}),
    ...(pkgJson.peerDependencies ?? {}),
  };

  for (const depName of Object.keys(deps)) {
    if (depName.startsWith("@thryd/") && !allowed.includes(depName)) {
      console.error(
        `Dependency violation in packages/${pkgDirName}: "${depName}" is not allowed (allowed: ${allowed.join(", ") || "none"})`,
      );
      errors++;
    }
  }

  const srcFiles = collectTsFiles(join(PACKAGES_DIR, pkgDirName, "src"));
  for (const file of srcFiles) {
    const content = readFileSync(file, "utf8");
    const importMatches = content.matchAll(/from\s+["'](@thryd\/[^"']+)["']/g);
    for (const m of importMatches) {
      const target = m[1];
      if (!allowed.includes(target)) {
        console.error(`Import violation in ${file}: "${target}" is not allowed`);
        errors++;
      }
    }

    if (pkgDirName === "core") {
      for (const token of FORBIDDEN_IN_CORE) {
        if (content.includes(token)) {
          console.error(`UI leakage in core (${file}): contains forbidden token "${token}"`);
          errors++;
        }
      }
    }
  }
}

if (errors > 0) {
  process.exit(1);
}
console.log("Dependency boundary check passed.");
