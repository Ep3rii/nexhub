import { describe, expect, it } from "vitest";
import { createTestApp, TEST_PASSWORD, type TestApp, type TestSession } from "../../../test/helpers/app.ts";

// T070: rotas de usuários (FR-018/020/021/027, US3-4/5/6, contracts/api.md "Usuários").

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;

async function json(res: Response): Promise<Json> {
  return (await res.json()) as Json;
}

async function setup() {
  const t = await createTestApp();
  const admin = await t.userSession({ role: "admin", username: "chefe" });
  const editorRole = t.ctx.db
    .get()
    .prepare("SELECT id FROM access_roles WHERE seed_key = 'editor'")
    .get() as {
    id: number;
  };
  return { t, admin, editorRoleId: editorRole.id, adminRoleId: admin.user.role.id };
}

function create(t: TestApp, s: TestSession, body: Json) {
  return t.request("POST", "/users", { session: s, body });
}

const newUser = (roleId: number, extra: Json = {}) => ({
  username: "maria.silva",
  displayName: "Maria Silva",
  email: "maria@org.local",
  roleId,
  password: TEST_PASSWORD,
  ...extra,
});

function auditRows(t: TestApp, action: string) {
  return t.ctx.db
    .get()
    .prepare("SELECT username, item_id, outcome, summary FROM audit_events WHERE action = ? ORDER BY id")
    .all(action) as { username: string; item_id: string; outcome: string; summary: string }[];
}

describe("/users: cadastro, consulta e edição", () => {
  it("cria com troca de senha obrigatória, recusa nome repetido e senha fora da política", async () => {
    const { t, admin, editorRoleId } = await setup();
    const res = await create(t, admin, newUser(editorRoleId));
    expect(res.status).toBe(201);
    const user = await json(res);
    expect(user).toMatchObject({
      username: "maria.silva",
      displayName: "Maria Silva",
      email: "maria@org.local",
      role: { id: editorRoleId, name: "Editor", isSystem: false },
      status: "active",
      mustChangePassword: true,
      version: 1,
    });
    expect(user).not.toHaveProperty("passwordHash");

    const dup = await create(t, admin, newUser(editorRoleId, { username: "MARIA.SILVA" }));
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.fields.username).toMatch(/Já existe/);

    const weak = await create(t, admin, newUser(editorRoleId, { username: "joao", password: "curta" }));
    expect(weak.status).toBe(400);
    expect((await json(weak)).error.reason).toBe("password_policy");

    const [event] = auditRows(t, "access.user.create");
    expect(event?.username).toBe("chefe");
    expect(JSON.parse(event?.summary ?? "{}")).toEqual({
      usuario: "maria.silva",
      nome: "Maria Silva",
      perfil: "Editor",
    });
    expect(event?.summary).not.toContain(TEST_PASSWORD);
  });

  it("lista com busca, filtros e paginação", async () => {
    const { t, admin, editorRoleId } = await setup();
    for (const [username, displayName] of [
      ["ana", "Ana Souza"],
      ["bruno", "Bruno Lima"],
      ["carla", "Carla Souza"],
    ]) {
      expect(
        (await create(t, admin, newUser(editorRoleId, { username, displayName, email: null }))).status,
      ).toBe(201);
    }
    const page = await json(await t.request("GET", "/users", { session: admin, query: { q: "souza" } }));
    expect(page.items.map((u: Json) => u.username)).toEqual(["ana", "carla"]);
    expect(page.total).toBe(2);

    const byRole = await json(
      await t.request("GET", "/users", {
        session: admin,
        query: { roleId: String(editorRoleId), pageSize: "2" },
      }),
    );
    expect(byRole).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    expect(byRole.items).toHaveLength(2);

    // curinga do LIKE é texto comum na busca
    const none = await json(await t.request("GET", "/users", { session: admin, query: { q: "%" } }));
    expect(none.total).toBe(0);

    const options = await json(await t.request("GET", "/users/role-options", { session: admin }));
    expect(options.items.map((r: Json) => r.name)).toEqual(["Administrador", "Autor", "Editor"]);
  });

  it("edita com version e recusa versão antiga", async () => {
    const { t, admin, editorRoleId } = await setup();
    const user = await json(await create(t, admin, newUser(editorRoleId)));
    const ok = await t.request("PATCH", `/users/${user.id}`, {
      session: admin,
      body: { displayName: "Maria S. Costa", email: "", version: 1 },
    });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ displayName: "Maria S. Costa", email: null, version: 2 });

    const stale = await t.request("PATCH", `/users/${user.id}`, {
      session: admin,
      body: { displayName: "Outro", version: 1 },
    });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.reason).toBe("version_mismatch");

    const [event] = auditRows(t, "access.user.update");
    expect(JSON.parse(event?.summary ?? "{}")).toEqual({
      usuario: "maria.silva",
      nome: { de: "Maria Silva", para: "Maria S. Costa" },
      email: { de: "maria@org.local", para: null },
    });
  });

  it("exclui e depois responde 404", async () => {
    const { t, admin, editorRoleId } = await setup();
    const user = await json(await create(t, admin, newUser(editorRoleId)));
    expect((await t.request("DELETE", `/users/${user.id}`, { session: admin })).status).toBe(204);
    expect((await t.request("GET", `/users/${user.id}`, { session: admin })).status).toBe(404);
    expect((await t.request("GET", "/users/abc", { session: admin })).status).toBe(404);
  });
});

