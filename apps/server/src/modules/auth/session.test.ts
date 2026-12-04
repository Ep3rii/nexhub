import { meResponseSchema } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { createTestApp, TEST_PASSWORD, type TestApp } from "../../../test/helpers/app.ts";

// T057: ciclo de vida da sessão pela API (FR-014, FR-017, US2-3).

async function loginSession(t: TestApp, username: string, password = TEST_PASSWORD) {
  const res = await t.request("POST", "/auth/login", { body: { username, password } });
  expect(res.status).toBe(200);
  const token = /nexhub_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";
  const { csrfToken } = (await res.json()) as { csrfToken: string };
  return { cookie: `nexhub_session=${token}`, csrfToken };
}

function me(t: TestApp, s: { cookie: string }) {
  return t.request("GET", "/auth/me", { headers: { cookie: s.cookie } });
}

function post(t: TestApp, path: string, s: { cookie: string; csrfToken: string }, body?: unknown) {
  return t.request("POST", path, {
    headers: { cookie: s.cookie },
    csrf: s.csrfToken,
    ...(body !== undefined ? { body } : {}),
  });
}

describe("sessão", () => {
  it("expira após a inatividade configurada (8 h) e renova com uso", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "gil" });
    const s = await loginSession(t, "gil");
    t.clock.advance(7 * 3600_000);
    expect((await me(t, s)).status).toBe(200); // uso renova last_seen_at
    t.clock.advance(7 * 3600_000);
    expect((await me(t, s)).status).toBe(200);
    t.clock.advance(8 * 3600_000);
    const res = await me(t, s);
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie") ?? "").toMatch(/nexhub_session=;/); // cookie limpo
  });

  it("expira na duração máxima (7 dias) mesmo com uso contínuo", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "hugo" });
    const s = await loginSession(t, "hugo");
    for (let h = 0; h < 7 * 24 - 4; h += 4) {
      t.clock.advance(4 * 3600_000);
      expect((await me(t, s)).status, `hora ${h + 4}`).toBe(200);
    }
    t.clock.advance(4 * 3600_000);
    expect((await me(t, s)).status).toBe(401);
  });

  it("logout invalida a sessão no servidor (o cookie antigo não volta a valer)", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "iris" });
    const s = await loginSession(t, "iris");
    const out = await post(t, "/auth/logout", s);
    expect(out.status).toBe(204);
    expect(out.headers.get("set-cookie") ?? "").toMatch(/nexhub_session=;/);
    expect((await me(t, s)).status).toBe(401);
  });

  it("troca de senha encerra as outras sessões e mantém a atual", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "joana" });
    const a = await loginSession(t, "joana");
    const b = await loginSession(t, "joana");
    const res = await post(t, "/auth/password", a, {
      currentPassword: TEST_PASSWORD,
      newPassword: "Outra-Senha-Muito-Boa-7",
    });
    expect(res.status).toBe(204);
    expect((await me(t, a)).status).toBe(200);
    expect((await me(t, b)).status).toBe(401);
    // a senha nova vale no próximo login; a antiga não
    expect(
      (await t.request("POST", "/auth/login", { body: { username: "joana", password: TEST_PASSWORD } }))
        .status,
    ).toBe(401);
    await loginSession(t, "joana", "Outra-Senha-Muito-Boa-7");
  });

  it("troca de senha exige a senha atual e respeita a política", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "kaio" });
    const s = await loginSession(t, "kaio");
    const wrong = await post(t, "/auth/password", s, {
      currentPassword: "nao-e-essa-xx",
      newPassword: "Outra-Senha-Muito-Boa-7",
    });
    expect(wrong.status).toBe(400);
    expect(
      ((await wrong.json()) as { error: { fields: Record<string, string> } }).error.fields,
    ).toHaveProperty("currentPassword");
    const weak = await post(t, "/auth/password", s, { currentPassword: TEST_PASSWORD, newPassword: "curta" });
    expect(weak.status).toBe(400);
    expect(((await weak.json()) as { error: { reason: string } }).error.reason).toBe("password_policy");
    const same = await post(t, "/auth/password", s, {
      currentPassword: TEST_PASSWORD,
      newPassword: TEST_PASSWORD,
    });
    expect(same.status).toBe(400);
  });

  it("com troca obrigatória, só me, password e logout respondem; depois da troca, tudo", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "lia", role: "admin", mustChangePassword: true });
    const s = await loginSession(t, "lia");
    const meRes = await me(t, s);
    expect(((await meRes.json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(true);
    const blocked = await t.request("GET", "/test/documents", { headers: { cookie: s.cookie } });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: { reason: string } }).error.reason).toBe(
      "must_change_password",
    );

    const changed = await post(t, "/auth/password", s, {
      currentPassword: TEST_PASSWORD,
      newPassword: "Senha-Nova-Do-Primeiro-Acesso",
    });
    expect(changed.status).toBe(204);
    expect((await t.request("GET", "/test/documents", { headers: { cookie: s.cookie } })).status).toBe(200);
  });

  it("/auth/me devolve usuário, permissões e token CSRF", async () => {
    const t = await createTestApp();
    await t.createUser({
      username: "mara",
      role: [{ resource: "test.documents", action: "view", scope: "all" }],
    });
    const s = await loginSession(t, "mara");
    const body = (await (await me(t, s)).json()) as {
      user: { username: string };
      isAdmin: boolean;
      permissions: Array<{
        resource: string;
        action: string;
        scope: string;
        allAreas: boolean;
        areaIds: number[];
      }>;
      csrfToken: string;
    };
    expect(body.user.username).toBe("mara");
    expect(body.isAdmin).toBe(false);
    expect(body.permissions).toEqual([
      { resource: "test.documents", action: "view", scope: "all", allAreas: true, areaIds: [] },
    ]);
    expect(body.csrfToken).toBe(s.csrfToken);
    expect(meResponseSchema.parse(body).passwordPolicy).toEqual({ minLength: 12 });
  });
});
