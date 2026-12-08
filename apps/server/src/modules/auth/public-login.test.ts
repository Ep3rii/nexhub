import { describe, expect, it } from "vitest";
import { createTestApp, fakePasswords, TEST_PASSWORD, type TestApp } from "../../../test/helpers/app.ts";
import { createLogger } from "../../core/log/index.ts";
import type { SessionService } from "../service-contracts.ts";
import type { AuthPasswords } from "./passwords.ts";

// T097: login do site público (FR-037b; contracts/api.md "Login no site público"; research R15,
// R15a e R5). As rotas são as da T105 (`public-routes.ts`), sobre as funções de `flows.ts`.

type ErrorBody = { error: { code: string; reason?: string; message: string; retryAfterSeconds?: number } };

const NEW_PASSWORD = "Senha-Nova-Do-Site-2026";

/** Liga (ou desliga) a demanda de login no site, como o `site` e o `directory` fazem no `onBoot`. */
function demand(t: TestApp, initial = true) {
  let on = initial;
  t.ctx.service<SessionService>("auth").registerPublicLoginDemand(() => on);
  return {
    set(v: boolean) {
      on = v;
    },
  };
}

function siteLogin(t: TestApp, username: string, password: string, o = {}) {
  return t.request("POST", "/public/auth/login", { body: { username, password }, ...o });
}

function auditRows(t: TestApp, action: string) {
  return t.db
    .get()
    .prepare("SELECT username, outcome, summary FROM audit_events WHERE action = ? ORDER BY id")
    .all(action)
    .map((r) => {
      const row = r as { username: string; outcome: string; summary: string | null };
      return { ...row, summary: row.summary ? (JSON.parse(row.summary) as Record<string, unknown>) : null };
    });
}

function failures(t: TestApp, key: string): number {
  const row = t.db
    .get()
    .prepare("SELECT count(*) AS n FROM auth_login_attempts WHERE key = ? AND success = 0")
    .get(key) as { n: number };
  return row.n;
}

function sessionToken(res: Response): string {
  const cookie = res.headers.getSetCookie().find((h) => h.startsWith("nexhub_session=")) ?? "";
  return /nexhub_session=([^;]+)/.exec(cookie)?.[1] ?? "";
}

/** Par pré-sessão buscado à mão (para montar as recusas). */
async function preSessionPair(t: TestApp) {
  const res = await t.request("GET", "/public/auth/csrf");
  expect(res.status).toBe(200);
  const { csrfToken } = (await res.json()) as { csrfToken: string };
  const cookie = (res.headers.getSetCookie().find((h) => h.startsWith("nexhub_precsrf=")) ?? "").split(
    ";",
  )[0];
  return { token: csrfToken, cookie: cookie as string };
}