describe("/users: último administrador (FR-027, US3-4)", () => {
  it("o único administrador não se desativa, não troca de perfil e não é excluído", async () => {
    const { t, admin, editorRoleId } = await setup();
    const me = await json(await t.request("GET", `/users/${admin.user.id}`, { session: admin }));
    for (const body of [
      { status: "disabled", version: me.version },
      { roleId: editorRoleId, version: me.version },
    ]) {
      const res = await t.request("PATCH", `/users/${admin.user.id}`, { session: admin, body });
      expect(res.status).toBe(409);
      expect((await json(res)).error.reason).toBe("last_admin");
    }
    const del = await t.request("DELETE", `/users/${admin.user.id}`, { session: admin });
    expect(del.status).toBe(409);
    expect((await json(del)).error.reason).toBe("last_admin");
  });

  it("com outro administrador ativo, a operação é permitida", async () => {
    const { t, admin, editorRoleId } = await setup();
    const other = await t.createUser({ role: "admin" });
    const res = await t.request("PATCH", `/users/${other.id}`, {
      session: admin,
      body: { roleId: editorRoleId, version: 1 },
    });
    expect(res.status).toBe(200);
    expect((await json(res)).role.isSystem).toBe(false);
  });
});

describe("/users: status, senha temporária e sessões", () => {
  it("desativar encerra as sessões na hora e impede o login (US3-5)", async () => {
    const { t, admin, editorRoleId } = await setup();
    const target = await t.userSession({ role: editorRoleId, username: "alvo" });
    expect((await t.request("GET", "/auth/me", { session: target })).status).toBe(200);

    const res = await t.request("PATCH", `/users/${target.user.id}`, {
      session: admin,
      body: { status: "disabled", version: 1 },
    });
    expect(res.status).toBe(200);
    expect((await t.request("GET", "/auth/me", { session: target })).status).toBe(401);
    const login = await t.request("POST", "/auth/login", {
      body: { username: "alvo", password: TEST_PASSWORD },
    });
    expect(login.status).toBe(401);

    const back = await t.request("PATCH", `/users/${target.user.id}`, {
      session: admin,
      body: { status: "active", version: 2 },
    });
    expect(back.status).toBe(200);
    const again = await t.request("POST", "/auth/login", {
      body: { username: "alvo", password: TEST_PASSWORD },
    });
    expect(again.status).toBe(200);
  });

  it("redefinir senha gera senha temporária, exige troca e encerra as sessões (US3-6)", async () => {
    const { t, admin, editorRoleId } = await setup();
    const target = await t.userSession({ role: editorRoleId, username: "alvo" });
    const res = await t.request("POST", `/users/${target.user.id}/reset-password`, { session: admin });
    expect(res.status).toBe(200);
    const { temporaryPassword } = await json(res);
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(12);

    expect((await t.request("GET", "/auth/me", { session: target })).status).toBe(401);
    const login = await t.request("POST", "/auth/login", {
      body: { username: "alvo", password: temporaryPassword },
    });
    expect(login.status).toBe(200);
    expect((await json(login)).mustChangePassword).toBe(true);

    const [event] = auditRows(t, "access.user.reset_password");
    expect(event?.summary).not.toContain(temporaryPassword);
  });

  it("quem redefine a própria senha continua na sessão atual", async () => {
    const { t, admin } = await setup();
    const res = await t.request("POST", `/users/${admin.user.id}/reset-password`, { session: admin });
    expect(res.status).toBe(200);
    const me = await t.request("GET", "/auth/me", { session: admin });
    expect(me.status).toBe(200);
    expect((await json(me)).mustChangePassword).toBe(true);
  });
});

