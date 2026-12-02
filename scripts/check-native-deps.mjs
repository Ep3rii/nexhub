#!/usr/bin/env node
// Constituição II: falha se alguma dependência de PRODUÇÃO tiver código nativo.
// Percorre a árvore a partir das `dependencies` dos workspaces (ferramentas de dev ficam fora).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

function workspaceDirs() {
  const pkg = readJson(join(root, "package.json"));
  const dirs = [];
  for (const pattern of pkg.workspaces ?? []) {
    const base = join(root, pattern.replace(/\/\*$/, ""));
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      const d = join(base, name);
      if (existsSync(join(d, "package.json"))) dirs.push(d);
    }
  }
  return dirs;
}

function resolvePkg(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, "node_modules", name, "package.json");
    if (existsSync(candidate)) return dirname(candidate);
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function hasNodeFiles(dir, depth = 0) {
  if (depth > 6) return false;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (hasNodeFiles(p, depth + 1)) return true;
    } else if (entry.endsWith(".node") || entry === "binding.gyp") {
      return true;
    }
  }
  return false;
}

const problems = [];
const seen = new Set();
const queue = [];
for (const ws of workspaceDirs()) {
  const pkg = readJson(join(ws, "package.json"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push([dep, ws]);
}
while (queue.length) {
  const [name, from] = queue.shift();
  const dir = resolvePkg(name, from);
  if (!dir) {
    problems.push(`${name}: não instalado (rode npm ci)`);
    continue;
  }
  if (seen.has(dir)) continue;
  seen.add(dir);
  const pkg = readJson(join(dir, "package.json"));
  if (pkg.workspaces || dir.startsWith(join(root, "packages")) || dir.startsWith(join(root, "apps"))) {
    // workspace local: só segue as dependências
  } else {
    const scripts = Object.values(pkg.scripts ?? {}).join(" ");
    if (pkg.gypfile || /node-gyp|prebuild/.test(scripts) || hasNodeFiles(dir)) {
      problems.push(`${pkg.name}@${pkg.version}: contém código nativo`);
    }
  }
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) queue.push([dep, dir]);
}

if (problems.length) {
  console.error("Dependências nativas encontradas (proibidas pela Constituição II):");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OK: ${seen.size} pacotes de produção verificados, nenhum nativo.`);
