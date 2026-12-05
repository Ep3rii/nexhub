import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../../test/helpers/app.ts";
import { migrate } from "../../../core/db/migrator.ts";
import type { SessionService } from "../../service-contracts.ts";
import { m001 } from "./001.ts";
import { m002 } from "./002.ts";

// T014: migração `auth` 002 (data-model.md da 002, "Alterações em tabelas da fase 001").

const AT = "2026-12-01T10:00:00.000Z";

function dbAt001() {
  const db = new DatabaseSync(":memory:");
  migrate(db, [{ module: "auth", migrations: [m001] }]);
  db.prepare(
    `INSERT INTO auth_sessions (id_hash, user_id, csrf_token, created_at, last_seen_at, expires_at)
     VALUES ('h1', 1, 'c1', ?, ?, ?)`,
  ).run(AT, AT, AT);
  db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('u:maria', ?, 0)").run(AT);
  db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('u:joao', ?, 1)").run(AT);
  db.prepare("INSERT INTO auth_lockouts (key, locked_until) VALUES ('u:maria', ?)").run(AT);
  return db;
}

describe("migração auth 002", () => {
  it("sessões antigas ficam panel; tentativas e bloqueios são copiados", () => {
    const db = dbAt001();
    migrate(db, [{ module: "auth", migrations: [m001, m002] }]);
    expect(db.prepare("SELECT id_hash, channel FROM auth_sessions").all()).toEqual([
      { id_hash: "h1", channel: "panel" },
    ]);
    expect(db.prepare("SELECT key, at, success FROM auth_login_attempts ORDER BY id").all()).toEqual([
      { key: "u:maria", at: AT, success: 0 },
      { key: "u:joao", at: AT, success: 1 },
    ]);
    expect(db.prepare("SELECT key, locked_until FROM auth_lockouts").all()).toEqual([
      { key: "u:maria", locked_until: AT },
    ]);
    // o índice da 001 continua
    const idx = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'auth_login_attempts'")
      .all() as Array<{ name: string }>;
    expect(idx.map((i) => i.name)).toContain("auth_login_attempts_key_at");
  });

  it("CHECK aceita s: e recusa canal e prefixo desconhecidos", () => {
    const db = dbAt001();
    migrate(db, [{ module: "auth", migrations: [m001, m002] }]);
    db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('s:maria', ?, 0)").run(AT);
    db.prepare("INSERT INTO auth_lockouts (key, locked_until) VALUES ('s:maria', ?)").run(AT);
    // os prefixos da 001 continuam aceitos
    db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('ip:10.0.0.1', ?, 0)").run(AT);
    db.prepare("INSERT INTO auth_lockouts (key, locked_until) VALUES ('ip:10.0.0.1', ?)").run(AT);
    db.prepare(
      `INSERT INTO auth_sessions (id_hash, user_id, csrf_token, channel, created_at, last_seen_at, expires_at)
       VALUES ('h2', 1, 'c2', 'site', ?, ?, ?)`,
    ).run(AT, AT, AT);
    expect(() =>
      db
        .prepare(
          `INSERT INTO auth_sessions (id_hash, user_id, csrf_token, channel, created_at, last_seen_at, expires_at)
           VALUES ('h3', 1, 'c3', 'outro', ?, ?, ?)`,
        )
        .run(AT, AT, AT),
    ).toThrow(/CHECK/);
    expect(() =>
      db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('x:maria', ?, 0)").run(AT),
    ).toThrow(/CHECK/);
    expect(() =>
      db.prepare("INSERT INTO auth_lockouts (key, locked_until) VALUES ('x:maria', ?)").run(AT),
    ).toThrow(/CHECK/);
  });

  it("antes da 002 o prefixo s: era recusado (a recriação é necessária)", () => {
    const db = dbAt001();
    expect(() =>
      db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('s:maria', ?, 0)").run(AT),
    ).toThrow(/CHECK/);
  });

  it("a sessão grava o canal na criação (padrão panel) e o resolvedor o devolve", async () => {
    const t = await createTestApp();
    const user = await t.createUser({ role: [] });
    const svc = t.ctx.service<SessionService>("auth");
    const panel = svc.create(user.id, { ip: "127.0.0.1", userAgent: "vitest" });
    const site = svc.create(user.id, { ip: "127.0.0.1", userAgent: "vitest", channel: "site" });
    const rows = t.db
      .get()
      .prepare("SELECT id_hash, channel FROM auth_sessions WHERE user_id = ? ORDER BY channel")
      .all(user.id) as Array<{ id_hash: string; channel: string }>;
    expect(rows).toEqual([
      { id_hash: panel.sessionId, channel: "panel" },
      { id_hash: site.sessionId, channel: "site" },
    ]);
    const resolved = await t.ctx.providers.sessionResolver.resolve(site.token, t.clock.now());
    expect(resolved?.channel).toBe("site");
    expect((await t.ctx.providers.sessionResolver.resolve(panel.token, t.clock.now()))?.channel).toBe(
      "panel",
    );
  });
});
