#!/usr/bin/env node
// `npm run dev` (T055a): ambiente de desenvolvimento.
// Na primeira execução gera `.env.development` e roda o bootstrap (admin com senha impressa uma
// única vez); depois sobe o servidor com `node --watch` e o Vite em paralelo.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newSecret } from "./setup/env-file.mjs";
import { bootstrap } from "./setup/server-call.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env.development");
const serverSource = join(root, "apps", "server", "src", "main.ts");
// senha aleatória legível, longe das listas de senhas comuns
const password = () => `dev-${randomBytes(9).toString("base64url")}`;

if (!existsSync(envFile)) {
  writeFileSync(
    envFile,
    [
      "# Gerado por scripts/dev.mjs: só para desenvolvimento local.",
      "NEXHUB_TRANSPORT=http",
      "NEXHUB_HOST=127.0.0.1",
      "NEXHUB_PORT=8020",
      "NEXHUB_DATA_DIR=./.data",
      "NEXHUB_PUBLIC_ORIGIN=http://localhost:5173",
      `NEXHUB_SESSION_SECRET=${newSecret()}`,
      `NEXHUB_BACKUP_SIGNING_SEED=${newSecret()}`,
      "NEXHUB_LOG_LEVEL=debug",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  console.log("Criado .env.development.");
} else {
  // arquivos gerados antes da troca de nome (2026-12-04) usam o prefixo antigo MI_: renomeia as
  // chaves e mantém os valores (segredos e banco de desenvolvimento continuam valendo)
  const current = readFileSync(envFile, "utf8");
  const migrated = current.replace(/^MI_(?=[A-Z])/gm, "NEXHUB_");
  if (migrated !== current) {
    writeFileSync(envFile, migrated, { mode: 0o600 });
    console.log("Atualizado .env.development: variáveis MI_* renomeadas para NEXHUB_*.");
  }
}

// idempotente: na primeira vez cria admin e keyring; depois só aplica migrações
const adminPassword = password();
const backupPassword = `${password()}-backup`;
const result = bootstrap({
  envFile,
  root,
  entry: serverSource,
  noDrop: true,
  input: {
    siteName: "Nexhub (desenvolvimento)",
    admin: { username: "admin", displayName: "Administrador", password: adminPassword },
    backupPassword,
  },
});
if (result.adminCreated) {
  console.log("\n  Administrador de desenvolvimento (anote, não será mostrado de novo):");
  console.log("    usuário: admin");
  console.log(`    senha:   ${adminPassword}`);
  console.log(`    senha de backup: ${backupPassword}\n`);
}

const children = [
  spawn(process.execPath, ["--watch", serverSource, `--env=${envFile}`], { cwd: root, stdio: "inherit" }),
  spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js")], {
    cwd: join(root, "apps", "web"),
    stdio: "inherit",
  }),
];
console.log(
  "Servidor: http://127.0.0.1:8020   Interface: http://localhost:5173   Painel: http://localhost:5173/#/admin",
);

let exiting = false;
const stopAll = (code = 0) => {
  if (exiting) return;
  exiting = true;
  for (const c of children) if (c.exitCode === null) c.kill();
  process.exitCode = code;
};
for (const c of children) c.on("exit", (code) => stopAll(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => stopAll(0));
