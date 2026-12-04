import { DEFAULT_SECURITY_PARAMS, type ResourceDefinition } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { DbHandle } from "../../core/db/connection.ts";
import { migrate } from "../../core/db/migrator.ts";
import type { AppError } from "../../core/http/errors.ts";
import { silentLogger } from "../../core/log/index.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002-seed.ts";
import { createPermissionProvider, syncKnownResources } from "./providers.ts";
import { createRepo } from "./repo.ts";
import { createUsersService } from "./users.service.ts";

const DOCS: ResourceDefinition = {
  id: "test.documents",
  label: "Documentos",
  actions: ["view", "create", "edit", "delete"],
  ownable: true,
  areaScoped: true,
  defaultGrants: {
    editor: [
      { action: "view", scope: "all" },
      { action: "edit", scope: "all" },
    ],
    author: [
      { action: "view", scope: "own" },
      { action: "create", scope: "all" },
    ],
  },
};

const fakeHash = async (p: string) => `scrypt$fake$${p.length}`;

function setup(resources: ResourceDefinition[] = [DOCS]) {
  const db = new DbHandle({ path: ":memory:" });
  migrate(db.get(), [{ module: "access", migrations: [m001, m002] }]);
  const repo = createRepo(() => db.get());
  const services: Record<string, unknown> = {
    system: { get: () => ({ value: DEFAULT_SECURITY_PARAMS, version: 1 }) },
  };
  let list = resources;
  const ctx = {
    db,
    clock: () => new Date("2026-12-02T10:00:00Z"),
    service: <T>(m: string) => services[m] as T,
    resources: { all: () => list, get: (id: string) => list.find((r) => r.id === id) },
    logger: silentLogger,
  };
  const roleId = (name: string) =>
    (db.get().prepare("SELECT id FROM access_roles WHERE name = ?").get(name) as { id: number }).id;
  return {
    db,
    repo,
    roleId,
    users: createUsersService(ctx, repo, { hash: fakeHash }),
    perms: createPermissionProvider(repo),
    boot: (next?: ResourceDefinition[]) => {
      if (next) list = next;
      syncKnownResources(ctx, repo);
    },
  };
}

const PASSWORD = "Correta-Cavalo-Bateria-9";

describe("seed e restrições", () => {
  it("cria Administrador (sistema), Editor e Autor", () => {
    const { db } = setup();
    expect(db.get().prepare("SELECT name, is_system, seed_key FROM access_roles ORDER BY id").all()).toEqual([
      { name: "Administrador", is_system: 1, seed_key: null },
      { name: "Editor", is_system: 0, seed_key: "editor" },
      { name: "Autor", is_system: 0, seed_key: "author" },
    ]);
  });

  it("o perfil Administrador é imutável e não pode ser excluído; só existe um", () => {
    const { db } = setup();
    const conn = db.get();
    expect(() => conn.exec("UPDATE access_roles SET name = 'Root' WHERE is_system = 1")).toThrow(
      /não pode ser alterado/,
    );
    expect(() => conn.exec("DELETE FROM access_roles WHERE is_system = 1")).toThrow(/não pode ser excluído/);
    expect(() => conn.exec("UPDATE access_roles SET is_system = 1 WHERE name = 'Editor'")).toThrow();
  });

  it("nomes de perfil e de área são únicos sem diferenciar maiúsculas", () => {
    const { db } = setup();
    const now = "2026-12-02";
    expect(() =>
      db
        .get()
        .prepare("INSERT INTO access_roles (name, created_at, updated_at) VALUES ('editor', ?, ?)")
        .run(now, now),
    ).toThrow(/UNIQUE/);
    db.get()
      .prepare("INSERT INTO access_areas (name, created_at, updated_at) VALUES ('RH', ?, ?)")
      .run(now, now);
    expect(() =>
      db
        .get()
        .prepare("INSERT INTO access_areas (name, created_at, updated_at) VALUES ('rh', ?, ?)")
        .run(now, now),
    ).toThrow(/UNIQUE/);
  });

  it("área referenciada por permissão não pode ser excluída; excluir a permissão leva as áreas junto", () => {
    const { db, roleId } = setup();
    const c = db.get();
    const editor = roleId("Editor");
    c.prepare("INSERT INTO access_areas (id, name, created_at, updated_at) VALUES (7, 'RH', 'x', 'x')").run();
    c.prepare(
      "INSERT INTO access_role_permissions (role_id, resource, action, scope, all_areas) VALUES (?, 'test.documents', 'view', 'all', 0)",
    ).run(editor);
    c.prepare(
      "INSERT INTO access_role_permission_areas (role_id, resource, action, area_id) VALUES (?, 'test.documents', 'view', 7)",
    ).run(editor);
    expect(() => c.exec("DELETE FROM access_areas WHERE id = 7")).toThrow(/FOREIGN KEY/);
    c.prepare("DELETE FROM access_role_permissions WHERE role_id = ?").run(editor);
    expect(c.prepare("SELECT count(*) AS n FROM access_role_permission_areas").get()).toEqual({ n: 0 });
  });

  it("recusa `own` em criar", () => {
    const { db, roleId } = setup();
    expect(() =>
      db
        .get()
        .prepare(
          "INSERT INTO access_role_permissions (role_id, resource, action, scope) VALUES (?, 'test.documents', 'create', 'own')",
        )
        .run(roleId("Autor")),
    ).toThrow(/CHECK/);
  });
});

