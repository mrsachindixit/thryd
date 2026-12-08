import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "esbuild";

const outFile = join(process.cwd(), "packages/cli/dist/thryd.bundle.cjs");
mkdirSync(dirname(outFile), { recursive: true });

await build({
  entryPoints: [join(process.cwd(), "packages/cli/src/cli.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: outFile,
  banner: {
    js: "#!/usr/bin/env node",
  },
  minify: false,
  sourcemap: true,
});

console.log(`Bundled standalone CLI to ${outFile}`);
