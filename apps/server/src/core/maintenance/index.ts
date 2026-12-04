import type { MiddlewareHandler } from "hono";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../log/index.ts";
import type { AppEnv, MaintenanceState } from "../modules/types.ts";

/**
 * Modo manutenção (restauração de backup) e contagem do que está em andamento.
 *
 * Uma requisição só termina quando o **corpo** da resposta termina: downloads e exportações em
 * stream continuam contando depois de o handler devolver a `Response`. Ao entrar em manutenção,
 * os streams abertos são cancelados (o navegador vê o download como falho), então nenhum módulo
 * precisa controlar os próprios downloads.
 */
export function createMaintenance(logger: Logger): MaintenanceState {
  let active = false;
  let inflight = 0;
  let waiters: Array<() => void> = [];
  const aborters = new Set<() => void>();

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
    onEnter(abort) {
      aborters.add(abort);
      return () => aborters.delete(abort);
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
      for (const abort of [...aborters]) abort();
    },
    leave() {
      active = false;
      logger.info("modo manutenção encerrado");
    },
  };
}

/**
 * Envolve o corpo da resposta: a requisição deixa de contar quando o corpo termina (ou é
 * cancelado), e a manutenção pode cancelá-lo.
 */
function trackBody(body: ReadableStream<Uint8Array>, state: MaintenanceState): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let finished = false;
  let unregister = () => {};
  const finish = () => {
    if (finished) return;
    finished = true;
    unregister();
    state.track(-1);
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      unregister = state.onEnter(() => {
        controller.error(new Error("interrompido pela manutenção"));
        reader.cancel().catch(() => {});
        finish();
      }) as () => void;
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          finish();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
        finish();
      }
    },
    cancel(reason) {
      finish();
      return reader.cancel(reason);
    },
  });
}

/**
 * Primeiro middleware da cadeia (antes de IP, sessão e auditoria): durante a manutenção toda
 * rota responde 503, exceto as declaradas com `duringMaintenance` (o health, que decide sozinho
 * sem tocar no banco fechado). Essas também não entram na contagem.
 */
export function maintenanceMiddleware(
  state: MaintenanceState,
  allowed: (method: string, path: string) => boolean,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (allowed(c.req.method, c.req.path)) return next();
    if (state.active) throw new AppError("maintenance");
    state.track(1);
    let handedOff = false;
    try {
      await next();
      const res = c.res;
      if (res.body) {
        // a contagem passa para o corpo: só termina quando ele for todo enviado
        c.res = new Response(trackBody(res.body, state), res);
        handedOff = true;
      }
    } finally {
      if (!handedOff) state.track(-1);
    }
  };
}
