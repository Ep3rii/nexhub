#!/usr/bin/env node
// Avisos de terceiros (T113): `LICENSES/` com um arquivo por componente que vai no produto
// (dependências de produção do servidor e do navegador, transitivas, e o WinSW) e um índice.
// Usado pelo empacotador (zip) e pela imagem Docker.
//
//   node scripts/licenses.mjs [pasta-de-saída]   (padrão: dist/LICENSES)

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WINSW_VERSION } from "./winsw.mjs";

/** Pacote MIT publicado sem o arquivo de licença: texto padrão da MIT com o autor declarado. */
function mitText(pkg) {
  const author = typeof pkg.author === "string" ? pkg.author : (pkg.author?.name ?? "os autores do pacote");
  return [
    `(O pacote declara a licença MIT no package.json, mas não traz o arquivo; texto padrão da MIT.)`,
    "",
    "MIT License",
    "",
    `Copyright (c) ${author.replace(/\s*<[^>]*>/, "")}`,
    "",
    "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and",
    'associated documentation files (the "Software"), to deal in the Software without restriction,',
    "including without limitation the rights to use, copy, modify, merge, publish, distribute,",
    "sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is",
    "furnished to do so, subject to the following conditions:",
    "",
    "The above copyright notice and this permission notice shall be included in all copies or",
    "substantial portions of the Software.",
    "",
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT',
    "NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND",
    "NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,",
    "DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT",
    "OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.",
  ].join("\n");
}

const safeFile = (id) => id.replace(/^@/, "").replace(/[/\\:*?"<>|]/g, "__");

/**
 * `LICENSES/` (T113): um arquivo por componente de terceiros que vai no pacote (dependências de
 * produção do servidor e do navegador, transitivas, e o WinSW) e o índice `LEIA-ME.txt`.
 */
export function writeLicenses(root, outDir) {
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
          : depPkg.license === "MIT"
            ? mitText(depPkg)
            : "(sem arquivo de licença no pacote)",
      });
      visit(depDir);
    }
  };
  visit(join(root, "apps", "server"));
  visit(join(root, "apps", "web"));
  const entries = [...seen.values()];
  entries.push({
    id: `WinSW@${WINSW_VERSION}`,
    license: "MIT",
    text: readFileSync(join(root, "deploy", "windows", "LICENSE-WinSW.txt"), "utf8").trim(),
  });
  entries.sort((a, b) => a.id.localeCompare(b.id));

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const e of entries) {
    writeFileSync(join(outDir, `${safeFile(e.id)}.txt`), `${e.id} (${e.license})\n\n${e.text}\n`);
  }
  const index = entries.map((e) => `- ${e.id} — ${e.license} — ${safeFile(e.id)}.txt`).join("\n");
  writeFileSync(
    join(outDir, "LEIA-ME.txt"),
    "Componentes de terceiros incluídos no Modelo Intranet e suas licenças.\n" +
      `O texto completo de cada licença está no arquivo indicado.\n\n${index}\n`,
  );
  const missing = entries.filter((e) => e.text.startsWith("(sem arquivo"));
  if (missing.length)
    console.warn(`   aviso: sem texto de licença para ${missing.map((e) => e.id).join(", ")}`);
  return entries.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const out = resolve(process.argv[2] ?? join(root, "dist", "LICENSES"));
  console.log(`${writeLicenses(root, out)} componentes em ${out}`);
}
