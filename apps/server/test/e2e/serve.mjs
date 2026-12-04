// Servidor dos testes E2E e de acessibilidade: instala o build (`dist/`) num diretório
// temporário com o próprio `setup.mjs` (como num servidor de verdade) e sobe o servidor.
// Uso: node apps/server/test/e2e/serve.mjs <raiz-temporária> <porta>
// Exige `npm run build` antes.

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { E2E_ADMIN, E2E_BACKUP_PASSWORD } from "./env.ts";

const repo = resolve(fileURLToPath(import.meta.url), "../../../../..");
const [root, port] = process.argv.slice(2);
if (!root || !port) throw new Error("uso: serve.mjs <raiz> <porta>");

if (
  !existsSync(join(repo, "dist", "server.mjs")) ||
  !existsSync(join(repo, "dist", "public", "index.html"))
) {
  console.error('dist/ incompleto: rode "npm run build" antes dos testes E2E.');
  process.exit(1);
}

rmSync(root, { recursive: true, force: true });
mkdirSync(join(root, "scripts"), { recursive: true });
cpSync(join(repo, "dist"), join(root, "dist"), { recursive: true });
cpSync(join(repo, "setup.mjs"), join(root, "setup.mjs"));
cpSync(join(repo, "scripts", "setup"), join(root, "scripts", "setup"), { recursive: true });

const env = {};
for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("NEXHUB_")) env[k] = v;

const install = spawnSync(
  process.execPath,
  [
    "setup.mjs",
    "install",
    "--non-interactive",
    "--skip-service",
    "--site-name=Intranet E2E",
    `--port=${port}`,
    "--transport=http",
    `--public-origin=http://localhost:${port}`,
    "--data-dir=./data",
    `--admin-user=${E2E_ADMIN.username}`,
    `--admin-name=${E2E_ADMIN.displayName}`,
  ],
  {
    cwd: root,
    env: {
      ...env,
      NEXHUB_SETUP_ROOT: root,
      NEXHUB_SETUP_ADMIN_PASSWORD: E2E_ADMIN.password,
      NEXHUB_SETUP_BACKUP_PASSWORD: E2E_BACKUP_PASSWORD,
    },
    encoding: "utf8",
  },
);
if (install.status !== 0) {
  console.error(install.stdout, install.stderr);
  process.exit(1);
}

// Sem backup automático nos testes: com o padrão (02:00, recupera atraso de até 12 h), ele
// rodaria ao subir conforme a hora do dia e mudaria a lista de backups dos testes.
{
  const db = new DatabaseSync(join(root, "data", "db", "app.sqlite"));
  db.prepare(
    `INSERT INTO system_settings (key, value, version, updated_at) VALUES ('backup.schedule', ?, 1, ?)
     ON CONFLICT (key) DO UPDATE SET value = json_set(value, '$.enabled', json('false')), version = version + 1`,
  ).run(JSON.stringify({ enabled: false, time: "02:00", retentionDays: 14 }), new Date().toISOString());
  db.close();
}

const server = spawn(process.execPath, [join("dist", "server.mjs"), "--env=.env"], {
  cwd: root,
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill());
server.on("exit", (code) => process.exit(code ?? 0));
