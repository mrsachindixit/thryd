import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "esbuild";

const root = process.cwd();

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
  banner: {
    js: "#!/usr/bin/env node",
  },
  minify: false,
  sourcemap: true,
});
console.log(`Bundled standalone CLI to ${cliOut}`);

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