describe("/users: escalada de privilégio", () => {
  it("quem gerencia usuários sem ser administrador não mexe em administradores", async () => {
    const { t, admin, adminRoleId } = await setup();
    // perfil sem permissões: o Editor semeado tem concessões do site (002), que a delegação
    // impede quem só gerencia usuários de atribuir
    const commonRoleId = t.createRole("Comum sem permissões");
    const manager = await t.userSession({
      role: (["view", "create", "edit", "delete"] as const).map((action) => ({
        resource: "access.users",
        action,
        scope: "all" as const,
      })),
    });
    const plain = await json(await create(t, admin, newUser(commonRoleId)));

    const attempts: [string, string, Json | undefined][] = [
      ["POST", "/users", newUser(adminRoleId, { username: "intruso" })],
      ["PATCH", `/users/${plain.id}`, { roleId: adminRoleId, version: plain.version }],
      ["PATCH", `/users/${manager.user.id}`, { roleId: adminRoleId, version: 1 }],
      ["PATCH", `/users/${admin.user.id}`, { displayName: "Trocado", version: 1 }],
      ["POST", `/users/${admin.user.id}/reset-password`, undefined],
      ["DELETE", `/users/${admin.user.id}`, undefined],
    ];
    for (const [method, path, body] of attempts) {
      const res = await t.request(method, path, { session: manager, ...(body ? { body } : {}) });
      expect(res.status, `${method} ${path}`).toBe(403);
    }

    // as demais contas continuam administráveis
    const ok = await t.request("PATCH", `/users/${plain.id}`, {
      session: manager,
      body: { displayName: "Ajustado", version: plain.version },
    });
    expect(ok.status).toBe(200);
    expect((await create(t, manager, newUser(commonRoleId, { username: "nova.conta" }))).status).toBe(201);
  });

  it("quem não é administrador não assume contas com perfil mais amplo (senha, edição, exclusão)", async () => {
    const { t } = await setup();
    const manager = await t.userSession({
      role: (["view", "edit", "delete"] as const).map((action) => ({
        resource: "access.users",
        action,
        scope: "all" as const,
      })),
    });
    const powerful = await t.createUser({
      username: "poderosa",
      role: [{ resource: "access.roles", action: "edit", scope: "all" }],
    });
    const plain = await t.createUser({
      username: "comum",
      role: [{ resource: "access.users", action: "view", scope: "all" }],
    });
    const attempts: [string, string, Json | undefined][] = [
      ["POST", `/users/${powerful.id}/reset-password`, undefined],
      ["PATCH", `/users/${powerful.id}`, { status: "disabled", version: 1 }],
      ["DELETE", `/users/${powerful.id}`, undefined],
    ];
    for (const [method, path, body] of attempts) {
      const res = await t.request(method, path, { session: manager, ...(body ? { body } : {}) });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect((await json(res)).error.message).toContain("só um administrador pode alterá-la");
    }
    expect((await t.request("POST", `/users/${plain.id}/reset-password`, { session: manager })).status).toBe(
      200,
    );
  });

  it("quem não é administrador só atribui perfil coberto pelo seu e não troca o próprio", async () => {
    const { t, admin } = await setup();
    const manage = (["view", "create", "edit"] as const).map((action) => ({
      resource: "access.users",
      action,
      scope: "all" as const,
    }));
    const manager = await t.userSession({ role: manage });
    const narrow = await json(
      await t.request("POST", "/roles", { session: admin, body: { name: "Só leitura" } }),
    );
    await t.request("PUT", `/roles/${narrow.id}`, {
      session: admin,
      body: {
        name: narrow.name,
        permissions: [{ resource: "access.users", action: "view", scope: "all" }],
        version: 1,
      },
    });
    const broad = await json(await t.request("POST", "/roles", { session: admin, body: { name: "Amplo" } }));
    await t.request("PUT", `/roles/${broad.id}`, {
      session: admin,
      body: {
        name: broad.name,
        permissions: [{ resource: "access.users", action: "delete", scope: "all" }],
        version: 1,
      },
    });

    expect((await create(t, manager, newUser(broad.id, { username: "amplo.um" }))).status).toBe(403);
    const ok = await create(t, manager, newUser(narrow.id, { username: "estreito.um" }));
    expect(ok.status).toBe(201);
    const u = await json(ok);
    const promote = await t.request("PATCH", `/users/${u.id}`, {
      session: manager,
      body: { roleId: broad.id, version: u.version },
    });
    expect(promote.status).toBe(403);
    const self = await t.request("PATCH", `/users/${manager.user.id}`, {
      session: manager,
      body: { roleId: narrow.id, version: 1 },
    });
    expect(self.status).toBe(403);
    expect((await json(self)).error.message).toContain("próprio perfil");
  });

  it("perfil só com ver usuários lista mas não altera (checkpoint da US3)", async () => {
    const { t, admin, editorRoleId } = await setup();
    const viewer = await t.userSession({
      role: [{ resource: "access.users", action: "view", scope: "all" }],
    });
    const plain = await json(await create(t, admin, newUser(editorRoleId)));
    expect((await t.request("GET", "/users", { session: viewer })).status).toBe(200);
    expect((await t.request("GET", `/users/${plain.id}`, { session: viewer })).status).toBe(200);
    expect((await create(t, viewer, newUser(editorRoleId, { username: "outra" }))).status).toBe(403);
    expect(
      (
        await t.request("PATCH", `/users/${plain.id}`, {
          session: viewer,
          body: { displayName: "X", version: 1 },
        })
      ).status,
    ).toBe(403);
    expect((await t.request("DELETE", `/users/${plain.id}`, { session: viewer })).status).toBe(403);
    expect((await t.request("POST", `/users/${plain.id}/reset-password`, { session: viewer })).status).toBe(
      403,
    );
  });
});
