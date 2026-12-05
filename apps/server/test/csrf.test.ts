import { describe, expect, it } from "vitest";
import { createTestApp, TEST_PASSWORD, type TestApp } from "./helpers/app.ts";

/** T058: token CSRF + verificação de `Origin` contra `NEXHUB_PUBLIC_ORIGIN` (contracts/api.md). */

const WRITE = { resource: "test.documents", action: "create", scope: "all" } as const;
const BODY = { title: "Doc" };

describe("CSRF", () => {
  it("aceita POST com token e Origin corretos", async () => {
    const t = await createTestApp();
    const s = await t.userSession({ role: [WRITE] });
    expect((await t.request("POST", "/test/documents", { session: s, body: BODY })).status).toBe(201);
  });

  it.each([
    ["sem token", { csrf: null }],
    ["com token errado", { csrf: "x".repeat(43) }],
    ["com token de outra sessão", { csrf: "OUTRA" }],
    ["com Origin diferente", { origin: "http://evil.test" }],
    ["com Origin parecido (sufixo)", { origin: "http://nexhub.test.evil.test" }],
    ["com Origin nulo", { origin: "null" }],
    ["sem Origin e Sec-Fetch-Site cross-site", { origin: null, headers: { "sec-fetch-site": "cross-site" } }],
    ["sem Origin e sem Sec-Fetch-Site", { origin: null }],
  ] as const)("recusa POST %s → 403", async (_name, o) => {
    const t = await createTestApp();
    const s = await t.userSession({ role: [WRITE] });
    const other = await t.userSession({ role: [WRITE] });
    const csrf = "csrf" in o && o.csrf === "OUTRA" ? other.csrfToken : "csrf" in o ? o.csrf : undefined;
    const res = await t.request("POST", "/test/documents", {
      session: s,
      body: BODY,
      ...("origin" in o ? { origin: o.origin } : {}),
      ...("headers" in o ? { headers: o.headers } : {}),
      ...(csrf !== undefined ? { csrf } : {}),
    });
    expect(res.status).toBe(403);
    const { error } = (await res.json()) as { error: { code: string; reason?: string } };
    expect(error.code).toBe("forbidden");
    // formato único: recusa do token sai com `reason: "csrf"`; a de `Origin`, sem `reason`
    expect(error.reason).toBe("csrf" in o ? "csrf" : undefined);
    expect(t.db.get().prepare("SELECT count(*) AS n FROM test_documents").get()).toEqual({ n: 0 });
  });

  it("aceita sem Origin quando Sec-Fetch-Site é same-origin", async () => {
    const t = await createTestApp();
    const s = await t.userSession({ role: [WRITE] });
    const res = await t.request("POST", "/test/documents", {
      session: s,
      body: BODY,
      origin: null,
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(res.status).toBe(201);
  });

  it("recusa Origin estranho mesmo sem sessão (antes da autenticação)", async () => {
    const t = await createTestApp();
    const res = await t.request("POST", "/test/documents", { body: BODY, origin: "http://evil.test" });
    expect(res.status).toBe(403);
  });

  it("GET não exige token nem Origin", async () => {
    const t = await createTestApp();
    const s = await t.userSession({ role: [{ resource: "test.documents", action: "view", scope: "all" }] });
    expect((await t.request("GET", "/test/documents", { session: s })).status).toBe(200);
  });

  it("em `proxy` com origem pública https, a requisição interna em HTTP com Origin público é aceita", async () => {
    const t = await createTestApp({
      config: {
        transport: "proxy",
        publicOrigin: "https://nexhub.org.local",
        trustedProxies: ["10.0.0.1/32"],
      },
      remoteAddress: "10.0.0.1",
    });
    expect(t.config.secure).toBe(true);
    const s = await t.userSession({ role: [WRITE] });
    const res = await t.request("POST", "/test/documents", {
      session: s,
      body: BODY,
      baseUrl: "http://10.0.0.2:8020",
      origin: "https://nexhub.org.local",
      headers: { "x-forwarded-for": "192.168.1.20", "x-forwarded-proto": "https" },
    });
    expect(res.status).toBe(201);
    // a URL interna nunca é usada como origem válida
    const internal = await t.request("POST", "/test/documents", {
      session: s,
      body: BODY,
      baseUrl: "http://10.0.0.2:8020",
      origin: "http://10.0.0.2:8020",
    });
    expect(internal.status).toBe(403);
  });

  it("em requisição segura só aceita o cookie __Host-, e o envia com Secure", async () => {
    const t = await createTestApp({ config: { transport: "https" } });
    const s = await t.userSession({ role: [{ resource: "test.documents", action: "view", scope: "all" }] });
    const plain = await t.request("GET", "/test/documents", {
      session: s,
      headers: { cookie: `nexhub_session=${s.token}` },
    });
    expect(plain.status).toBe(401);
    expect((await t.request("GET", "/test/documents", { session: s })).status).toBe(200);
    expect((await t.request("GET", "/public/test")).headers.get("strict-transport-security")).toContain(
      "max-age",
    );
  });
});

/** T051: token CSRF pré-sessão no login do painel (research R15a; quickstart 53). */
describe("CSRF pré-sessão no login do painel", () => {
  const LOGIN = { username: "ana", password: TEST_PASSWORD };

  async function setup() {
    const t = await createTestApp();
    await t.createUser({ username: "ana" });
    return t;
  }

  /** Par emitido por `GET /auth/csrf`: o cookie (`nome=valor`) e o token. */
  async function pair(t: TestApp) {
    const res = await t.request("GET", "/auth/csrf");
    expect(res.status).toBe(200);
    const setCookie = res.headers.getSetCookie().find((h) => h.startsWith("nexhub_precsrf=")) ?? "";
    return {
      cookie: setCookie.split(";")[0] as string,
      token: ((await res.json()) as { csrfToken: string }).csrfToken,
    };
  }

  const count = (t: TestApp, sql: string) => (t.db.get().prepare(sql).get() as { n: number }).n;

  async function expectCsrfRefusal(t: TestApp, res: Response) {
    expect(res.status).toBe(403);
    const { error } = (await res.json()) as { error: { code: string; reason?: string } };
    expect(error).toMatchObject({ code: "forbidden", reason: "csrf" });
    const events = t.db
      .get()
      .prepare("SELECT username, resource, outcome FROM audit_events WHERE action = 'auth.csrf'")
      .all();
    expect(events).toEqual([{ username: "anônimo", resource: "/auth/login", outcome: "denied" }]);
    // antes do handler: nenhuma sessão, nenhuma falha contada, nenhum evento de login
    expect(count(t, "SELECT count(*) AS n FROM auth_sessions")).toBe(0);
    expect(count(t, "SELECT count(*) AS n FROM auth_login_attempts")).toBe(0);
    expect(count(t, "SELECT count(*) AS n FROM audit_events WHERE action = 'auth.login'")).toBe(0);
  }

  it("GET /auth/csrf responde o token e grava o cookie pré-sessão; cada chamada gera um par novo", async () => {
    const t = await setup();
    const a = await pair(t);
    const b = await pair(t);
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.cookie).toMatch(/^nexhub_precsrf=\d+\.[A-Za-z0-9_-]{43}$/);
    expect(a.cookie).not.toBe(b.cookie);
    expect(a.token).not.toBe(b.token);
  });

  it("login sem token (nem cookie, nem cabeçalho) → 403 csrf auditado", async () => {
    const t = await setup();
    await expectCsrfRefusal(t, await t.request("POST", "/auth/login", { body: LOGIN, csrf: null }));
  });

  it("login com token sem o cookie → 403 csrf auditado", async () => {
    const t = await setup();
    const { token } = await pair(t);
    await expectCsrfRefusal(t, await t.request("POST", "/auth/login", { body: LOGIN, csrf: token }));
  });

  it("login com cookie sem token → 403 csrf auditado", async () => {
    const t = await setup();
    const { cookie } = await pair(t);
    await expectCsrfRefusal(
      t,
      await t.request("POST", "/auth/login", { body: LOGIN, csrf: null, headers: { cookie } }),
    );
  });

  it("login com token de outro nonce → 403 csrf auditado", async () => {
    const t = await setup();
    const a = await pair(t);
    const b = await pair(t);
    await expectCsrfRefusal(
      t,
      await t.request("POST", "/auth/login", { body: LOGIN, csrf: b.token, headers: { cookie: a.cookie } }),
    );
  });

  it("login com par de mais de 2 h → 403 csrf auditado", async () => {
    const t = await setup();
    const { cookie, token } = await pair(t);
    t.clock.advance(7201 * 1000);
    await expectCsrfRefusal(
      t,
      await t.request("POST", "/auth/login", { body: LOGIN, csrf: token, headers: { cookie } }),
    );
  });

  it("Origin de outro site com o par certo → 403 auditado `auth.origin`", async () => {
    const t = await setup();
    const { cookie, token } = await pair(t);
    const res = await t.request("POST", "/auth/login", {
      body: LOGIN,
      csrf: token,
      headers: { cookie },
      origin: "http://evil.test",
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { reason?: string } }).error.reason).toBeUndefined();
    expect(count(t, "SELECT count(*) AS n FROM audit_events WHERE action = 'auth.origin'")).toBe(1);
    expect(count(t, "SELECT count(*) AS n FROM audit_events WHERE action = 'auth.csrf'")).toBe(0);
    expect(count(t, "SELECT count(*) AS n FROM auth_sessions")).toBe(0);
  });

  it("com token e cookie → 200, token da sessão e cookie pré-sessão apagado", async () => {
    const t = await setup();
    const { cookie, token } = await pair(t);
    const res = await t.request("POST", "/auth/login", { body: LOGIN, csrf: token, headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { csrfToken: string };
    expect(body.csrfToken).not.toBe(token);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((h) => h.startsWith("nexhub_session="))).toBe(true);
    const cleared = cookies.find((h) => h.startsWith("nexhub_precsrf="));
    expect(cleared).toMatch(/^nexhub_precsrf=;/);
    expect(cleared).toContain("Max-Age=0");
  });

  it("o automático do helper faz o login passar sem `csrf` explícito", async () => {
    const t = await setup();
    expect((await t.request("POST", "/auth/login", { body: LOGIN })).status).toBe(200);
  });

  it.each([
    ["logout", "/auth/logout", undefined],
    [
      "password",
      "/auth/password",
      { currentPassword: TEST_PASSWORD, newPassword: "Outra-Senha-Valida-2026" },
    ],
  ] as const)("%s sem o token da sessão → 403 csrf, mesmo com o par pré-sessão", async (_n, path, body) => {
    const t = await setup();
    const s = await t.userSession({ username: "bia" });
    const { cookie, token } = await pair(t);
    for (const csrf of [null, token]) {
      const res = await t.request("POST", path, {
        session: s,
        csrf,
        headers: { cookie: `nexhub_session=${s.token}; ${cookie}` },
        ...(body ? { body } : {}),
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: { reason?: string } }).error.reason).toBe("csrf");
    }
    expect(count(t, "SELECT count(*) AS n FROM audit_events WHERE action = 'auth.csrf'")).toBe(2);
  });
});