describe("POST /public/auth/login", () => {
  it('cria sessão do canal `site`, sem permissões nem id na resposta, e audita com `{ canal: "site" }`', async () => {
    const t = await createTestApp();
    demand(t);
    const user = await t.createUser({ username: "lia" });
    const res = await siteLogin(t, "Lia", TEST_PASSWORD);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["csrfToken", "displayName", "mustChangePassword"]);
    expect(body.displayName).toBe(user.displayName);
    expect(body.mustChangePassword).toBe(false);

    const rows = t.db.get().prepare("SELECT channel FROM auth_sessions WHERE user_id = ?").all(user.id);
    expect(rows).toEqual([{ channel: "site" }]);
    expect(auditRows(t, "auth.login").at(-1)).toMatchObject({
      username: "lia",
      outcome: "success",
      summary: { canal: "site" },
    });
    // a sessão do site vale no site, não no painel
    const cookie = `nexhub_session=${sessionToken(res)}`;
    const me = await t.request("GET", "/auth/me", { headers: { cookie } });
    expect(me.status).toBe(401);
    const session = await t.request("GET", "/public/auth/session", { headers: { cookie } });
    expect(await session.json()).toEqual({
      authenticated: true,
      displayName: user.displayName,
      csrfToken: body.csrfToken,
      mustChangePassword: false,
    });
  });

  it("Administrador recusado com o mesmo 401, o mesmo custo de hash e falha na chave `s:`", async () => {
    const t = await createTestApp();
    demand(t);
    await t.createUser({ username: "chefe", role: "admin" });
    await t.createUser({ username: "comum" });

    const wrong = fakePasswords.calls;
    const bad = await siteLogin(t, "comum", "senha-errada-123");
    expect(fakePasswords.calls - wrong).toBe(1);
    const before = fakePasswords.calls;
    const admin = await siteLogin(t, "chefe", TEST_PASSWORD);
    expect(fakePasswords.calls - before).toBe(1);

    expect(admin.status).toBe(401);
    expect(bad.status).toBe(401);
    const a = (await admin.json()) as ErrorBody;
    const b = (await bad.json()) as ErrorBody;
    expect(a.error.code).toBe(b.error.code);
    expect(a.error.message).toBe(b.error.message);
    expect(admin.headers.getSetCookie().some((h) => h.startsWith("nexhub_session="))).toBe(false);
    expect(t.db.get().prepare("SELECT count(*) AS n FROM auth_sessions").get()).toEqual({ n: 0 });

    expect(failures(t, "s:chefe")).toBe(1);
    expect(failures(t, "u:chefe")).toBe(0);
    expect(auditRows(t, "auth.login").at(-1)).toMatchObject({
      username: "chefe",
      outcome: "denied",
      summary: { canal: "site", motivo: "perfil_administrador" },
    });
    // a recusa conta para o bloqueio como uma senha errada
    for (let i = 0; i < 4; i++) expect((await siteLogin(t, "chefe", TEST_PASSWORD)).status).toBe(401);
    expect((await siteLogin(t, "chefe", TEST_PASSWORD)).status).toBe(429);
    // e o painel continua aberto para o Administrador
    expect(
      (await t.request("POST", "/auth/login", { body: { username: "chefe", password: TEST_PASSWORD } }))
        .status,
    ).toBe(200);
  });

  it("bloqueio pela chave `s:` não afeta o painel (`u:`), e o do painel não afeta o site", async () => {
    const t = await createTestApp();
    demand(t);
    await t.createUser({ username: "rui" });
    for (let i = 0; i < 5; i++) expect((await siteLogin(t, "rui", `errada-${i}-xxxxx`)).status).toBe(401);
    const locked = await siteLogin(t, "rui", TEST_PASSWORD);
    expect(locked.status).toBe(429);
    expect(((await locked.json()) as ErrorBody).error.retryAfterSeconds).toBe(15 * 60);
    expect(failures(t, "s:rui")).toBe(5);
    expect(failures(t, "u:rui")).toBe(0);
    const panel = await t.request("POST", "/auth/login", {
      body: { username: "rui", password: TEST_PASSWORD },
    });
    expect(panel.status).toBe(200);
    expect(auditRows(t, "auth.login").find((r) => r.summary?.reason === "locked")?.summary).toEqual({
      canal: "site",
      reason: "locked",
    });

    await t.createUser({ username: "sol" });
    for (let i = 0; i < 5; i++) {
      await t.request("POST", "/auth/login", { body: { username: "sol", password: `errada-${i}-xxxxx` } });
    }
    expect(
      (await t.request("POST", "/auth/login", { body: { username: "sol", password: TEST_PASSWORD } })).status,
    ).toBe(429);
    expect((await siteLogin(t, "sol", TEST_PASSWORD)).status).toBe(200);
  });

  it("no máximo 10 logins do site no scrypt ao mesmo tempo; o 11º recebe 429 com 1 s", async () => {
    let entered = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const slow: AuthPasswords = {
      hash: fakePasswords.hash,
      async verify(p, s) {
        entered += 1;
        await gate;
        return fakePasswords.verify(p, s);
      },
      async dummy(p) {
        entered += 1;
        await gate;
        await fakePasswords.dummy(p);
      },
    };
    const t = await createTestApp({ moduleOptions: { auth: { passwords: slow } } });
    demand(t);
    await t.createUser({ username: "gil" });
    const waiting = Array.from({ length: 10 }, (_, i) => siteLogin(t, `conta${i}`, "senha-qualquer-1"));
    for (let i = 0; i < 200 && entered < 10; i++) await new Promise((r) => setTimeout(r, 5));
    expect(entered).toBe(10);

    const over = await siteLogin(t, "gil", TEST_PASSWORD);
    expect(over.status).toBe(429);
    expect(((await over.json()) as ErrorBody).error.retryAfterSeconds).toBe(1);
    expect(entered).toBe(10); // recusado antes do hash
    expect(failures(t, "s:gil")).toBe(0);

    release();
    expect((await Promise.all(waiting)).map((r) => r.status)).toEqual(Array(10).fill(401));
    // com os lugares livres de novo, o login passa
    expect((await siteLogin(t, "gil", TEST_PASSWORD)).status).toBe(200);
  });

  it("sem demanda, `login` e `password` respondem 404 site_login_disabled; `csrf`, `session` e `logout` seguem ativas", async () => {
    const t = await createTestApp();
    const d = demand(t, false);
    const teo = await t.createUser({ username: "teo" });
    const before = fakePasswords.calls;
    const res = await siteLogin(t, "teo", TEST_PASSWORD);
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorBody).error).toMatchObject({
      code: "not_found",
      reason: "site_login_disabled",
    });
    expect(fakePasswords.calls).toBe(before);

    const pending = await t.userSession({ mustChangePassword: true, channel: "site" });
    const pw = await t.request("POST", "/public/auth/password", {
      session: pending,
      body: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD },
    });
    expect(pw.status).toBe(404);
    expect(((await pw.json()) as ErrorBody).error.reason).toBe("site_login_disabled");

    expect((await t.request("GET", "/public/auth/csrf")).status).toBe(200);
    const anon = await t.request("GET", "/public/auth/session");
    expect(await anon.json()).toEqual({ authenticated: false });

    // quem entrou pelo site antes de a demanda acabar continua podendo sair
    d.set(true);
    const login = await siteLogin(t, "teo", TEST_PASSWORD);
    expect(login.status).toBe(200);
    const { csrfToken } = (await login.json()) as { csrfToken: string };
    d.set(false);
    const cookie = `nexhub_session=${sessionToken(login)}`;
    const session = await t.request("GET", "/public/auth/session", { headers: { cookie } });
    expect(((await session.json()) as { authenticated: boolean }).authenticated).toBe(true);
    const out = await t.request("POST", "/public/auth/logout", { headers: { cookie }, csrf: csrfToken });
    expect(out.status).toBe(204);
    expect(
      t.db.get().prepare("SELECT count(*) AS n FROM auth_sessions WHERE user_id = ?").get(teo.id),
    ).toEqual({
      n: 0,
    });
    expect(auditRows(t, "auth.logout").at(-1)).toMatchObject({ username: "teo", summary: { canal: "site" } });
  });

  it("todas as rotas `/public/auth/*` respondem fora das faixas de IP do painel; `/auth/login` não", async () => {
    const t = await createTestApp({ remoteAddress: "203.0.113.9" });
    demand(t);
    const user = await t.createUser({ username: "bia", mustChangePassword: true });
    expect((await t.request("GET", "/public/auth/csrf")).status).toBe(200);
    const login = await siteLogin(t, "bia", TEST_PASSWORD);
    expect(login.status).toBe(200);
    const { csrfToken } = (await login.json()) as { csrfToken: string };
    const cookie = `nexhub_session=${sessionToken(login)}`;
    const session = await t.request("GET", "/public/auth/session", { headers: { cookie } });
    expect(((await session.json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(true);
    const pw = await t.request("POST", "/public/auth/password", {
      headers: { cookie },
      csrf: csrfToken,
      body: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD },
    });
    expect(pw.status).toBe(204);
    const out = await t.request("POST", "/public/auth/logout", { headers: { cookie }, csrf: csrfToken });
    expect(out.status).toBe(204);
    expect(
      t.db.get().prepare("SELECT count(*) AS n FROM auth_sessions WHERE user_id = ?").get(user.id),
    ).toEqual({ n: 0 });
    // o login do painel continua sob as faixas
    const panel = await t.request("POST", "/auth/login", {
      body: { username: "bia", password: NEW_PASSWORD },
    });
    expect(panel.status).toBe(403);
  });

  it("`logout` aceita sessão `panel` e `site`", async () => {
    const t = await createTestApp();
    for (const channel of ["panel", "site"] as const) {
      const s = await t.userSession({ channel });
      expect((await t.request("POST", "/public/auth/logout", { session: s })).status).toBe(204);
    }
  });
});

