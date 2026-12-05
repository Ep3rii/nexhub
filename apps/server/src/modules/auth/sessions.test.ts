import { DEFAULT_SECURITY_PARAMS } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { DbHandle } from "../../core/db/connection.ts";
import { migrate } from "../../core/db/migrator.ts";
import type { AuthUser } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002.ts";
import { cleanupAuth, createSessionResolver, createSessionService } from "./sessions.ts";

function user(id: number): AuthUser {
  return {
    id,
    username: `u${id}`,
    displayName: `U ${id}`,
    role: { id: 1, name: "Administrador", isSystem: true },
    mustChangePassword: false,
  };
}

function setup() {
  const db = new DbHandle({ path: ":memory:" });
  migrate(db.get(), [{ module: "auth", migrations: [m001, m002] }]);
  let now = new Date("2026-12-02T10:00:00Z");
  const active = new Set([1, 2]);
  const services: Record<string, unknown> = {
    system: { get: () => ({ value: DEFAULT_SECURITY_PARAMS, version: 1 }) },
    access: { getAuthUser: (id: number) => (active.has(id) ? user(id) : null) },
  };
  const ctx = { db, clock: () => now, service: <T>(m: string) => services[m] as T };
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  const count = () => (db.get().prepare("SELECT count(*) AS n FROM auth_sessions").get() as { n: number }).n;
  return {
    db,
    active,
    advance,
    count,
    clock: () => now,
    sessions: createSessionService(ctx),
    resolver: createSessionResolver(ctx),
    cleanup: () => cleanupAuth(ctx),
  };
}

const META = { ip: "10.0.0.5", userAgent: "x".repeat(500) };
const MIN = 60_000;

describe("sessões", () => {
  it("grava só o hash do token e resolve o usuário com o CSRF da sessão", async () => {
    const t = setup();
    const s = t.sessions.create(1, META);
    const row = t.db.get().prepare("SELECT * FROM auth_sessions").get() as Record<string, string>;
    expect(row.id_hash).toBe(s.sessionId);
    expect(JSON.stringify(row)).not.toContain(s.token);
    expect(row.user_agent).toHaveLength(300);
    expect(s.maxAgeSeconds).toBe(DEFAULT_SECURITY_PARAMS.maxSessionHours * 3600);
    const info = await t.resolver.resolve(s.token, t.clock());
    expect(info).toMatchObject({
      sessionId: s.sessionId,
      csrfToken: s.csrfToken,
      channel: "panel",
      user: { id: 1 },
    });
    expect(await t.resolver.resolve("token-falso", t.clock())).toBeNull();
  });

  it("expira por inatividade e apaga a sessão", async () => {
    const t = setup();
    const s = t.sessions.create(1, META);
    t.advance(DEFAULT_SECURITY_PARAMS.idleMinutes * MIN - 1);
    expect(await t.resolver.resolve(s.token, t.clock())).not.toBeNull();
    t.advance(DEFAULT_SECURITY_PARAMS.idleMinutes * MIN);
    expect(await t.resolver.resolve(s.token, t.clock())).toBeNull();
    expect(t.count()).toBe(0);
  });

  it("expira pela duração máxima mesmo com uso contínuo", async () => {
    const t = setup();
    const s = t.sessions.create(1, META);
    const total = DEFAULT_SECURITY_PARAMS.maxSessionHours * 60;
    for (let m = 0; m < total - 60; m += 60) {
      t.advance(60 * MIN);
      expect(await t.resolver.resolve(s.token, t.clock())).not.toBeNull();
    }
    t.advance(60 * MIN);
    expect(await t.resolver.resolve(s.token, t.clock())).toBeNull();
  });

  it("atualiza last_seen_at no máximo uma vez por minuto", async () => {
    const t = setup();
    const s = t.sessions.create(1, META);
    const lastSeen = () =>
      (t.db.get().prepare("SELECT last_seen_at AS v FROM auth_sessions").get() as { v: string }).v;
    const first = lastSeen();
    t.advance(30_000);
    await t.resolver.resolve(s.token, t.clock());
    expect(lastSeen()).toBe(first);
    t.advance(30_000);
    await t.resolver.resolve(s.token, t.clock());
    expect(lastSeen()).toBe(t.clock().toISOString());
  });

  it("recusa e apaga a sessão de usuário desativado ou removido", async () => {
    const t = setup();
    const s = t.sessions.create(2, META);
    t.active.delete(2);
    expect(await t.resolver.resolve(s.token, t.clock())).toBeNull();
    expect(t.count()).toBe(0);
  });

  it("invalida por usuário (exceto a atual), uma a uma e todas", () => {
    const t = setup();
    const a = t.sessions.create(1, META);
    t.sessions.create(1, META);
    t.sessions.create(1, META);
    t.sessions.create(2, META);
    expect(t.sessions.invalidateUser(1, a.sessionId)).toBe(2);
    expect(t.count()).toBe(2);
    t.sessions.destroy(a.sessionId);
    expect(t.count()).toBe(1);
    expect(t.sessions.invalidateAll()).toBe(1);
  });

  it("a limpeza remove sessões vencidas, de usuários removidos, tentativas antigas e bloqueios vencidos", () => {
    const t = setup();
    t.sessions.create(1, META);
    t.sessions.create(2, META);
    t.active.delete(2);
    const db = t.db.get();
    db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('u:ana', ?, 0)").run(
      new Date(t.clock().getTime() - 25 * 3600_000).toISOString(),
    );
    db.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('ip:10.0.0.1', ?, 0)").run(
      t.clock().toISOString(),
    );
    db.prepare("INSERT INTO auth_lockouts (key, locked_until) VALUES ('u:ana', ?)").run(
      t.clock().toISOString(),
    );
    expect(t.cleanup()).toEqual({ sessions: 1, attempts: 1, lockouts: 1 });
    t.advance(DEFAULT_SECURITY_PARAMS.idleMinutes * MIN);
    expect(t.cleanup().sessions).toBe(1);
  });

  it("recusa chaves de tentativa fora do formato u:/ip:", () => {
    const t = setup();
    expect(() =>
      t.db.get().prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES ('ana', 'x', 0)").run(),
    ).toThrow();
  });
});
