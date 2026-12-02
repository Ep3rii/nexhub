#!/usr/bin/env node
// Gera common-passwords.data.ts a partir de common-passwords.txt (SecLists, licença MIT).
// O arquivo .ts permite embutir a lista no bundle e rodar em desenvolvimento sem leitura de disco.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../apps/server/src/core/crypto");
const words = [
  ...new Set(
    readFileSync(join(dir, "common-passwords.txt"), "utf8")
      .split(/\r?\n/)
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean),
  ),
];
const body = `// Gerado por scripts/gen-common-passwords.mjs — não editar.\n// Fonte: SecLists 10k-most-common.txt (MIT).\nexport const COMMON_PASSWORDS = ${JSON.stringify(words.join("\n"))};\n`;
writeFileSync(join(dir, "common-passwords.data.ts"), body);
console.log(`${words.length} senhas`);
