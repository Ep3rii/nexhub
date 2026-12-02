import {
  areaCreateSchema,
  areaPatchSchema,
  roleCreateSchema,
  rolePutSchema,
  userCreateSchema,
  userListQuerySchema,
  userPatchSchema,
} from "@mi/shared";
import type { Context } from "hono";
import { readJson } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AppEnv, CoreContext, Router, SessionInfo } from "../../core/modules/types.ts";
import type { AreasService } from "./areas.service.ts";
import type { RolesService } from "./roles.service.ts";
import { FIXTURES } from "./routes.fixtures.ts";
import type { Actor, UserAdmin } from "./users.admin.ts";

/**
 * Rotas de usuários, perfis, recursos e áreas (T078, contracts/api.md). A permissão de cada rota
 * é conferida pelo núcleo antes do handler (FR-025); toda alteração vai para a auditoria com o
 * resumo do que mudou, sem senhas.
 */

export interface AccessRouteServices {
  users: UserAdmin;
  roles: RolesService;
  areas: AreasService;
}

type C = Context<AppEnv>;

function idParam(c: C): number {
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new AppError("not_found");
  return id;
}

/** Campos que mudaram, no formato `{ campo: { de, para } }` da auditoria. */
function diff(before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]) {
  const out: Record<string, { de: unknown; para: unknown }> = {};
  for (const k of keys) {
    const de = before[k] ?? null;
    const para = after[k] ?? null;
    if (JSON.stringify(de) !== JSON.stringify(para)) out[k] = { de, para };
  }
  return out;
}

