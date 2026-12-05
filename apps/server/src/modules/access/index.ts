import type { CoreContext, ServerModule } from "../../core/modules/types.ts";
import type { AccessService } from "../service-contracts.ts";
import { createAreasService } from "./areas.service.ts";
import { createAccessLookups } from "./lookups.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002-seed.ts";
import { createPermissionProvider, syncKnownResources } from "./providers.ts";
import { type AccessRepo, createRepo } from "./repo.ts";
import { createRolesService } from "./roles.service.ts";
import { accessRoutes } from "./routes.ts";
import { createUserAdmin } from "./users.admin.ts";
import { createUsersService, type UsersServiceOptions } from "./users.service.ts";

/**
 * Módulo `access`: usuários, perfis, áreas e permissões. Os três recursos ficam na matriz
 * (FR-024), sem `defaultGrants`: Editor e Autor começam com Nenhum. Rotas da US3 em `routes.ts`.
 * `opts.hash` só é usado nos testes.
 */
export function createAccessModule(opts: UsersServiceOptions = {}): ServerModule {
  const repos = new WeakMap<CoreContext, AccessRepo>();
  const repoFor = (ctx: CoreContext) => {
    let r = repos.get(ctx);
    if (!r) {
      r = createRepo(
        () => ctx.db.get(),
        (sql) => ctx.db.prepare(sql),
      );
      repos.set(ctx, r);
    }
    return r;
  };
  return {
    name: "access",
    migrations: [m001, m002],
    resources: [
      {
        id: "access.users",
        label: "Usuários",
        actions: ["view", "create", "edit", "delete"],
        ownable: false,
        areaScoped: false,
      },
      {
        id: "access.roles",
        label: "Perfis e permissões",
        actions: ["view", "create", "edit", "delete"],
        ownable: false,
        areaScoped: false,
      },
      {
        id: "access.areas",
        label: "Áreas",
        actions: ["view", "create", "edit", "delete"],
        ownable: false,
        areaScoped: false,
      },
    ],
    services: (ctx): AccessService => ({
      ...createUsersService(ctx, repoFor(ctx), opts),
      ...createAccessLookups(() => ctx.db.get()),
    }),
    providers: (ctx) => ({ permissionProvider: createPermissionProvider(repoFor(ctx)) }),
    onBoot: (ctx) => syncKnownResources(ctx, repoFor(ctx)),
    routes: (router, ctx) => {
      const repo = repoFor(ctx);
      accessRoutes(router, ctx, {
        users: createUserAdmin(ctx, repo, ctx.service<AccessService>("access")),
        roles: createRolesService(ctx, repo),
        areas: createAreasService(ctx, repo),
      });
    },
  };
}

export const accessModule: ServerModule = createAccessModule();
