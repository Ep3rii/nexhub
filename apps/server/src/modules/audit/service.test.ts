import { describe, expect, it } from "vitest";
import { DbHandle } from "../../core/db/connection.ts";
import { migrate } from "../../core/db/migrator.ts";
import { m001 } from "./migrations/001.ts";
import { createAuditSink, withRetentionDelete } from "./service.ts";

function setup() {
  const db = new DbHandle({ path: ":memory:" });
  migrate(db.get(), [{ module: "audit", migrations: [m001] }]);
  const sink = createAuditSink({ db, clock: () => new Date("2026-12-02T10:00:00Z") });
  const rows = () =>
    db.get().prepare("SELECT * FROM audit_events ORDER BY id").all() as Record<string, unknown>[];
  return { db, sink, rows };
}

describe("audit.record", () => {
  it("grava o evento e usa `anônimo` sem sessão", () => {
    const { sink, rows } = setup();
    sink.record({ userId: null, username: "", action: "auth.login", outcome: "denied", ip: "10.0.0.1" });
    sink.record({
      userId: 3,
      username: "ana",
      action: "access.user.create",
      resource: "access.users",
      itemId: "9",
      outcome: "success",
    });
    const [a, b] = rows();
    expect(a).toMatchObject({
      username: "anônimo",
      user_id: null,
      ip: "10.0.0.1",
      outcome: "denied",
      at: "2026-12-02T10:00:00.000Z",
    });
    expect(b).toMatchObject({ username: "ana", user_id: 3, resource: "access.users", item_id: "9" });
  });

  it("nunca grava senhas, hashes ou tokens no summary", () => {
    const { sink, rows } = setup();
    const secret = "Senha-Muito-Secreta-123";
    sink.record({
      userId: 1,
      username: "admin",
      action: "access.user.update",
      outcome: "success",
      summary: {
        changed: ["displayName", "password"],
        password: secret,
        newPassword: secret,
        password_hash: "scrypt$abc",
        nested: { csrfToken: secret, backupPassphrase: secret, ok: "visível" },
        list: [{ senha: secret }],
      },
    });
    const summary = String(rows()[0]?.summary);
    expect(summary).not.toContain(secret);
    expect(summary).not.toContain("scrypt$abc");
    expect(JSON.parse(summary)).toMatchObject({
      changed: ["displayName", "password"],
      nested: { ok: "visível" },
    });
  });

  it("recusa outcome inválido", () => {
    const { sink } = setup();
    expect(() =>
      sink.record({ userId: null, username: "", action: "x", outcome: "talvez" as "success" }),
    ).toThrow();
  });
});

describe("audit_events é somente inserção", () => {
  it("recusa UPDATE e DELETE fora da retenção", () => {
    const { sink, db } = setup();
    sink.record({ userId: 1, username: "a", action: "x", outcome: "success" });
    expect(() => db.get().exec("UPDATE audit_events SET username = 'b'")).toThrow(/somente inserção/);
    expect(() => db.get().exec("DELETE FROM audit_events")).toThrow();
  });

  it("a rotina de retenção apaga, e o bloqueio volta depois", () => {
    const { sink, db, rows } = setup();
    sink.record({ userId: 1, username: "a", action: "x", outcome: "success" });
    sink.record({ userId: 1, username: "a", action: "y", outcome: "success" });
    withRetentionDelete(db.get(), () => db.get().exec("DELETE FROM audit_events WHERE action = 'x'"));
    expect(rows()).toHaveLength(1);
    expect(() => db.get().exec("DELETE FROM audit_events")).toThrow(/retenção/);
  });
});
