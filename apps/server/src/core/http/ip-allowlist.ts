import type { MiddlewareHandler } from "hono";
import type { AppEnv, CoreContext } from "../modules/types.ts";
import { AppError } from "./errors.ts";

/**
 * Faixas de IP sobre `/api/v1/*` (T064, FR-010a): fora delas, recusa genérica `403` auditada.
 * O site público (`/api/v1/public/*`) e o health não são afetados.
 */
export function ipAllowlistMiddleware(ctx: CoreContext, apiPrefix: string): MiddlewareHandler<AppEnv> {
  const publicPrefix = `${apiPrefix}/public/`;
  const health = `${apiPrefix}/health`;
  return async (c, next) => {
    const path = c.req.path;
    if (path === health || path.startsWith(publicPrefix)) return next();
    const ip = c.get("ip");
    if (!ctx.providers.ipAllowlist.allows(ip)) {
      ctx.audit.record({
        userId: null,
        username: "anônimo",
        action: "access.ip_denied",
        resource: path.slice(apiPrefix.length),
        outcome: "denied",
        ip,
      });
      throw new AppError("forbidden");
    }
    await next();
  };
}
