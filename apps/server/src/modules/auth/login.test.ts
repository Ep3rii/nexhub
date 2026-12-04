import { describe, expect, it } from "vitest";
import { createTestApp, fakePasswords, TEST_PASSWORD } from "../../../test/helpers/app.ts";
import { ScryptQueue } from "../../core/crypto/password.ts";
import type { AuthPasswords } from "./passwords.ts";

// T056: POST /auth/login (FR-011/013/014/015).

type ErrorBody = { error: { code: string; message: string; retryAfterSeconds?: number } };

async function login(
  t: Awaited<ReturnType<typeof createTestApp>>,
  username: string,
  password: string,
  o = {},
) {
  return t.request("POST", "/auth/login", { body: { username, password }, ...o });
}

function auditRows(t: Awaited<ReturnType<typeof createTestApp>>, action: string) {
  return t.db
    .get()
    .prepare("SELECT username, outcome, summary FROM audit_events WHERE action = ? ORDER BY id")
    .all(action) as Array<{ username: string; outcome: string; summary: string | null }>;
}

describe("POST /auth/login", () => {
  it("entra com usuário e senha corretos: cookie de sessão, token CSRF e auditoria", async () => {
    const t = await createTestApp();
    const user = await t.createUser({ username: "maria", role: "admin" });
    const res = await login(t, "Maria", TEST_PASSWORD);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      user: { id: number };
      csrfToken: string;
      mustChangePassword: boolean;
    };
    expect(body.user.id).toBe(user.id);
    expect(body.csrfToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(body.mustChangePassword).toBe(false);

    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^nexhub_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).not.toMatch(/Secure/i);

    // a sessão funciona em /auth/me
    const token = /nexhub_session=([^;]+)/.exec(cookie)?.[1] ?? "";
    const me = await t.request("GET", "/auth/me", { headers: { cookie: `nexhub_session=${token}` } });
    expect(me.status).toBe(200);
    expect(auditRows(t, "auth.login").at(-1)).toMatchObject({ username: "maria", outcome: "success" });
  });

  it("falha genérica igual para senha errada, usuário inexistente e desativado, sempre com hash", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "joao" });
    const disabled = await t.createUser({ username: "inativo" });
    t.db.get().prepare("UPDATE access_users SET status = 'disabled' WHERE id = ?").run(disabled.id);

    const messages: string[] = [];
    for (const [u, p] of [
      ["joao", "senha-errada-123"],
      ["ninguem", TEST_PASSWORD],
      ["inativo", TEST_PASSWORD],
    ] as const) {
      const before = fakePasswords.calls;
      const res = await login(t, u, p);
      expect(res.status).toBe(401);
      expect(fakePasswords.calls - before).toBe(1); // hash real ou fictício, mesmo custo
      messages.push(((await res.json()) as ErrorBody).error.message);
    }
    expect(new Set(messages).size).toBe(1);
    expect(auditRows(t, "auth.login").every((r) => r.outcome === "denied")).toBe(true);
  });

  it("bloqueia a 6ª tentativa da conta por 15 min fixos, sem verificar senha nem prolongar", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "ana" });
    for (let i = 0; i < 5; i++) expect((await login(t, "ana", `errada-${i}-xxxxx`)).status).toBe(401);

    // durante o bloqueio, até a senha certa é recusada sem calcular hash
    const before = fakePasswords.calls;
    const locked = await login(t, "ana", TEST_PASSWORD);
    expect(locked.status).toBe(429);
    const body = (await locked.json()) as ErrorBody;
    expect(body.error.code).toBe("locked");
    expect(body.error.retryAfterSeconds).toBe(15 * 60);
    expect(locked.headers.get("retry-after")).toBe(String(15 * 60));
    expect(fakePasswords.calls).toBe(before);

    // tentativas durante o bloqueio não o prolongam
    t.clock.advance(10 * 60_000);
    const later = await login(t, "ana", "outra-errada-xxx");
    expect(later.status).toBe(429);
    expect(((await later.json()) as ErrorBody).error.retryAfterSeconds).toBe(5 * 60);
    expect(fakePasswords.calls).toBe(before);

    // vencido o prazo, o login volta a funcionar
    t.clock.advance(5 * 60_000);
    expect((await login(t, "ana", TEST_PASSWORD)).status).toBe(200);
    expect(auditRows(t, "auth.login").some((r) => r.summary?.includes("locked"))).toBe(true);
  });

  it("a auditoria só guarda o nome digitado quando a conta existe; senão `anônimo`", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "joao" });
    // uma senha digitada no campo do usuário não pode ir parar na auditoria
    expect((await login(t, "Senha-Secreta-123", "x-qualquer-coisa")).status).toBe(401);
    expect((await login(t, "JOAO", "senha-errada-123")).status).toBe(401);
    for (let i = 0; i < 5; i++) await login(t, "Senha-Secreta-123", `x-${i}-qualquer`);
    expect((await login(t, "Senha-Secreta-123", "x")).status).toBe(429);
    const rows = auditRows(t, "auth.login");
    expect(rows.map((r) => r.username)).not.toContain("Senha-Secreta-123");
    expect(rows[0]).toMatchObject({ username: "anônimo", outcome: "denied" });
    expect(rows[1]).toMatchObject({ username: "joao", outcome: "denied" });
    expect(rows.at(-1)).toMatchObject({ username: "anônimo", outcome: "denied" });
    expect(rows.at(-1)?.summary).toContain("locked");
  });

  it("o bloqueio por conta vale para nomes inexistentes (não revela se a conta existe)", async () => {
    const t = await createTestApp();
    for (let i = 0; i < 5; i++) await login(t, "fantasma", `x-${i}-senha-qualquer`);
    expect((await login(t, "fantasma", "x")).status).toBe(429);
  });

  it("não bloqueia por IP: erros em outras contas do mesmo endereço não afetam ninguém (decisão 2026-12-04)", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "bia" });
    for (let i = 0; i < 12; i++) await login(t, `conta${i}`, "senha-errada-qualquer");
    const res = await login(t, "bia", TEST_PASSWORD);
    expect(res.status).toBe(200);
  });

  it("falhas fora da janela não somam; sucesso zera as falhas da conta", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "caio" });
    for (let i = 0; i < 4; i++) await login(t, "caio", "senha-errada-xxxx");
    expect((await login(t, "caio", TEST_PASSWORD)).status).toBe(200);
    // depois do sucesso, mais 4 falhas da conta ainda não bloqueiam
    t.clock.advance(16 * 60_000);
    for (let i = 0; i < 4; i++) await login(t, "caio", "senha-errada-xxxx");
    expect((await login(t, "caio", TEST_PASSWORD)).status).toBe(200);
  });

  it("recusa Origin estrangeiro antes de tudo", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "dani" });
    const res = await login(t, "dani", TEST_PASSWORD, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("responde 429 quando a fila de hash está cheia", async () => {
    const queue = new ScryptQueue(0);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const slow: AuthPasswords = {
      hash: fakePasswords.hash,
      verify: (p, s) =>
        queue.run(async () => {
          await gate;
          return fakePasswords.verify(p, s);
        }),
      dummy: (p) =>
        queue.run(async () => {
          await gate;
          await fakePasswords.dummy(p);
        }),
    };
    const t = await createTestApp({ moduleOptions: { auth: { passwords: slow } } });
    await t.createUser({ username: "edu" });
    const first = login(t, "edu", TEST_PASSWORD);
    const second = await login(t, "edu", TEST_PASSWORD);
    expect(second.status).toBe(429);
    release();
    expect((await first).status).toBe(200);
  });

  it.each([
    ["https", { transport: "https" as const, publicOrigin: "https://intranet.test" }],
    [
      "proxy com origem https",
      {
        transport: "proxy" as const,
        publicOrigin: "https://intranet.test",
        trustedProxies: ["127.0.0.1/32"],
      },
    ],
  ])("em %s emite __Host-nexhub_session com Secure", async (_n, config) => {
    const t = await createTestApp({ config });
    await t.createUser({ username: "fabi" });
    const res = await login(t, "fabi", TEST_PASSWORD);
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-nexhub_session=/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/Path=\//);
  });
});

