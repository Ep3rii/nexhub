import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { freePort, nonInteractiveArgs, openDb, PASSWORD_ENV, runSetup, tempRoot } from "./helpers/setup.ts";

// T041: uma segunda execução não altera .env, segredos, dados nem o admin (FR-005).

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

function snapshot(root: string) {
  const db = openDb(root);
  try {
    return {
      env: readFileSync(join(root, ".env"), "utf8"),
      users: db.prepare("SELECT * FROM access_users ORDER BY id").all(),
      settings: db
        .prepare("SELECT key, value, version FROM system_settings WHERE key NOT LIKE 'jobs.%' ORDER BY key")
        .all(),
      roles: db.prepare("SELECT * FROM access_roles ORDER BY id").all(),
    };
  } finally {
    db.close();
  }
}

describe("setup.mjs install idempotente", () => {
  it("reexecução preserva .env, segredos, admin e configurações", async () => {
    const t = tempRoot();
    cleanup = t.cleanup;
    const port = await freePort();
    const first = runSetup(t.root, nonInteractiveArgs(port), PASSWORD_ENV);
    expect(first.status, first.output).toBe(0);
    const before = snapshot(t.root);

    // outras opções e outras senhas não mudam nada numa instalação existente
    const second = runSetup(
      t.root,
      nonInteractiveArgs(port, ["--site-name=Outro Nome", "--admin-user=outro"]),
      {
        NEXHUB_SETUP_ADMIN_PASSWORD: "different-password-99",
        NEXHUB_SETUP_BACKUP_PASSWORD: "different-backup-99",
      },
    );
    expect(second.status, second.output).toBe(0);
    expect(second.output).toMatch(/Instalação existente/);
    expect(snapshot(t.root)).toEqual(before);

    // e funciona sem nenhuma senha
    const third = runSetup(t.root, ["install", "--non-interactive", "--skip-service"]);
    expect(third.status, third.output).toBe(0);
    expect(snapshot(t.root)).toEqual(before);
  });
});
