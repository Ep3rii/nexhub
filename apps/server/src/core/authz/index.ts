import type { Action, Grant } from "@mi/shared";
import { AppError } from "../http/errors.ts";
import type { AuthUser, Authz, CoreContext, SessionInfo } from "../modules/types.ts";

type FilterResult = Awaited<ReturnType<Authz["filter"]>>;

/**
 * Motor de autorização (FR-023/023a/024/025/028). Os dados vêm de
 * `ctx.providers.permissionProvider`; o registro de recursos é o do registry (T019).
 */
export function createAuthz(ctx: CoreContext): Authz {
  async function load(user: AuthUser): Promise<{ isAdmin: boolean; grants: Grant[] }> {
    if (user.role.isSystem) return { isAdmin: true, grants: [] };
    return ctx.providers.permissionProvider.grantsFor(user.id);
  }

  async function filter(user: AuthUser, resource: string, action: Action): Promise<FilterResult> {
    const def = ctx.resources.get(resource);
    if (!def) throw new Error(`Recurso desconhecido: ${resource}`);
    const { isAdmin, grants } = await load(user);
    if (isAdmin) return { all: true };
    if (def.adminOnly) return { all: false, none: true };
    const g = grants.find((x) => x.resource === resource && x.action === action);
    if (!g || g.scope === "none") return { all: false, none: true };
    // `own` só vale em recurso com dono; tratado como nenhum se o dado vier inconsistente
    if (g.scope === "own" && !def.ownable) return { all: false, none: true };
    const restrictAreas = def.areaScoped && !g.allAreas;
    if (restrictAreas && g.areaIds.length === 0) return { all: false, none: true };
    if (g.scope === "all" && !restrictAreas) return { all: true };
    return {
      all: false,
      ...(g.scope === "own" ? { ownerId: user.id } : {}),
      ...(restrictAreas ? { areaIds: [...g.areaIds] } : {}),
    };
  }

  async function check(session: SessionInfo, resource: string, action: Action, ip?: string): Promise<void> {
    const f = await filter(session.user, resource, action);
    if ("none" in f && f.none) {
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: `${resource}.${action}`,
        resource,
        outcome: "denied",
        ...(ip ? { ip } : {}),
      });
      throw new AppError("forbidden");
    }
  }

  return { check, filter };
}