describe("sincronização de recursos no boot", () => {
  it("aplica defaultGrants uma única vez aos perfis de exemplo", async () => {
    const t = setup();
    t.boot();
    expect(t.repo.grantsForRole(t.roleId("Editor"))).toEqual([
      { resource: "test.documents", action: "edit", scope: "all", allAreas: true, areaIds: [] },
      { resource: "test.documents", action: "view", scope: "all", allAreas: true, areaIds: [] },
    ]);
    expect(t.repo.grantsForRole(t.roleId("Autor")).map((g) => `${g.action}:${g.scope}`)).toEqual([
      "create:all",
      "view:own",
    ]);
    t.boot();
    expect(t.repo.grantsForRole(t.roleId("Editor"))).toHaveLength(2);
  });

  it("permissão removida pelo admin não volta no boot seguinte", () => {
    const t = setup();
    t.boot();
    t.db
      .get()
      .prepare("DELETE FROM access_role_permissions WHERE role_id = ? AND action = 'edit'")
      .run(t.roleId("Editor"));
    t.boot();
    expect(t.repo.grantsForRole(t.roleId("Editor")).map((g) => g.action)).toEqual(["view"]);
  });

  it("perfis personalizados ficam com `none` em recursos novos", () => {
    const t = setup([]);
    t.boot();
    t.db
      .get()
      .prepare("INSERT INTO access_roles (name, created_at, updated_at) VALUES ('Comunicação', 'x', 'x')")
      .run();
    t.boot([DOCS]);
    expect(t.repo.grantsForRole(t.roleId("Comunicação"))).toEqual([]);
    expect(t.repo.grantsForRole(t.roleId("Editor"))).toHaveLength(2);
  });

  it("recurso adminOnly nunca recebe defaultGrants", () => {
    const t = setup([{ ...DOCS, id: "test.secret", adminOnly: true }]);
    t.boot();
    expect(t.repo.grantsForRole(t.roleId("Editor"))).toEqual([]);
  });

  it("recusa defaultGrants inconsistente com o recurso", () => {
    const t = setup([{ ...DOCS, ownable: false }]);
    expect(() => t.boot()).toThrow(/own/);
    expect(t.db.get().prepare("SELECT count(*) AS n FROM access_known_resources").get()).toEqual({ n: 0 });
  });
});

