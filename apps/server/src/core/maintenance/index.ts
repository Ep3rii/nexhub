import type { MiddlewareHandler } from "hono";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../log/index.ts";
import type { AppEnv, MaintenanceState } from "../modules/types.ts";

/** Flag de manutenção em memória (restauração de backup). */
export function createMaintenance(logger: Logger): MaintenanceState {
  let active = false;
  let inflight = 0;
  let waiters: Array<() => void> = [];
  return {
    get active() {
      return active;
    },
    get inflight() {
      return inflight;
    },
    track(delta) {
      inflight = Math.max(0, inflight + delta);
      if (inflight === 0) {
        const w = waiters;
        waiters = [];
        for (const fn of w) fn();
      }
    },
    waitIdle(timeoutMs) {
      if (inflight === 0) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((w) => w !== done);
          resolve(false);
        }, timeoutMs);
        const done = () => {
          clearTimeout(timer);
          resolve(true);
        };
        waiters.push(done);
      });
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
    if (c.req.path === HEALTH_PATH) return next();
    if (state.active) throw new AppError("maintenance");
    state.track(1);
    try {
      await next();
    } finally {
      state.track(-1);
    }
  };
}
