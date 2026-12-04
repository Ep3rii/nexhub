// Build do servidor num único `dist/server.mjs` (T054, research R7): sem node_modules no pacote.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

await build({
  entryPoints: [join(here, "src", "main.ts")],
  outfile: join(root, "dist", "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  sourcemap: "linked",
  legalComments: "linked",
  logLevel: "warning",
  define: { __NEXHUB_APP_VERSION__: JSON.stringify(version) },
  // dependências CommonJS empacotadas em ESM ainda podem chamar `require`
  banner: {
    js: 'import { createRequire as __nexhubCreateRequire } from "node:module"; const require = __nexhubCreateRequire(import.meta.url);',
  },
});
console.log("dist/server.mjs gerado.");
