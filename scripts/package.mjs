#!/usr/bin/env node
// `npm run package` (T054): build do web e do servidor → release/modelo-intranet-<versão>.zip
// com dist/, LICENSES/ (avisos de terceiros, T113), setup.mjs, scripts/setup/ e deploy/. Um único
// pacote para Windows e Linux.

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLicenses } from "./licenses.mjs";
import { ensureWinsw } from "./winsw.mjs";
import { writeZip } from "./zip.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const name = `modelo-intranet-${version}`;

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(p);
    else yield p;
  }
}

/** Templates e scripts que rodam no Linux não podem ter CRLF (quebraria o systemd/shebang). */
function assertNoCrlf(paths) {
  const bad = paths.filter((p) => {
    const rel = relative(root, p).replaceAll("\\", "/");
    const mustBeLf =
      rel.startsWith("deploy/linux/") || rel.startsWith("deploy/docker/") || /\.(mjs|sh)$/.test(rel);
    return mustBeLf && readFileSync(p).includes("\r\n");
  });
  if (bad.length > 0) {
    throw new Error(
      `Arquivos com CRLF no pacote (configure eol=lf):\n${bad.map((p) => `  ${p}`).join("\n")}`,
    );
  }
}

console.log("1/4 build do web e do servidor…");
rmSync(join(root, "dist"), { recursive: true, force: true });
execSync("npm run build", { cwd: root, stdio: "inherit" });

console.log("2/4 WinSW (download com hash conferido)…");
await ensureWinsw(join(root, "deploy", "windows"));

console.log("3/4 licenças de terceiros…");
console.log(`   ${writeLicenses(root, join(root, "dist", "LICENSES"))} componentes em LICENSES/`);

console.log("4/4 zip…");
const include = [
  join(root, "setup.mjs"),
  ...[...files(join(root, "dist"))],
  ...[...files(join(root, "scripts", "setup"))],
  ...[...files(join(root, "deploy"))],
];
for (const extra of ["README.md", "LICENSE"])
  if (existsSync(join(root, extra))) include.push(join(root, extra));
assertNoCrlf(include);

const outDir = join(root, "release");
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${name}.zip`);
writeZip(
  outFile,
  include.map((p) => {
    // dist/LICENSES/ vai para a raiz do pacote
    const rel = relative(root, p)
      .replaceAll("\\", "/")
      .replace(/^dist\/LICENSES\//, "LICENSES/");
    return { name: `${name}/${rel}`, path: p, mode: /\.(mjs|sh)$/.test(rel) ? 0o755 : 0o644 };
  }),
);
const mb = (statSync(outFile).size / 1024 / 1024).toFixed(1);
console.log(`Pacote: ${relative(root, outFile)} (${mb} MB, ${include.length} arquivos)`);
