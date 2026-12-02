import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";

// T071: perfis, matriz e catálogo de recursos (FR-022/023/023a/024, US3-1/3/7/9).

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

async function setup() {
  const t = await createTestApp();
  const admin = await t.userSession({ role: "admin" });
  return { t, admin };
}

async function newRole(t: TestApp, s: TestSession, name = "Comunicação"): Promise<Json> {
  const res = await t.request("POST", "/roles", {
    session: s,
    body: { name, description: "Equipe de comunicação" },
  });
  expect(res.status).toBe(201);
  return json(res);
}

function put(t: TestApp, s: TestSession, role: Json, permissions: Json[], extra: Json = {}) {
  return t.request("PUT", `/roles/${role.id}`, {
    session: s,
    body: { name: role.name, description: role.description, permissions, version: role.version, ...extra },
  });
}

describe("/roles", () => {
  it("lista com contagem de usuários; Administrador não é editável nem excluível (US3-3)", async () => {
    const { t, admin } = await setup();
    const list = await json(await t.request("GET", "/roles", { session: admin }));
    expect(list.items.map((r: Json) => [r.name, r.isSystem, r.userCount])).toEqual([
      ["Administrador", true, 1],
      ["Autor", false, 0],
      ["Editor", false, 0],
    ]);
    const adminRole = list.items[0];
    const edit = await put(t, admin, adminRole, []);
    expect(edit.status).toBe(403);
    expect((await t.request("DELETE", `/roles/${adminRole.id}`, { session: admin })).status).toBe(403);
    const detail = await json(await t.request("GET", `/roles/${adminRole.id}`, { session: admin }));
    expect(detail).toMatchObject({ isSystem: true, permissions: [] });
  });

  it("cria, recusa nome repetido e exclui; perfil com usuários exige mover antes (US3-7)", async () => {
    const { t, admin } = await setup();
    const role = await newRole(t, admin);
    expect(role).toMatchObject({
      name: "Comunicação",
      isSystem: false,
      userCount: 0,
      version: 1,
      permissions: [],
    });
    // acentos também contam como a mesma letra (o NOCASE do SQLite só cobre ASCII)
    const dup = await t.request("POST", "/roles", { session: admin, body: { name: "COMUNICAÇÃO" } });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.fields.name).toMatch(/Já existe/);

    const member = await t.createUser({ role: role.id });
    const inUse = await t.request("DELETE", `/roles/${role.id}`, { session: admin });
    expect(inUse.status).toBe(409);
    expect((await json(inUse)).error).toMatchObject({ reason: "role_in_use" });

    const editor = (await json(await t.request("GET", "/roles", { session: admin }))).items.find(
      (r: Json) => r.name === "Editor",
    );
    const moved = await t.request("PATCH", `/users/${member.id}`, {
      session: admin,
      body: { roleId: editor.id, version: 1 },
    });
    expect(moved.status).toBe(200);
    expect((await t.request("DELETE", `/roles/${role.id}`, { session: admin })).status).toBe(204);
  });

  it("PUT substitui nome, descrição e matriz de uma vez, inclusive permissões que tinham áreas", async () => {
    const { t, admin } = await setup();
    const rh = t.createArea("RH");
    const com = t.createArea("Comunicação");
    let role = await newRole(t, admin);

    let res = await put(t, admin, role, [
      { resource: "test.documents", action: "edit", scope: "own", allAreas: false, areaIds: [rh, com] },
      { resource: "test.documents", action: "view", scope: "all" },
      { resource: "access.users", action: "view", scope: "none" },
    ]);
    expect(res.status).toBe(200);
    role = await json(res);
    expect(role.version).toBe(2);
    expect(role.permissions).toEqual([
      {
        resource: "test.documents",
        action: "edit",
        scope: "own",
        allAreas: false,
        areaIds: [rh, com].sort(),
      },
      { resource: "test.documents", action: "view", scope: "all", allAreas: true, areaIds: [] },
    ]);

    res = await put(
      t,
      admin,
      role,
      [{ resource: "test.documents", action: "edit", scope: "all", allAreas: false, areaIds: [] }],
      {
        name: "Comunicação Interna",
      },
    );
    expect(res.status).toBe(200);
    role = await json(res);
    expect(role).toMatchObject({ name: "Comunicação Interna", version: 3 });
    // lista vazia com allAreas=false: vale para nenhuma área (FR-023a)
    expect(role.permissions).toEqual([
      { resource: "test.documents", action: "edit", scope: "all", allAreas: false, areaIds: [] },
    ]);
    const areaRows = t.ctx.db
      .get()
      .prepare("SELECT count(*) AS n FROM access_role_permission_areas WHERE role_id = ?")
      .get(role.id) as { n: number };
    expect(areaRows.n).toBe(0);

    const [event] = (
      t.ctx.db
        .get()
        .prepare("SELECT summary FROM audit_events WHERE action = 'access.role.update' ORDER BY id DESC")
        .all() as {
        summary: string;
      }[]
    ).slice(0, 1);
    expect(JSON.parse(event?.summary ?? "{}")).toMatchObject({
      nome: { de: "Comunicação", para: "Comunicação Interna" },
      matriz: { "test.documents:view": { de: "all", para: null } },
    });
  });

  it("recusa a matriz inválida sem gravar nada", async () => {
    const { t, admin } = await setup();
    const role = await newRole(t, admin);
    const cases: [Json, RegExp][] = [
      [{ resource: "access.users", action: "view", scope: "own" }, /Próprios/],
      [{ resource: "nao.existe", action: "view", scope: "all" }, /Recurso desconhecido/],
      [{ resource: "access.users", action: "publish", scope: "all" }, /não existe neste recurso/],
      [
        { resource: "access.users", action: "view", scope: "all", allAreas: false, areaIds: [] },
        /não é separado por área/,
      ],
      [
        { resource: "test.documents", action: "view", scope: "all", allAreas: false, areaIds: [999] },
        /Área inexistente/,
      ],
    ];
    for (const [perm, message] of cases) {
      const res = await put(t, admin, role, [perm]);
      expect(res.status, JSON.stringify(perm)).toBe(400);
      expect(JSON.stringify((await json(res)).error.fields)).toMatch(message);
    }
    // "criar" só aceita Nenhum ou Todos (esquema compartilhado)
    expect(
      (await put(t, admin, role, [{ resource: "test.documents", action: "create", scope: "own" }])).status,
    ).toBe(400);
    const after = await json(await t.request("GET", `/roles/${role.id}`, { session: admin }));
    expect(after).toMatchObject({ version: 1, permissions: [] });
  });

  it("versão antiga é recusada com 409", async () => {
    const { t, admin } = await setup();
    const role = await newRole(t, admin);
    expect((await put(t, admin, role, [])).status).toBe(200);
    const stale = await put(t, admin, role, [{ resource: "access.users", action: "view", scope: "all" }]);
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.reason).toBe("version_mismatch");
  });

  it("mudanças na matriz valem na próxima requisição, sem novo login (US3-1, US3-9)", async () => {
    const { t, admin } = await setup();
    let role = await newRole(t, admin);
    const member = t.loginAs(await t.createUser({ role: role.id }));
    expect((await t.request("GET", "/users", { session: member })).status).toBe(403);

    role = await json(
      await put(t, admin, role, [{ resource: "access.users", action: "view", scope: "all" }]),
    );
    expect((await t.request("GET", "/users", { session: member })).status).toBe(200);
    expect((await json(await t.request("GET", "/auth/me", { session: member }))).permissions).toEqual([
      { resource: "access.users", action: "view", scope: "all", allAreas: true, areaIds: [] },
    ]);

    await put(t, admin, role, []);
    expect((await t.request("GET", "/users", { session: member })).status).toBe(403);
  });

  it("exclui perfil com permissões restritas a áreas", async () => {
    const { t, admin } = await setup();
    const rh = t.createArea("RH");
    const role = await newRole(t, admin);
    await put(t, admin, role, [
      { resource: "test.documents", action: "edit", scope: "own", allAreas: false, areaIds: [rh] },
    ]);
    expect((await t.request("DELETE", `/roles/${role.id}`, { session: admin })).status).toBe(204);
    const left = t.ctx.db.get().prepare("SELECT count(*) AS n FROM access_role_permission_areas").get() as {
      n: number;
    };
    expect(left.n).toBe(0);
  });
});

