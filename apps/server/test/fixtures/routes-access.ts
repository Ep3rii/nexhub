import type { CoreContext } from "../../src/core/modules/types.ts";
import type { AccessService } from "../../src/modules/service-contracts.ts";
import type { RouteFixtures } from "./routes.ts";

/**
 * Fixtures das rotas de `access` para a varredura de autorização (T073, T035, T114): cada rota é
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

/**
 * Perfil comum, sem permissões, para as contas criadas pelas fixtures. Não serve um perfil semeado
 * qualquer: o Editor tem concessões do site (002) e a delegação impede quem só gerencia usuários de
 * atribuí-lo ou de mexer em quem o tem.
 */
const PLAIN_ROLE_NAME = "Perfil comum da fixture";

function plainRoleId(ctx: CoreContext): number {
  const db = ctx.db.get();
  const row = db.prepare("SELECT id FROM access_roles WHERE name = ?").get(PLAIN_ROLE_NAME) as
    | { id: number }
    | undefined;
  if (row) return row.id;
  return Number(
    db
      .prepare("INSERT INTO access_roles (name, created_at, updated_at) VALUES (?, ?, ?)")
      .run(PLAIN_ROLE_NAME, now(ctx), now(ctx)).lastInsertRowid,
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

export const ACCESS_ROUTE_FIXTURES = {
  "GET /users": { expect: 200, query: { q: "a", status: "active" } },
  "GET /users/role-options": { expect: 200 },
  "POST /users": {
    expect: 201,
    body: (ctx: CoreContext) => ({
      username: "fixture.nova",
      displayName: "Conta nova",
      roleId: plainRoleId(ctx),
      password: "Fixture-Senha-Longa-2026",
    }),
    setup: (ctx) => {
      freeName(ctx, "access_users", "username", "fixture.nova");
      return undefined;
    },
  },
  "GET /users/:id": { expect: 200, setup: newUser },
  "PATCH /users/:id": { expect: 200, body: { displayName: "Nome editado", version: 1 }, setup: newUser },
  "DELETE /users/:id": { expect: 204, setup: newUser },
  "POST /users/:id/reset-password": { expect: 200, setup: newUser },

  "GET /roles": { expect: 200 },
  "POST /roles": {
    expect: 201,
    body: { name: "Perfil novo da fixture", description: "Criado pela varredura" },
    setup: (ctx) => {
      freeName(ctx, "access_roles", "name", "Perfil novo da fixture");
      return undefined;
    },
  },
  "GET /roles/:id": { expect: 200, setup: newRole },
  "PUT /roles/:id": {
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
  "DELETE /roles/:id": { expect: 204, setup: newRole },
  "GET /resources": { expect: 200 },

  "GET /areas": { expect: 200 },
  "POST /areas": {
    expect: 201,
    body: { name: "Área nova da fixture" },
    setup: (ctx) => {
      freeName(ctx, "access_areas", "name", "Área nova da fixture");
      return undefined;
    },
  },
  "PATCH /areas/:id": {
    expect: 200,
    body: { name: "Área renomeada da fixture", version: 1 },
    setup: (ctx) => {
      freeName(ctx, "access_areas", "name", "Área renomeada da fixture");
      return newArea(ctx);
    },
  },
  "DELETE /areas/:id": { expect: 204, setup: newArea },
} satisfies RouteFixtures;
