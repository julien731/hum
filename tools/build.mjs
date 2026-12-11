// Bundles the CLI into plugin/scripts/hum.js: one file, no dependencies to install.

import { chmod, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(await readFile(join(root, "plugin/package.json"), "utf8"));
const outfile = join(root, "plugin/scripts/hum.js");

await build({
  entryPoints: [join(root, "src/cli/index.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Some bundled libraries are CommonJS and call require(); an ES module has none by default.
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __humCreateRequire } from "node:module";',
      "const require = __humCreateRequire(import.meta.url);",
    ].join("\n"),
  },
  define: { __HUM_VERSION__: JSON.stringify(manifest.version) },
  legalComments: "inline",
  logLevel: "warning",
});
await chmod(outfile, 0o755);
console.log(`Built ${outfile} (${manifest.version})`);
