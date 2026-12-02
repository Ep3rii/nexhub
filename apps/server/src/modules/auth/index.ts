import type { ServerModule } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { cleanupAuth, createSessionResolver, createSessionService } from "./sessions.ts";

/**
 * Módulo `auth`: sessões e provider `sessionResolver`. A US2 acrescenta login, logout,
 * troca de senha e bloqueio (T062, T064–T066).
 */
export const authModule: ServerModule = {
  name: "auth",
  migrations: [m001],
  services: (ctx) => createSessionService(ctx),
  providers: (ctx) => ({ sessionResolver: createSessionResolver(ctx) }),
  jobs: (ctx) => [
    {
      id: "auth.cleanup",
      dailyAt: "03:15",
      run: () => {
        const removed = cleanupAuth(ctx);
        ctx.logger.info("Limpeza de sessões e tentativas de login", removed);
      },
    },
  ],
  backup: {
    // T091 completa: nenhuma sessão sobrevive a uma restauração (FR-014). Antecipado aqui
    // por segurança: as sessões e os bloqueios vindos do backup são descartados.
    onRestore(staged) {
      staged.exec("DELETE FROM auth_sessions; DELETE FROM auth_lockouts; DELETE FROM auth_login_attempts;");
    },
  },
};