describe("POST /public/auth/password", () => {
  const change = (t: TestApp, session: Parameters<TestApp["request"]>[2], currentPassword = TEST_PASSWORD) =>
    t.request("POST", "/public/auth/password", {
      ...session,
      body: { currentPassword, newPassword: NEW_PASSWORD },
    });

  it("sessão `panel` recebe 401 (canal não aceito); sessão `site` sem troca pendente recebe 403 auditado", async () => {
    const t = await createTestApp();
    demand(t);
    const panel = await t.userSession({ mustChangePassword: true, channel: "panel" });
    expect((await change(t, { session: panel })).status).toBe(401);

    const site = await t.userSession({ channel: "site" });
    const res = await change(t, { session: site });
    expect(res.status).toBe(403);
    expect(((await res.json()) as ErrorBody).error.code).toBe("forbidden");
    expect(auditRows(t, "auth.password").at(-1)).toMatchObject({
      username: site.user.username,
      outcome: "denied",
      summary: { canal: "site", reason: "not_required" },
    });
  });

  it("troca obrigatória: 204, encerra as outras sessões `site` e mantém as `panel`", async () => {
    const t = await createTestApp();
    demand(t);
    const user = await t.createUser({ username: "ivo", mustChangePassword: true });
    const current = t.loginAs(user, "site");
    const otherSite = t.loginAs(user, "site");
    const panel = t.loginAs(user, "panel");

    const res = await change(t, { session: current });
    expect(res.status).toBe(204);
    const left = t.db
      .get()
      .prepare("SELECT id_hash AS id FROM auth_sessions WHERE user_id = ? ORDER BY id_hash")
      .all(user.id) as Array<{ id: string }>;
    expect(left.map((r) => r.id).sort()).toEqual([current.sessionId, panel.sessionId].sort());
    expect(left.map((r) => r.id)).not.toContain(otherSite.sessionId);
    expect((await siteLogin(t, "ivo", NEW_PASSWORD)).status).toBe(200);
    expect(auditRows(t, "auth.password").at(-1)).toMatchObject({
      outcome: "success",
      summary: { canal: "site", otherSessionsClosed: 1 },
    });
  });

  it("senha atual errada conta falha na chave `s:` e leva a 429", async () => {
    const t = await createTestApp();
    demand(t);
    const s = await t.userSession({ username: "eva", mustChangePassword: true, channel: "site" });
    for (let i = 0; i < 5; i++)
      expect((await change(t, { session: s }, `errada-${i}-xxxxx`)).status).toBe(400);
    expect(failures(t, "s:eva")).toBe(5);
    expect(failures(t, "u:eva")).toBe(0);
    expect((await change(t, { session: s })).status).toBe(429);
    expect((await siteLogin(t, "eva", TEST_PASSWORD)).status).toBe(429);
  });
});

