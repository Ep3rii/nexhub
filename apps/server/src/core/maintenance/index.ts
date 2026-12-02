import type { MiddlewareHandler } from "hono";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../log/index.ts";
import type { AppEnv, MaintenanceState } from "../modules/types.ts";

/** Flag de manutenção em memória (restauração de backup). */
export function createMaintenance(logger: Logger): MaintenanceState {
  let active = false;
  return {
    get active() {
      return active;
    },
    enter(reason: string) {
      active = true;
      logger.warn("modo manutenção ativado", { reason });
    },
    leave() {
      active = false;
      logger.info("modo manutenção encerrado");
    },
  };
}

export const HEALTH_PATH = "/api/v1/health";

/**
 * Primeiro middleware da cadeia (antes de IP, sessão e auditoria): durante a manutenção toda
 * rota responde 503, exceto o health, que decide sozinho sem tocar no banco fechado.
 */
export function maintenanceMiddleware(state: MaintenanceState): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (state.active && c.req.path !== HEALTH_PATH) {
      throw new AppError("maintenance");
    }
    await next();
  };
}
