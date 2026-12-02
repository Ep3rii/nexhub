import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";

// T069a: GET /settings, PATCH /settings/security, PUT /settings/ip-ranges (FR-010b, FR-016a).

type Body = Record<string, unknown> & {
  error?: { code: string; reason?: string; fields?: Record<string, string> };
};

async function adminApp(remoteAddress = "192.168.1.10"): Promise<[TestApp, TestSession]> {
  const t = await createTestApp({ remoteAddress });
  return [t, await t.userSession({ role: "admin" })];
}

describe("configurações do sistema", () => {
  it("GET devolve site, segurança, faixas, versões e o IP de quem vê", async () => {
    const [t, admin] = await adminApp();
    const res = await t.request("GET", "/settings", { session: admin });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body).toMatchObject({
      security: {
        idleMinutes: 480,
        maxSessionHours: 168,
        maxAttempts: 5,
        lockWindowMinutes: 15,
        minPasswordLength: 12,
      },
      versions: { security: 1, ipRanges: 1 },
      currentIp: "192.168.1.10",
    });
  });

  it("PATCH de segurança aceita valores nos limites, audita e vale na próxima ação", async () => {
    const [t, admin] = await adminApp();
    const res = await t.request("PATCH", "/settings/security", {
      session: admin,
      body: { maxAttempts: 3, minPasswordLength: 16, version: 1 },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      security: { maxAttempts: 3, minPasswordLength: 16 },
      version: 2,
    });
    const audit = t.db
      .get()
      .prepare("SELECT summary FROM audit_events WHERE action = 'system.settings.security'")
      .get() as { summary: string };
    expect(JSON.parse(audit.summary)).toEqual({
      tentativasAteBloqueio: { de: 5, para: 3 },
      tamanhoMinimoCaracteres: { de: 12, para: 16 },
    });

    // agora 3 falhas já bloqueiam
    await t.createUser({ username: "teste" });
    for (let i = 0; i < 3; i++) {
      await t.request("POST", "/auth/login", { body: { username: "teste", password: "errada-errada-1" } });
    }
    expect(
      (await t.request("POST", "/auth/login", { body: { username: "teste", password: "x" } })).status,
    ).toBe(429);
  });

  it.each([
    [{ idleMinutes: 14 }, "idleMinutes"],
    [{ maxSessionHours: 721 }, "maxSessionHours"],
    [{ maxAttempts: 11 }, "maxAttempts"],
    [{ lockWindowMinutes: 4 }, "lockWindowMinutes"],
    [{ minPasswordLength: 9 }, "minPasswordLength"],
  ])("recusa valor fora dos limites %o", async (patch, field) => {
    const [t, admin] = await adminApp();
    const res = await t.request("PATCH", "/settings/security", {
      session: admin,
      body: { ...patch, version: 1 },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Body).error?.fields).toHaveProperty(field);
  });

  it("versão desatualizada → 409 version_mismatch", async () => {
    const [t, admin] = await adminApp();
    const ok = await t.request("PATCH", "/settings/security", {
      session: admin,
      body: { maxAttempts: 4, version: 1 },
    });
    expect(ok.status).toBe(200);
    const stale = await t.request("PATCH", "/settings/security", {
      session: admin,
      body: { maxAttempts: 6, version: 1 },
    });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as Body).error?.reason).toBe("version_mismatch");
  });

  it("PUT de faixas recusa auto-bloqueio (409 self_lockout) e aceita lista que inclui o próprio IP", async () => {
    const [t, admin] = await adminApp("192.168.1.10");
    const lockout = await t.request("PUT", "/settings/ip-ranges", {
      session: admin,
      body: { ranges: [{ cidr: "10.0.0.0/8", description: "Matriz" }], version: 1 },
    });
    expect(lockout.status).toBe(409);
    expect(((await lockout.json()) as Body).error?.reason).toBe("self_lockout");

    const ok = await t.request("PUT", "/settings/ip-ranges", {
      session: admin,
      body: { ranges: [{ cidr: "192.168.1.0/24", description: "TI" }], version: 1 },
    });
    expect(ok.status).toBe(200);
    expect((await t.request("GET", "/settings", { session: admin })).status).toBe(200);
  });

  it("PUT de faixas recusa CIDR inválido e lista vazia", async () => {
    const [t, admin] = await adminApp();
    for (const ranges of [[{ cidr: "999.1.1.1/8", description: "" }], []]) {
      const res = await t.request("PUT", "/settings/ip-ranges", {
        session: admin,
        body: { ranges, version: 1 },
      });
      expect(res.status).toBe(400);
    }
  });

  it("não administrador recebe 403", async () => {
    const t = await createTestApp();
    const user = await t.userSession({ role: [] });
    expect((await t.request("GET", "/settings", { session: user })).status).toBe(403);
  });
});
