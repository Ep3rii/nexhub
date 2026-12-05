import { transaction } from "../../core/db/connection.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";

/**
 * Tentativas de login e bloqueio (T062, FR-013, data-model.md `auth_login_attempts`/`auth_lockouts`).
 *
 * - Chave `u:<usuário normalizado>` (painel) ou `s:<usuário normalizado>` (site, fase 002), que vale também para nomes inexistentes: o bloqueio não
 *   revela se a conta existe. Não há bloqueio por endereço de origem (decisão de 2026-12-04,
 *   FR-013): numa rede atrás de NAT, erros de pessoas diferentes bloqueariam o login de todos. O
 *   IP de cada tentativa continua na auditoria.
 * - Na falha que atinge `maxAttempts` dentro de `lockWindowMinutes`, grava `locked_until` fixo
 *   (`now + lockWindowMinutes`). Durante o bloqueio, a tentativa é recusada antes de qualquer
 *   hash e sem gravar nova tentativa: o bloqueio não se prolonga.
 * - Sucesso limpa as falhas da conta.
 */

type Ctx = Pick<CoreContext, "db" | "clock" | "service">;

function normalizeUsername(username: string): string {
  return username.normalize("NFKC").trim().toLowerCase();
}

export function userKey(username: string): string {
  return `u:${normalizeUsername(username)}`;
}

/**
 * Chave do login do site público (fase 002, research R15; data-model.md da 002): `s:<usuário>`,
 * separada da `u:`. Erros no site não bloqueiam o painel, e vice-versa.
 */
export function siteKey(username: string): string {
  return `s:${normalizeUsername(username)}`;
}

export interface LoginThrottle {
  /** Segundos restantes do bloqueio mais longo entre as chaves, ou `null` se livre. */
  lockedFor(keys: string[]): number | null;
  /** Registra falha em cada chave; bloqueia as que atingirem o limite. */
  recordFailure(keys: string[]): void;
  /** Registra o sucesso e apaga as falhas da conta. */
  recordSuccess(user: string): void;
}

export function createLoginThrottle(ctx: Ctx): LoginThrottle {
  const db = () => ctx.db.get();
  const params = () => ctx.service<SettingsService>("system").get("security.params").value;

  return {
    lockedFor(keys) {
      const now = ctx.clock().getTime();
      let longest = 0;
      const stmt = db().prepare("SELECT locked_until FROM auth_lockouts WHERE key = ?");
      for (const key of keys) {
        const row = stmt.get(key) as { locked_until: string } | undefined;
        if (!row) continue;
        const left = Date.parse(row.locked_until) - now;
        if (left > longest) longest = left;
      }
      return longest > 0 ? Math.ceil(longest / 1000) : null;
    },

    recordFailure(keys) {
      const { maxAttempts, lockWindowMinutes } = params();
      const now = ctx.clock();
      const at = now.toISOString();
      const since = new Date(now.getTime() - lockWindowMinutes * 60_000).toISOString();
      const until = new Date(now.getTime() + lockWindowMinutes * 60_000).toISOString();
      const c = db();
      const insert = c.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES (?, ?, 0)");
      const count = c.prepare(
        "SELECT count(*) AS n FROM auth_login_attempts WHERE key = ? AND success = 0 AND at > ?",
      );
      const lock = c.prepare(
        `INSERT INTO auth_lockouts (key, locked_until) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET locked_until = excluded.locked_until
         WHERE auth_lockouts.locked_until <= ?`,
      );
      transaction(c, () => {
        for (const key of keys) {
          insert.run(key, at);
          const { n } = count.get(key, since) as { n: number };
          // só grava o bloqueio quando não há outro vigente (nunca prolonga)
          if (n >= maxAttempts) lock.run(key, until, at);
        }
      });
    },

    recordSuccess(user) {
      const c = db();
      c.prepare("DELETE FROM auth_login_attempts WHERE key = ? AND success = 0").run(user);
      c.prepare("INSERT INTO auth_login_attempts (key, at, success) VALUES (?, ?, 1)").run(
        user,
        ctx.clock().toISOString(),
      );
    },
  };
}