describe("/roles: delegação (quem não é administrador só concede o que tem)", () => {
  const roleEditor = [
    { resource: "access.roles", action: "view", scope: "all" },
    { resource: "access.roles", action: "edit", scope: "all" },
    { resource: "access.users", action: "view", scope: "all" },
  ] as const;

  it("concede o que tem, recusa o que não tem e não altera o próprio perfil", async () => {
    const { t, admin } = await setup();
    const delegate = await t.userSession({ role: roleEditor.map((g) => ({ ...g })) });
    let role = await newRole(t, admin);

    const wider = await put(t, delegate, role, [
      { resource: "access.users", action: "view", scope: "all" },
      { resource: "access.users", action: "delete", scope: "all" },
    ]);
    expect(wider.status).toBe(403);
    expect((await json(wider)).error.message).toContain("Usuários: Excluir");
    expect((await json(await t.request("GET", `/roles/${role.id}`, { session: admin }))).permissions).toEqual(
      [],
    );

    const ok = await put(t, delegate, role, [{ resource: "access.users", action: "view", scope: "all" }]);
    expect(ok.status).toBe(200);
    role = await json(ok);

    const own = await json(await t.request("GET", `/roles/${delegate.user.role.id}`, { session: admin }));
    const self = await put(t, delegate, own, [
      ...roleEditor,
      { resource: "access.users", action: "edit", scope: "all" },
    ]);
    expect(self.status).toBe(403);
    expect((await json(self)).error.message).toContain("próprio perfil");
  });

  it("reduzir ou manter o que o perfil já tinha é permitido mesmo sem ter a permissão", async () => {
    const { t, admin } = await setup();
    const delegate = await t.userSession({ role: roleEditor.map((g) => ({ ...g })) });
    let role = await newRole(t, admin);
    role = await json(
      await put(t, admin, role, [
        { resource: "access.users", action: "delete", scope: "all" },
        { resource: "access.users", action: "edit", scope: "all" },
      ]),
    );

    // mantém "excluir" (que o delegado não tem) e retira "editar": permitido
    const kept = await put(
      t,
      delegate,
      role,
      [{ resource: "access.users", action: "delete", scope: "all" }],
      {
        name: "Comunicação (revisado)",
      },
    );
    expect(kept.status).toBe(200);
    expect((await json(kept)).permissions.map((p: Json) => p.action)).toEqual(["delete"]);
  });

  it("o administrador concede qualquer permissão", async () => {
    const { t, admin } = await setup();
    const role = await newRole(t, admin);
    const res = await put(t, admin, role, [{ resource: "access.users", action: "delete", scope: "all" }]);
    expect(res.status).toBe(200);
  });
});

describe("/resources", () => {
  it("devolve o catálogo da matriz, sem os recursos só de administrador", async () => {
    const { t, admin } = await setup();
    const { items } = await json(await t.request("GET", "/resources", { session: admin }));
    const ids = items.map((r: Json) => r.id);
    expect(ids).toEqual(
      expect.arrayContaining(["access.users", "access.roles", "access.areas", "test.documents"]),
    );
    expect(items.find((r: Json) => r.id === "test.documents")).toEqual({
      id: "test.documents",
      label: "Documentos de teste",
      actions: ["view", "create", "edit", "delete"],
      ownable: true,
      areaScoped: true,
    });
    const adminOnly = t.ctx.resources
      .all()
      .filter((r) => r.adminOnly)
      .map((r) => r.id);
    for (const id of adminOnly) expect(ids).not.toContain(id);
  });
});