export function accessRoutes(r: Router, ctx: CoreContext, s: AccessRouteServices): void {
  const session = (c: C) => c.get("session") as SessionInfo;

  async function actor(c: C): Promise<Actor> {
    const { user, sessionId } = session(c);
    const { isAdmin, grants } = await ctx.providers.permissionProvider.grantsFor(user.id);
    return { id: user.id, isAdmin, sessionId, roleId: user.role.id, grants };
  }

  function audit(c: C, action: string, resource: string, itemId: number, summary: Record<string, unknown>) {
    const { user } = session(c);
    ctx.audit.record({
      userId: user.id,
      username: user.username,
      action,
      resource,
      itemId: String(itemId),
      outcome: "success",
      ip: c.get("ip"),
      summary,
    });
  }

  // ------------------------------------------------------------------ usuários

  r.get(
    "/users",
    { access: { resource: "access.users", action: "view" }, fixture: FIXTURES.listUsers },
    (c) => c.json(s.users.list(userListQuerySchema.parse(c.req.query()))),
  );

  // perfis para o formulário de usuário, sem exigir "ver perfis" (só nome e se é administrador)
  r.get(
    "/users/role-options",
    { access: { resource: "access.users", action: "view" }, fixture: FIXTURES.roleOptions },
    (c) => c.json({ items: s.users.roleOptions() }),
  );

  r.post(
    "/users",
    { access: { resource: "access.users", action: "create" }, fixture: FIXTURES.createUser },
    async (c) => {
      const body = await readJson(c, userCreateSchema);
      const user = await s.users.create(body, await actor(c));
      audit(c, "access.user.create", "access.users", user.id, {
        usuario: user.username,
        nome: user.displayName,
        perfil: user.role.name,
      });
      return c.json(user, 201);
    },
  );

  r.get(
    "/users/:id",
    { access: { resource: "access.users", action: "view" }, fixture: FIXTURES.getUser },
    (c) => c.json(s.users.get(idParam(c))),
  );

  r.patch(
    "/users/:id",
    { access: { resource: "access.users", action: "edit" }, fixture: FIXTURES.patchUser },
    async (c) => {
      const id = idParam(c);
      const body = await readJson(c, userPatchSchema);
      const { before, after } = s.users.update(id, body, await actor(c));
      const flat = (u: typeof before) => ({
        nome: u.displayName,
        email: u.email,
        perfil: u.role.name,
        situacao: u.status,
      });
      audit(c, "access.user.update", "access.users", id, {
        usuario: after.username,
        ...diff(flat(before), flat(after), ["nome", "email", "perfil", "situacao"]),
      });
      return c.json(after);
    },
  );

  r.delete(
    "/users/:id",
    { access: { resource: "access.users", action: "delete" }, fixture: FIXTURES.deleteUser },
    async (c) => {
      const id = idParam(c);
      const removed = s.users.delete(id, await actor(c));
      audit(c, "access.user.delete", "access.users", id, {
        usuario: removed.username,
        perfil: removed.role.name,
      });
      return c.body(null, 204);
    },
  );

  r.post(
    "/users/:id/reset-password",
    { access: { resource: "access.users", action: "edit" }, fixture: FIXTURES.resetPassword },
    async (c) => {
      const id = idParam(c);
      const { user, temporaryPassword } = await s.users.resetPassword(id, await actor(c));
      audit(c, "access.user.reset_password", "access.users", id, { usuario: user.username });
      return c.json({ temporaryPassword });
    },
  );

  // ------------------------------------------------------------------ perfis

  r.get(
    "/roles",
    { access: { resource: "access.roles", action: "view" }, fixture: FIXTURES.listRoles },
    (c) => c.json({ items: s.roles.list() }),
  );

  r.post(
    "/roles",
    { access: { resource: "access.roles", action: "create" }, fixture: FIXTURES.createRole },
    async (c) => {
      const role = s.roles.create(await readJson(c, roleCreateSchema));
      audit(c, "access.role.create", "access.roles", role.id, { perfil: role.name });
      return c.json(role, 201);
    },
  );

  r.get(
    "/roles/:id",
    { access: { resource: "access.roles", action: "view" }, fixture: FIXTURES.getRole },
    (c) => c.json(s.roles.get(idParam(c))),
  );

  r.put(
    "/roles/:id",
    { access: { resource: "access.roles", action: "edit" }, fixture: FIXTURES.putRole },
    async (c) => {
      const id = idParam(c);
      const { before, after } = s.roles.replace(id, await readJson(c, rolePutSchema), await actor(c));
      const cells = (d: typeof before) =>
        Object.fromEntries(
          d.permissions.map((p) => [
            `${p.resource}:${p.action}`,
            p.allAreas ? p.scope : `${p.scope} (áreas ${p.areaIds.join(",") || "nenhuma"})`,
          ]),
        );
      const b = cells(before);
      const a = cells(after);
      const matrix = diff(b, a, [...new Set([...Object.keys(b), ...Object.keys(a)])]);
      audit(c, "access.role.update", "access.roles", id, {
        perfil: after.name,
        ...diff(
          { nome: before.name, descricao: before.description },
          { nome: after.name, descricao: after.description },
          ["nome", "descricao"],
        ),
        ...(Object.keys(matrix).length > 0 ? { matriz: matrix } : {}),
      });
      return c.json(after);
    },
  );

  r.delete(
    "/roles/:id",
    { access: { resource: "access.roles", action: "delete" }, fixture: FIXTURES.deleteRole },
    (c) => {
      const id = idParam(c);
      const removed = s.roles.delete(id);
      audit(c, "access.role.delete", "access.roles", id, { perfil: removed.name });
      return c.body(null, 204);
    },
  );

  r.get(
    "/resources",
    { access: { resource: "access.roles", action: "view" }, fixture: FIXTURES.listResources },
    (c) => c.json({ items: s.roles.resources(), areas: s.areas.list() }),
  );

  // ------------------------------------------------------------------ áreas

  r.get(
    "/areas",
    { access: { resource: "access.areas", action: "view" }, fixture: FIXTURES.listAreas },
    (c) => c.json({ items: s.areas.list() }),
  );

  r.post(
    "/areas",
    { access: { resource: "access.areas", action: "create" }, fixture: FIXTURES.createArea },
    async (c) => {
      const area = s.areas.create((await readJson(c, areaCreateSchema)).name);
      audit(c, "access.area.create", "access.areas", area.id, { area: area.name });
      return c.json(area, 201);
    },
  );

  r.patch(
    "/areas/:id",
    { access: { resource: "access.areas", action: "edit" }, fixture: FIXTURES.patchArea },
    async (c) => {
      const id = idParam(c);
      const { before, after } = s.areas.update(id, await readJson(c, areaPatchSchema));
      audit(c, "access.area.update", "access.areas", id, {
        area: after.name,
        ...diff({ nome: before.name, ativa: before.active }, { nome: after.name, ativa: after.active }, [
          "nome",
          "ativa",
        ]),
      });
      return c.json(after);
    },
  );

  r.delete(
    "/areas/:id",
    { access: { resource: "access.areas", action: "delete" }, fixture: FIXTURES.deleteArea },
    async (c) => {
      const id = idParam(c);
      const removed = await s.areas.delete(id);
      audit(c, "access.area.delete", "access.areas", id, { area: removed.name });
      return c.body(null, 204);
    },
  );
}