describe("token CSRF pré-sessão no login do site (R15a, T051)", () => {
  it("`GET /public/auth/csrf` responde sempre, com par novo a cada chamada e sem auditoria", async () => {
    const t = await createTestApp();
    const a = await preSessionPair(t);
    const b = await preSessionPair(t);
    expect(a.token).not.toBe(b.token);
    expect(a.cookie).not.toBe(b.cookie);
    expect(t.db.get().prepare("SELECT count(*) AS n FROM audit_events").get()).toEqual({ n: 0 });
  });

  it("sem token, token sem cookie ou token de outro nonce → 403 csrf auditado, sem tentativa nem hash", async () => {
    const t = await createTestApp();
    demand(t);
    await t.createUser({ username: "nina" });
    const first = await preSessionPair(t);
    const second = await preSessionPair(t);
    const body = { username: "nina", password: TEST_PASSWORD };
    const cases = [
      { what: "sem X-CSRF-Token", opts: { csrf: null, headers: { cookie: first.cookie } } },
      { what: "token sem o cookie", opts: { csrf: first.token } },
      { what: "token de outro nonce", opts: { csrf: second.token, headers: { cookie: first.cookie } } },
    ];
    const before = fakePasswords.calls;
    for (const c of cases) {
      const res = await t.request("POST", "/public/auth/login", { body, ...c.opts });
      expect(res.status, c.what).toBe(403);
      expect(((await res.json()) as ErrorBody).error.reason, c.what).toBe("csrf");
    }
    expect(fakePasswords.calls).toBe(before);
    expect(failures(t, "s:nina")).toBe(0);
    const denied = auditRows(t, "auth.csrf");
    expect(denied).toHaveLength(3);
    expect(denied.every((r) => r.username === "anônimo" && r.outcome === "denied")).toBe(true);
    expect(t.db.get().prepare("SELECT count(*) AS n FROM auth_sessions").get()).toEqual({ n: 0 });

    // com o token e o cookie, login normal; o cookie pré-sessão é apagado
    const ok = await t.request("POST", "/public/auth/login", {
      body,
      csrf: first.token,
      headers: { cookie: first.cookie },
    });
    expect(ok.status).toBe(200);
    const cleared = ok.headers.getSetCookie().find((h) => h.startsWith("nexhub_precsrf="));
    expect(cleared).toMatch(/Max-Age=0/i);
  });

  it("`Origin` de outro site é recusado mesmo com o par válido", async () => {
    const t = await createTestApp();
    demand(t);
    await t.createUser({ username: "olga" });
    const res = await siteLogin(t, "olga", TEST_PASSWORD, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(auditRows(t, "auth.origin")).toHaveLength(1);
  });
});

describe("log da aplicação (research R5)", () => {
  it("nenhuma linha de log traz o nome de usuário ou a senha", async () => {
    const lines: string[] = [];
    const logger = createLogger({ level: "debug", stdout: false, sink: (l) => lines.push(l) });
    const t = await createTestApp({ logger });
    demand(t);
    await t.createUser({ username: "zeca.sigiloso" });
    await t.createUser({ username: "admin.sigiloso", role: "admin" });
    const wrong = "Errada-Muito-Secreta-77";
    await siteLogin(t, "zeca.sigiloso", TEST_PASSWORD);
    await siteLogin(t, "zeca.sigiloso", wrong);
    await siteLogin(t, "admin.sigiloso", TEST_PASSWORD);
    await siteLogin(t, "fantasma.sigiloso", wrong);
    await siteLogin(t, "zeca.sigiloso", wrong, { csrf: null });
    const s = await t.userSession({ username: "troca.sigilosa", mustChangePassword: true, channel: "site" });
    await t.request("POST", "/public/auth/password", {
      session: s,
      body: { currentPassword: wrong, newPassword: NEW_PASSWORD },
    });
    // o logger está ligado: sem nenhuma linha, a verificação abaixo passaria por vazio
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join("\n");
    for (const secret of ["sigiloso", "sigilosa", TEST_PASSWORD, wrong, NEW_PASSWORD]) {
      expect(all).not.toContain(secret);
    }
  });
});
