import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "esbuild";

const root = process.cwd();
const cliPkg = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8"));
const cliVersion = typeof cliPkg.version === "string" ? cliPkg.version : "0.1.0";
const rootLicense = join(root, "LICENSE");

// Copy root MIT LICENSE into each publishable package so every npm tarball includes it
for (const pkgDir of ["packages/cli", "packages/pi-thryd", "packages/opencode-thryd"]) {
  copyFileSync(rootLicense, join(root, pkgDir, "LICENSE"));
}

// 1. Standalone zero-dependency CLI bundle (`thryd`)
const cliOut = join(root, "packages/cli/dist/thryd.bundle.cjs");
mkdirSync(dirname(cliOut), { recursive: true });
await build({
  entryPoints: [join(root, "packages/cli/src/cli.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: cliOut,
  define: {
    __THRYD_VERSION__: JSON.stringify(cliVersion),
  },
  banner: {
    js: "#!/usr/bin/env node",
  },
  minify: false,
  sourcemap: true,
});
console.log(`Bundled standalone CLI (${cliVersion}) to ${cliOut}`);

// 2. Zero-dependency ESM bundle for `pi-thryd`
const piOut = join(root, "packages/pi-thryd/dist/index.bundle.js");
mkdirSync(dirname(piOut), { recursive: true });
await build({
  entryPoints: [join(root, "packages/pi-thryd/src/index.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: piOut,
  external: ["@mariozechner/pi-coding-agent"],
  minify: false,
  sourcemap: true,
});
console.log(`Bundled pi-thryd extension to ${piOut}`);

// 3. Zero-dependency ESM bundle for `opencode-thryd`
const ocOut = join(root, "packages/opencode-thryd/dist/index.bundle.js");
mkdirSync(dirname(ocOut), { recursive: true });
await build({
  entryPoints: [join(root, "packages/opencode-thryd/src/index.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: ocOut,
  external: ["@opencode-ai/plugin"],
  minify: false,
  sourcemap: true,
});
console.log(`Bundled opencode-thryd plugin to ${ocOut}`);
