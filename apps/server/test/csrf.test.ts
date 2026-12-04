import { describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app.ts";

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
    ["com Origin parecido (sufixo)", { origin: "http://intranet.test.evil.test" }],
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
    expect(((await res.json()) as { error: { code: string; reason?: string } }).error.code).toBe("forbidden");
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
        publicOrigin: "https://intranet.org.local",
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
      origin: "https://intranet.org.local",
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
