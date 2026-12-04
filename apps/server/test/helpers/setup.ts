import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "../../../../..");
export const SETUP = join(REPO_ROOT, "setup.mjs");
export const TLS_FIXTURES = join(REPO_ROOT, "apps/server/test/fixtures/tls");

export const ADMIN_PASSWORD = "unbelievable-horse-42";
export const BACKUP_PASSWORD = "backup-secret-phrase-77";

export interface SetupRun {
  status: number;
  stdout: string;
  stderr: string;
  output: string;
}

/** Roda `node setup.mjs ...` com `NEXHUB_SETUP_ROOT` apontando para um diretório temporário. */
export function runSetup(root: string, args: string[], env: Record<string, string> = {}): SetupRun {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !k.startsWith("NEXHUB_")) base[k] = v;
  const r = spawnSync(process.execPath, [SETUP, ...args], {
    cwd: root,
    env: { ...base, NO_COLOR: "1", NEXHUB_SETUP_ROOT: root, ...env },
    encoding: "utf8",
    timeout: 120_000,
  });
  const stdout = r.stdout ?? "";
  const stderr = r.stderr ?? "";
  return { status: r.status ?? -1, stdout, stderr, output: stdout + stderr };
}

export function tempRoot(): { root: string; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), "nexhub-setup-"));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Porta livre no momento (o instalador recusa porta ocupada). */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const srv = createServer();
    srv.once("error", fail);
    srv.listen(0, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => done(port));
    });
  });
}

export function nonInteractiveArgs(port: number, extra: string[] = []): string[] {
  return [
    "install",
    "--non-interactive",
    "--skip-service",
    "--site-name=Intranet Teste",
    `--port=${port}`,
    "--transport=http",
    "--public-origin=http://intranet.test:8020",
    "--data-dir=./data",
    "--admin-user=admin",
    "--admin-name=Administradora",
    ...extra,
  ];
}

export const PASSWORD_ENV = {
  NEXHUB_SETUP_ADMIN_PASSWORD: ADMIN_PASSWORD,
  NEXHUB_SETUP_BACKUP_PASSWORD: BACKUP_PASSWORD,
};

export function openDb(root: string): DatabaseSync {
  return new DatabaseSync(join(root, "data", "db", "app.sqlite"), { readOnly: true });
}

/** O processo de teste tem privilégio de root/Administrador? (mesma regra do setup.mjs) */
export function isPrivileged(): boolean {
  if (process.platform === "win32")
    return spawnSync("net", ["session"], { windowsHide: true, stdio: "ignore" }).status === 0;
  return typeof process.getuid === "function" && process.getuid() === 0;
}
