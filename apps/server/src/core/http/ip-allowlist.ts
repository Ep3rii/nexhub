import type { MiddlewareHandler } from "hono";
import type { AppEnv, CoreContext } from "../modules/types.ts";
import { AppError } from "./errors.ts";

/**
 * Faixas de IP sobre `/api/v1/*` (T064, FR-010a): fora delas, recusa genérica `403` auditada.
 * Rotas declaradas com `ipRestricted: false` (site público, health) não são afetadas.
 */
export function ipAllowlistMiddleware(
  ctx: CoreContext,
  apiPrefix: string,
  exempt: (method: string, path: string) => boolean,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const path = c.req.path;
    if (exempt(c.req.method, path)) return next();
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
      throw new AppError("forbidden", { audited: true });
    }
    await next();
  };
}
