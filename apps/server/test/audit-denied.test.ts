import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers/app.ts";

// T116 (a, b): toda recusa `403` grava exatamente um evento `denied` (contracts/api.md
// "Permissão": recusa → 403 + auditoria), venha ela da guarda, do `authz`, do serviço ou da
// verificação de origem/CSRF/troca de senha obrigatória.

interface Row {
  username: string;
  action: string;
  resource: string;
  item_id: string | null;
  outcome: string;
  summary: string;
}

const deniedEvents = (t: TestApp) =>
  t.db
    .get()
    .prepare(
      "SELECT username, action, resource, item_id, outcome, summary FROM audit_events WHERE outcome = 'denied' ORDER BY id",
    )
    .all() as unknown as Row[];

/** Roda `fn` (que deve dar 403) e devolve os eventos `denied` novos. */
async function newDenied(t: TestApp, fn: () => Promise<Response>): Promise<Row[]> {
  const before = deniedEvents(t).length;
  const res = await fn();
  expect(res.status).toBe(403);
  return deniedEvents(t).slice(before);
}

describe("recusas 403 auditadas", () => {
  it("recusa do serviço (perfil de sistema) grava um `denied` com a ação da rota", async () => {
    const t = await createTestApp();
    const admin = await t.userSession({ role: "admin", username: "chefe" });
    const role = t.db.get().prepare("SELECT id FROM access_roles WHERE is_system = 1").get() as {
      id: number;
    };
    const events = await newDenied(t, () => t.request("DELETE", `/roles/${role.id}`, { session: admin }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      username: "chefe",
      action: "access.roles.delete",
      resource: "access.roles",
      item_id: String(role.id),
    });
    expect(JSON.parse(events[0]?.summary ?? "{}").motivo).toBeTruthy();
  });

  it("recusa do serviço (alterar administrador sem ser administrador) grava um `denied`", async () => {
    const t = await createTestApp();
    const admin = await t.userSession({ role: "admin", username: "chefe" });
    const manager = await t.userSession({
      username: "gerente",
      role: [
        { resource: "access.users", action: "view", scope: "all" },
        { resource: "access.users", action: "edit", scope: "all" },
      ],
    });
    const events = await newDenied(t, () =>
      t.request("POST", `/users/${admin.user.id}/reset-password`, { session: manager }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ username: "gerente", action: "access.users.edit" });
  });

  it("recusa da matriz (authz) e de rota só do administrador não são gravadas duas vezes", async () => {
    const t = await createTestApp();
    const member = await t.userSession({ username: "membro" });
    const byMatrix = await newDenied(t, () => t.request("GET", "/users", { session: member }));
    expect(byMatrix).toHaveLength(1);
    expect(byMatrix[0]).toMatchObject({ action: "access.users.view", username: "membro" });
    const adminOnly = await newDenied(t, () => t.request("GET", "/backups", { session: member }));
    expect(adminOnly).toHaveLength(1);
  });

  it("token CSRF inválido grava `auth.csrf` com o usuário da sessão", async () => {
    const t = await createTestApp();
    const s = await t.userSession({ username: "ana" });
    const events = await newDenied(t, () =>
      t.request("POST", "/auth/password", {
        session: s,
        csrf: "x".repeat(43),
        body: { currentPassword: "a", newPassword: "b" },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ username: "ana", action: "auth.csrf", resource: "/auth/password" });
  });

  it("login sem o token pré-sessão grava `auth.csrf` como `anônimo` (T051, quickstart 53)", async () => {
    const t = await createTestApp();
    await t.createUser({ username: "ana" });
    const events = await newDenied(t, () =>
      t.request("POST", "/auth/login", { csrf: null, body: { username: "ana", password: "x" } }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ username: "anônimo", action: "auth.csrf", resource: "/auth/login" });
    expect(JSON.parse(events[0]?.summary ?? "{}")).toEqual({ metodo: "POST" });
  });

  it("Origin inválido grava `auth.origin` (anônimo: a sessão não é lida)", async () => {
    const t = await createTestApp();
    const s = await t.userSession({ username: "ana" });
    const events = await newDenied(t, () =>
      t.request("POST", "/auth/logout", { session: s, origin: "http://evil.test" }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ username: "anônimo", action: "auth.origin", resource: "/auth/logout" });
    expect(JSON.parse(events[0]?.summary ?? "{}")).toMatchObject({ origem: "http://evil.test" });
  });

  it("troca de senha obrigatória pendente grava `auth.must_change_password`", async () => {
    const t = await createTestApp();
    const s = await t.userSession({ username: "novato", mustChangePassword: true, role: "admin" });
    const events = await newDenied(t, () => t.request("GET", "/users", { session: s }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ username: "novato", action: "auth.must_change_password" });
  });
});