describe("bloqueio sob concorrência e troca de senha (revisão T114)", () => {
  /** verificação lenta: várias tentativas ficam esperando o hash ao mesmo tempo */
  const slowPasswords: AuthPasswords = {
    ...fakePasswords,
    async verify(p, stored) {
      await new Promise((r) => setTimeout(r, 30));
      return fakePasswords.verify(p, stored);
    },
  };

  it("tentativas simultâneas não passam de 5 palpites; a senha certa depois do bloqueio recebe 429", async () => {
    const t = await createTestApp({ moduleOptions: { auth: { passwords: slowPasswords } } });
    await t.createUser({ username: "alvo" });
    const wrong = Array.from({ length: 12 }, (_, i) => login(t, "alvo", `errada-${i}-xxxxx`));
    const right = new Promise<Response>((resolve) =>
      setTimeout(() => resolve(login(t, "alvo", TEST_PASSWORD)), 10),
    );
    const results = await Promise.all([...wrong, right]);
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(5);
    expect(statuses.at(-1)).toBe(429); // a certa não é confirmada durante o bloqueio
  });

  it("senha atual errada na troca conta como falha da conta: a 6ª é recusada e o login também", async () => {
    const t = await createTestApp();
    const user = await t.createUser({ username: "dora" });
    const s = await t.loginAs(user);
    const change = (currentPassword: string) =>
      t.request("POST", "/auth/password", {
        session: s,
        body: { currentPassword, newPassword: "Senha-Nova-Bem-Longa-1" },
      });
    for (let i = 0; i < 5; i++) expect((await change(`errada-${i}-xxxxx`)).status).toBe(400);
    expect((await change(TEST_PASSWORD)).status).toBe(429);
    expect((await login(t, "dora", TEST_PASSWORD)).status).toBe(429);
  });
});
