import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_IP_RANGES } from "@nexhub/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyPassword } from "../src/core/crypto/password.ts";
import {
  freePort,
  isPrivileged,
  nonInteractiveArgs,
  openDb,
  PASSWORD_ENV,
  runSetup,
  tempRoot,
} from "./helpers/setup.ts";

// T069c: `reset-ip-ranges` e `reset-admin-password` pelo setup.mjs, executados pelo servidor
// (`--recover`), auditados e recusados com restauração pendente (FR-010b/FR-018).

let root: string;
let cleanup: () => void;

beforeAll(async () => {
  const t = tempRoot();
  root = t.root;
  cleanup = t.cleanup;
  const r = runSetup(root, nonInteractiveArgs(await freePort()), PASSWORD_ENV);
  expect(r.status, r.output).toBe(0);
}, 180_000);

afterAll(() => cleanup?.());

function writable(): DatabaseSync {
  return new DatabaseSync(join(root, "data", "db", "app.sqlite"));
}

function query<T>(sql: string, ...params: (string | number)[]): T[] {
  const db = openDb(root);
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

function audit(action: string) {
  return query<{ username: string; outcome: string; summary: string }>(
    "SELECT username, outcome, summary FROM audit_events WHERE action = ? ORDER BY id",
    action,
  );
}

describe("setup.mjs reset-admin-password", () => {
  it("exige --user", () => {
    const r = runSetup(root, ["reset-admin-password", "--skip-service"]);
    expect(r.status).toBe(1);
    expect(r.output).toMatch(/--user=<usuário>/);
  });

  it("recusa quem não é administrador ativo e registra a tentativa", () => {
    const r = runSetup(root, ["reset-admin-password", "--user=fulano", "--skip-service"]);
    expect(r.status, r.output).toBe(1);
    expect(r.output).toMatch(/"fulano" não é um administrador ativo/);
    const denied = audit("auth.admin_password_reset").filter((e) => e.outcome === "denied");
    expect(denied).toHaveLength(1);
    expect(denied[0]?.username).toBe("recuperação local");
  });

  it("gera senha temporária válida, exige troca, encerra sessões e desfaz o bloqueio", async () => {
    const [admin] = query<{ id: number; password_hash: string }>(
      "SELECT id, password_hash FROM access_users WHERE username = 'admin'",
    );
    const db = writable();
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    db.prepare(
      "INSERT INTO auth_sessions (id_hash, user_id, csrf_token, created_at, last_seen_at, expires_at) VALUES ('s1', ?, 'c', ?, ?, ?)",
    ).run(admin?.id ?? 0, now, now, later);
    db.prepare("INSERT INTO auth_lockouts (key, locked_until) VALUES ('u:admin', ?)").run(later);
    db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('u:admin', ?, 0)").run(now);
    db.close();

    const r = runSetup(root, ["reset-admin-password", "--user=admin", "--skip-service"]);
    expect(r.status, r.output).toBe(0);
    const password = /Senha temporária de "admin": (\S+)/.exec(r.stdout)?.[1] ?? "";
    expect(password.length).toBeGreaterThanOrEqual(12);
    expect(r.output).toMatch(/Sessões abertas encerradas: 1\./);

    const [after] = query<{ password_hash: string; must_change_password: number }>(
      "SELECT password_hash, must_change_password FROM access_users WHERE username = 'admin'",
    );
    expect(after?.password_hash).not.toBe(admin?.password_hash);
    expect(after?.must_change_password).toBe(1);
    expect((await verifyPassword(password, after?.password_hash ?? "")).ok).toBe(true);
    expect(query("SELECT * FROM auth_sessions WHERE user_id = ?", admin?.id ?? 0)).toHaveLength(0);
    expect(query("SELECT * FROM auth_lockouts WHERE key = 'u:admin'")).toHaveLength(0);
    expect(query("SELECT * FROM auth_login_attempts WHERE key = 'u:admin' AND success = 0")).toHaveLength(0);

    const ok = audit("auth.admin_password_reset").filter((e) => e.outcome === "success");
    expect(ok).toHaveLength(1);
    expect(JSON.parse(ok[0]?.summary ?? "{}")).toEqual({ usuario: "admin", sessoesEncerradas: 1 });
    // a senha nunca vai para a auditoria nem para o log
    expect(ok[0]?.summary).not.toContain(password);
  }, 60_000);
});

describe("setup.mjs reset-ip-ranges", () => {
  it("volta às faixas padrão com nova versão e auditoria", () => {
    const db = writable();
    db.prepare("UPDATE system_settings SET value = ? WHERE key = 'access.ipRanges'").run(
      JSON.stringify([{ cidr: "203.0.113.0/24", description: "Errada" }]),
    );
    db.close();
    const [before] = query<{ version: number }>(
      "SELECT version FROM system_settings WHERE key = 'access.ipRanges'",
    );

    const r = runSetup(root, ["reset-ip-ranges", "--skip-service"]);
    expect(r.status, r.output).toBe(0);
    expect(r.output).toMatch(/restauradas para o padrão/);

    const [after] = query<{ value: string; version: number }>(
      "SELECT value, version FROM system_settings WHERE key = 'access.ipRanges'",
    );
    expect(JSON.parse(after?.value ?? "[]")).toEqual(DEFAULT_IP_RANGES);
    expect(after?.version).toBe((before?.version ?? 0) + 1);
    const events = audit("settings.ip_ranges_reset");
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]?.summary ?? "{}").antes).toEqual(["203.0.113.0/24"]);
  });

  it("recusa enquanto houver restauração pendente", () => {
    writeFileSync(join(root, "data", "restore.journal"), "{}");
    const r = runSetup(root, ["reset-ip-ranges", "--skip-service"]);
    expect(r.status).toBe(1);
    expect(r.output).toMatch(/restauração pendente/);
  });
});

// T119(d): sem --skip-service, os comandos reset-* exigem privilégio como os demais
describe.skipIf(isPrivileged())("setup.mjs reset-* sem privilégio", () => {
  it("reset-ip-ranges sai com código 2 e o comando a repetir", () => {
    const r = runSetup(root, ["reset-ip-ranges"]);
    expect(r.status, r.output).toBe(2);
    expect(r.output).toContain("node setup.mjs reset-ip-ranges");
  });

  it("reset-admin-password sai com código 2 e repete o --user", () => {
    const r = runSetup(root, ["reset-admin-password", "--user=admin"]);
    expect(r.status, r.output).toBe(2);
    expect(r.output).toContain("node setup.mjs reset-admin-password --user=admin");
  });
});