describe("PermissionProvider", () => {
  it("Administrador tem tudo; demais recebem as concessões do perfil com áreas", async () => {
    const t = setup();
    t.boot();
    const admin = await t.users.createUser({
      username: "admin",
      displayName: "Admin",
      roleId: t.roleId("Administrador"),
      password: PASSWORD,
    });
    const ed = await t.users.createUser({
      username: "edu",
      displayName: "Edu",
      roleId: t.roleId("Editor"),
      password: PASSWORD,
    });
    expect(await t.perms.grantsFor(admin.id)).toEqual({ isAdmin: true, grants: [] });
    const c = t.db.get();
    c.prepare("INSERT INTO access_areas (id, name, created_at, updated_at) VALUES (3, 'TI', 'x', 'x')").run();
    c.prepare("UPDATE access_role_permissions SET all_areas = 0 WHERE role_id = ? AND action = 'view'").run(
      t.roleId("Editor"),
    );
    c.prepare(
      "INSERT INTO access_role_permission_areas (role_id, resource, action, area_id) VALUES (?, 'test.documents', 'view', 3)",
    ).run(t.roleId("Editor"));
    const g = await t.perms.grantsFor(ed.id);
    expect(g.isAdmin).toBe(false);
    expect(g.grants.find((x) => x.action === "view")).toEqual({
      resource: "test.documents",
      action: "view",
      scope: "all",
      allAreas: false,
      areaIds: [3],
    });
    c.prepare("UPDATE access_users SET status = 'disabled' WHERE id = ?").run(ed.id);
    expect(await t.perms.grantsFor(ed.id)).toEqual({ isAdmin: false, grants: [] });
  });
});

describe("serviço de usuários", () => {
  it("cria usuário normalizando o nome e devolve AuthUser só se ativo", async () => {
    const t = setup();
    const { id } = await t.users.createUser({
      username: "  Ana.Silva ",
      displayName: "Ana Silva",
      roleId: t.roleId("Autor"),
      password: PASSWORD,
      mustChangePassword: true,
    });
    expect(t.users.getAuthUser(id)).toEqual({
      id,
      username: "ana.silva",
      displayName: "Ana Silva",
      role: { id: t.roleId("Autor"), name: "Autor", isSystem: false },
      mustChangePassword: true,
    });
    expect(t.users.findForLogin("ANA.SILVA")).toMatchObject({
      id,
      status: "active",
      passwordHash: "scrypt$fake$24",
    });
    t.db.get().prepare("UPDATE access_users SET status = 'disabled' WHERE id = ?").run(id);
    expect(t.users.getAuthUser(id)).toBeNull();
    expect(t.users.findForLogin("ana.silva")?.status).toBe("disabled");
    expect(t.users.findForLogin("nome inválido!")).toBeNull();
    expect(t.users.getAuthUser(999)).toBeNull();
  });

  it("valida campos, a política de senha e o nome único", async () => {
    const t = setup();
    const base = { username: "bia", displayName: "Bia", roleId: t.roleId("Autor"), password: PASSWORD };
    const err = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        return e as AppError;
      }
      throw new Error("esperava erro");
    };
    const bad = await err(
      t.users.createUser({ ...base, username: "x", displayName: "", email: "nao-email", roleId: 999 }),
    );
    expect(bad.code).toBe("validation");
    expect(Object.keys(bad.fields ?? {}).sort()).toEqual(["displayName", "email", "roleId", "username"]);
    expect((await err(t.users.createUser({ ...base, password: "curta" }))).reason).toBe("password_policy");
    expect((await err(t.users.createUser({ ...base, password: "unbelievable" }))).reason).toBe(
      "password_policy",
    );
    await t.users.createUser(base);
    expect((await err(t.users.createUser({ ...base, username: "BIA" }))).code).toBe("conflict");
  });

  it("troca de senha, senha temporária e último login", async () => {
    const t = setup();
    const { id } = await t.users.createUser({
      username: "caio",
      displayName: "Caio",
      roleId: t.roleId("Editor"),
      password: PASSWORD,
    });
    t.users.setPassword(id, "scrypt$novo", { mustChange: false });
    expect(t.repo.userById(id)).toMatchObject({
      password_hash: "scrypt$novo",
      must_change_password: 0,
      version: 2,
    });
    const temp = await t.users.resetTemporaryPassword(id);
    expect(temp.length).toBeGreaterThanOrEqual(16);
    expect(t.repo.userById(id)).toMatchObject({
      password_hash: `scrypt$fake$${temp.length}`,
      must_change_password: 1,
    });
    expect(t.users.getAuthUser(id)?.mustChangePassword).toBe(true);
    t.users.recordLogin(id);
    expect(t.repo.userById(id)?.last_login_at).toBe("2026-12-02T10:00:00.000Z");
    expect(() => t.users.setPassword(999, "scrypt$x", { mustChange: false })).toThrow();
    expect(t.users.adminRoleId()).toBe(t.roleId("Administrador"));
  });
});
