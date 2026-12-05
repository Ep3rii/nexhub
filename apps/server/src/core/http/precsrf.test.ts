import { createHmac } from "node:crypto";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  clearPreSessionCsrf,
  issuePreSessionCsrf,
  PRE_SESSION_MAX_AGE_SECONDS,
  type PreSessionCsrfContext,
  verifyPreSessionCsrf,
} from "./precsrf.ts";

/** T051: token CSRF pré-sessão (research R15a; contracts/api.md, "Token CSRF pré-sessão"). */

const SECRET = "s".repeat(64);
const T0 = new Date("2026-12-04T12:00:00Z");

function harness(o: { secure?: boolean; secret?: string } = {}) {
  let now = T0;
  const ctx: PreSessionCsrfContext = {
    config: { sessionSecret: o.secret ?? SECRET, secure: o.secure ?? false },
    clock: () => now,
  };
  const app = new Hono();
  app.get("/csrf", (c) => c.json({ csrfToken: issuePreSessionCsrf(c, ctx) }));
  app.post("/verify", (c) => c.json({ ok: verifyPreSessionCsrf(c, ctx) }));
  app.post("/clear", (c) => {
    clearPreSessionCsrf(c, ctx);
    return c.body(null, 204);
  });

  async function issue() {
    const res = await app.request("http://x.test/csrf");
    const setCookie = res.headers.get("set-cookie") ?? "";
    const pair = setCookie.split(";")[0] as string;
    const [name, value] = pair.split("=") as [string, string];
    return { setCookie, name, value, token: ((await res.json()) as { csrfToken: string }).csrfToken };
  }

  async function verify(headers: Record<string, string>) {
    const res = await app.request("http://x.test/verify", { method: "POST", headers });
    return ((await res.json()) as { ok: boolean }).ok;
  }

  return {
    app,
    issue,
    verify,
    advance(seconds: number) {
      now = new Date(now.getTime() + seconds * 1000);
    },
  };
}

const hmac = (secret: string, value: string) =>
  createHmac("sha256", secret).update(`precsrf:${value}`).digest("base64url");

describe("token CSRF pré-sessão", () => {
  it("emite `issuedAt.nonce` no cookie e devolve o HMAC desse valor", async () => {
    const h = harness();
    const { setCookie, name, value, token } = await h.issue();
    expect(name).toBe("nexhub_precsrf");
    expect(value).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/);
    expect(value.split(".")[0]).toBe(String(T0.getTime() / 1000));
    expect(token).toBe(hmac(SECRET, value));
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain(`Max-Age=${PRE_SESSION_MAX_AGE_SECONDS}`);
    expect(setCookie).not.toContain("Secure");
  });

  it("cada emissão gera um par novo", async () => {
    const h = harness();
    const a = await h.issue();
    const b = await h.issue();
    expect(a.value).not.toBe(b.value);
    expect(a.token).not.toBe(b.token);
  });

  it("aceita o par certo, inclusive no limite de 7200 s", async () => {
    const h = harness();
    const { name, value, token } = await h.issue();
    const headers = { cookie: `${name}=${value}`, "x-csrf-token": token };
    expect(await h.verify(headers)).toBe(true);
    h.advance(PRE_SESSION_MAX_AGE_SECONDS);
    expect(await h.verify(headers)).toBe(true);
  });

  it("recusa par com mais de 7200 s", async () => {
    const h = harness();
    const { name, value, token } = await h.issue();
    h.advance(PRE_SESSION_MAX_AGE_SECONDS + 1);
    expect(await h.verify({ cookie: `${name}=${value}`, "x-csrf-token": token })).toBe(false);
  });

  it("recusa `issuedAt` no futuro, mesmo com HMAC válido", async () => {
    const h = harness();
    const value = `${T0.getTime() / 1000 + 60}.${"A".repeat(43)}`;
    expect(await h.verify({ cookie: `nexhub_precsrf=${value}`, "x-csrf-token": hmac(SECRET, value) })).toBe(
      false,
    );
  });

  it.each([
    ["sem ponto", "A".repeat(43)],
    ["nonce curto", `${T0.getTime() / 1000}.${"A".repeat(42)}`],
    ["nonce com caractere inválido", `${T0.getTime() / 1000}.${"A".repeat(42)}+`],
    ["issuedAt não numérico", `abc.${"A".repeat(43)}`],
    ["issuedAt longo demais", `${"1".repeat(13)}.${"A".repeat(43)}`],
    ["vazio", ""],
  ])("recusa cookie malformado (%s), mesmo com o HMAC do valor", async (_n, value) => {
    const h = harness();
    expect(await h.verify({ cookie: `nexhub_precsrf=${value}`, "x-csrf-token": hmac(SECRET, value) })).toBe(
      false,
    );
  });

  it("em requisição segura usa `__Host-` com Secure e ignora o cookie sem o prefixo", async () => {
    const h = harness({ secure: true });
    const { setCookie, name, value, token } = await h.issue();
    expect(name).toBe("__Host-nexhub_precsrf");
    expect(setCookie).toContain("Secure");
    expect(await h.verify({ cookie: `__Host-nexhub_precsrf=${value}`, "x-csrf-token": token })).toBe(true);
    expect(await h.verify({ cookie: `nexhub_precsrf=${value}`, "x-csrf-token": token })).toBe(false);
  });

  it("sem HTTPS não aceita o cookie com `__Host-`", async () => {
    const h = harness();
    const { value, token } = await h.issue();
    expect(await h.verify({ cookie: `__Host-nexhub_precsrf=${value}`, "x-csrf-token": token })).toBe(false);
  });

  it("recusa token de outro nonce", async () => {
    const h = harness();
    const a = await h.issue();
    const b = await h.issue();
    expect(await h.verify({ cookie: `${a.name}=${a.value}`, "x-csrf-token": b.token })).toBe(false);
  });

  it("recusa sem cookie e sem cabeçalho", async () => {
    const h = harness();
    const { name, value, token } = await h.issue();
    expect(await h.verify({ "x-csrf-token": token })).toBe(false);
    expect(await h.verify({ cookie: `${name}=${value}` })).toBe(false);
    expect(await h.verify({ cookie: `${name}=${value}`, "x-csrf-token": "" })).toBe(false);
  });

  it("recusa token de comprimento diferente", async () => {
    const h = harness();
    const { name, value, token } = await h.issue();
    const cookie = `${name}=${value}`;
    expect(await h.verify({ cookie, "x-csrf-token": token.slice(0, -1) })).toBe(false);
    expect(await h.verify({ cookie, "x-csrf-token": `${token}A` })).toBe(false);
  });

  it("recusa par emitido com outro segredo", async () => {
    const other = harness({ secret: "o".repeat(64) });
    const { name, value, token } = await other.issue();
    const h = harness();
    expect(await h.verify({ cookie: `${name}=${value}`, "x-csrf-token": token })).toBe(false);
  });

  it("apaga o cookie com e sem `__Host-`", async () => {
    for (const secure of [false, true]) {
      const h = harness({ secure });
      const res = await h.app.request("http://x.test/clear", { method: "POST" });
      const setCookie = res.headers.get("set-cookie") ?? "";
      expect(setCookie).toMatch(secure ? /^__Host-nexhub_precsrf=;/ : /^nexhub_precsrf=;/);
      expect(setCookie).toContain("Max-Age=0");
    }
  });
});
