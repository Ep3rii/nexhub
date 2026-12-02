#!/usr/bin/env node
// `npm run package` (T054): build do web e do servidor → release/modelo-intranet-<versão>.zip
// com dist/ (inclui THIRD-PARTY-LICENSES.txt), setup.mjs, scripts/setup/ e deploy/. Um único pacote para Windows e Linux.

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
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

/** Licenças das dependências de produção (transitivas) que vão dentro do bundle. */
function writeThirdPartyLicenses(outFile) {
  const seen = new Map();
  const resolvePkg = (dep, fromDir) => {
    for (let dir = fromDir; ; dir = dirname(dir)) {
      const candidate = join(dir, "node_modules", dep, "package.json");
      if (existsSync(candidate)) return dirname(candidate);
      if (dirname(dir) === dir) return null;
    }
  };
  const visit = (dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      if (dep.startsWith("@mi/")) continue;
      const depDir = resolvePkg(dep, dir);
      if (!depDir || seen.has(depDir)) continue;
      const depPkg = JSON.parse(readFileSync(join(depDir, "package.json"), "utf8"));
      const licenseFile = readdirSync(depDir).find((f) => /^(licen[cs]e|copying)/i.test(f));
      seen.set(depDir, {
        id: `${depPkg.name}@${depPkg.version}`,
        license: typeof depPkg.license === "string" ? depPkg.license : "desconhecida",
        text: licenseFile
          ? readFileSync(join(depDir, licenseFile), "utf8").trim()
          : "(sem arquivo de licença no pacote)",
      });
      visit(depDir);
    }
  };
  visit(join(root, "apps", "server"));
  visit(join(root, "apps", "web"));
  const entries = [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
  const rule = "=".repeat(72);
  const body = entries.map((e) => `${rule}\n${e.id} (${e.license})\n${rule}\n${e.text}\n`);
  writeFileSync(outFile, `Licenças de terceiros incluídas no Modelo Intranet\n\n${body.join("\n")}`);
}

console.log("1/4 build do web e do servidor…");
rmSync(join(root, "dist"), { recursive: true, force: true });
execSync("npm run build", { cwd: root, stdio: "inherit" });

console.log("2/4 WinSW (download com hash conferido)…");
await ensureWinsw(join(root, "deploy", "windows"));

console.log("3/4 licenças de terceiros…");
writeThirdPartyLicenses(join(root, "dist", "THIRD-PARTY-LICENSES.txt"));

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
    const rel = relative(root, p).replaceAll("\\", "/");
    return { name: `${name}/${rel}`, path: p, mode: /\.(mjs|sh)$/.test(rel) ? 0o755 : 0o644 };
  }),
);
const mb = (statSync(outFile).size / 1024 / 1024).toFixed(1);
console.log(`Pacote: ${relative(root, outFile)} (${mb} MB, ${include.length} arquivos)`);
