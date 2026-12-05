import type { ServerModule } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002.ts";
import { type AuthPasswords, scryptPasswords } from "./passwords.ts";
import { authRoutes } from "./routes.ts";
import { cleanupAuth, createSessionResolver, createSessionService } from "./sessions.ts";

export interface AuthModuleOptions {
  /** Só nos testes: hash rápido compatível com o do módulo `access`. */
  passwords?: AuthPasswords;
}

/**
 * Módulo `auth`: sessões (provider `sessionResolver`), login, logout, troca de senha e
 * bloqueio por tentativas (T062, T065, T066).
 */
export function createAuthModule(opts: AuthModuleOptions = {}): ServerModule {
  const passwords = opts.passwords ?? scryptPasswords;
  return {
    name: "auth",
    migrations: [m001, m002],
    services: (ctx) => createSessionService(ctx),
    providers: (ctx) => ({ sessionResolver: createSessionResolver(ctx) }),
    routes: (router, ctx) => authRoutes(router, ctx, passwords),
    jobs: (ctx) => [
      {
        // sessões vencidas, tentativas com mais de 24 h e bloqueios vencidos (data-model.md)
        id: "auth.cleanup",
        dailyAt: "03:15",
        run: () => {
          const removed = cleanupAuth(ctx);
          ctx.logger.info("Limpeza de sessões e tentativas de login", removed);
        },
      },
    ],
    backup: {
      // nenhuma sessão nem bloqueio sobrevive a uma restauração (FR-014)
      onRestore(staged) {
        staged.exec("DELETE FROM auth_sessions; DELETE FROM auth_lockouts; DELETE FROM auth_login_attempts;");
      },
    },
  };
}

export const authModule: ServerModule = createAuthModule();
