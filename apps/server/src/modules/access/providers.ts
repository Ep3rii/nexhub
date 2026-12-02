import type { CoreContext, PermissionProvider } from "../../core/modules/types.ts";
import type { AccessRepo } from "./repo.ts";

/** `PermissionProvider` do `CoreProviders` (T032a): o núcleo nunca importa `access`. */
export function createPermissionProvider(repo: AccessRepo): PermissionProvider {
  return {
    async grantsFor(userId) {
      const user = repo.userById(userId);
      if (user?.status !== "active") return { isAdmin: false, grants: [] };
      const role = repo.roleById(user.role_id);
      if (!role) return { isAdmin: false, grants: [] };
      if (role.is_system === 1) return { isAdmin: true, grants: [] };
      return { isAdmin: false, grants: repo.grantsForRole(role.id) };
    },
  };
}

/** Sincronização de recursos no boot (data-model.md `access_known_resources`). */
export function syncKnownResources(
  ctx: Pick<CoreContext, "resources" | "clock" | "logger">,
  repo: AccessRepo,
): void {
  const added = repo.syncResources(ctx.resources.all(), ctx.clock().toISOString());
  if (added.length > 0) ctx.logger.info("Recursos registrados pela primeira vez", { resources: added });
}
