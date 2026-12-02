import type { CoreContext, RouteFixture } from "../../core/modules/types.ts";
import type { AccessService } from "../service-contracts.ts";

/**
 * Fixtures das rotas de `access` para a varredura de autorização (T073, T035): cada rota é
 * chamada como anônimo, sem permissão, com permissão, como administrador e com troca de senha
 * obrigatória. O `setup` roda antes de cada chamada e cria (ou libera) o que a rota precisa, para
 * que chamadas repetidas no mesmo app não esbarrem em nomes únicos nem em itens já excluídos.
 */

let seq = 0;
const next = () => {
  seq += 1;
  return seq;
};

const now = (ctx: CoreContext) => ctx.clock().toISOString();

/** Perfil comum (não Administrador) para as contas criadas pelas fixtures. */
function plainRoleId(ctx: CoreContext): number {
  const row = ctx.db
    .get()
    .prepare("SELECT id FROM access_roles WHERE is_system = 0 ORDER BY id LIMIT 1")
    .get() as { id: number } | undefined;
  if (row) return row.id;
  return Number(
    ctx.db
      .get()
      .prepare("INSERT INTO access_roles (name, created_at, updated_at) VALUES (?, ?, ?)")
      .run(`Perfil fixture ${next()}`, now(ctx), now(ctx)).lastInsertRowid,
  );
}

async function newUser(ctx: CoreContext): Promise<Record<string, string>> {
  const { id } = await ctx.service<AccessService>("access").createUser({
    username: `fixture.${next()}`,
    displayName: "Conta da fixture",
    roleId: plainRoleId(ctx),
    password: "Fixture-Senha-Longa-2026",
  });
  return { id: String(id) };
}

function newRole(ctx: CoreContext): Record<string, string> {
  const id = ctx.db
    .get()
    .prepare("INSERT INTO access_roles (name, created_at, updated_at) VALUES (?, ?, ?)")
    .run(`Perfil fixture ${next()}`, now(ctx), now(ctx)).lastInsertRowid;
  return { id: String(id) };
}

function newArea(ctx: CoreContext): Record<string, string> {
  const id = ctx.db
    .get()
    .prepare("INSERT INTO access_areas (name, created_at, updated_at) VALUES (?, ?, ?)")
    .run(`Área fixture ${next()}`, now(ctx), now(ctx)).lastInsertRowid;
  return { id: String(id) };
}

/** Libera um nome único usado no corpo fixo da fixture. */
function freeName(
  ctx: CoreContext,
  table: "access_users" | "access_roles" | "access_areas",
  column: string,
  value: string,
) {
  ctx.db.get().prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(value);
}

export const FIXTURES = {
  listUsers: { expect: 200, query: { q: "a", status: "active" } },
  roleOptions: { expect: 200 },
  createUser: {
    expect: 201,
    body: {
      username: "fixture.nova",
      displayName: "Conta nova",
      roleId: 2,
      password: "Fixture-Senha-Longa-2026",
    },
    setup: (ctx) => {
      freeName(ctx, "access_users", "username", "fixture.nova");
      return undefined;
    },
  },
  getUser: { expect: 200, setup: newUser },
  patchUser: { expect: 200, body: { displayName: "Nome editado", version: 1 }, setup: newUser },
  deleteUser: { expect: 204, setup: newUser },
  resetPassword: { expect: 200, setup: newUser },

  listRoles: { expect: 200 },
  createRole: {
    expect: 201,
    body: { name: "Perfil novo da fixture", description: "Criado pela varredura" },
    setup: (ctx) => {
      freeName(ctx, "access_roles", "name", "Perfil novo da fixture");
      return undefined;
    },
  },
  getRole: { expect: 200, setup: newRole },
  putRole: {
    expect: 200,
    body: {
      name: "Perfil editado da fixture",
      description: "",
      // quem só tem "editar perfis" concede apenas o que tem (delegação)
      permissions: [{ resource: "access.roles", action: "edit", scope: "all" }],
      version: 1,
    },
    setup: (ctx) => {
      freeName(ctx, "access_roles", "name", "Perfil editado da fixture");
      return newRole(ctx);
    },
  },
  deleteRole: { expect: 204, setup: newRole },
  listResources: { expect: 200 },

  listAreas: { expect: 200 },
  createArea: {
    expect: 201,
    body: { name: "Área nova da fixture" },
    setup: (ctx) => {
      freeName(ctx, "access_areas", "name", "Área nova da fixture");
      return undefined;
    },
  },
  patchArea: {
    expect: 200,
    body: { name: "Área renomeada da fixture", version: 1 },
    setup: (ctx) => {
      freeName(ctx, "access_areas", "name", "Área renomeada da fixture");
      return newArea(ctx);
    },
  },
  deleteArea: { expect: 204, setup: newArea },
} satisfies Record<string, RouteFixture>;
