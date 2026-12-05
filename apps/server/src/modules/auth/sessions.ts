import { randomToken, sha256Hex } from "../../core/crypto/tokens.ts";
import type { CoreContext, SessionChannel, SessionInfo, SessionResolver } from "../../core/modules/types.ts";
import type { AccessService, SessionService, SettingsService } from "../service-contracts.ts";
import { siteKey, userKey } from "./attempts.ts";
import { createLoginDemand } from "./login-demand.ts";

const USER_AGENT_MAX = 300;
/** `last_seen_at` é regravado no máximo uma vez por minuto (data-model.md). */
const TOUCH_INTERVAL_MS = 60_000;

interface SessionRow {
  id_hash: string;
  user_id: number;
  csrf_token: string;
  channel: SessionChannel;
  last_seen_at: string;
  expires_at: string;
}

type Ctx = Pick<CoreContext, "db" | "clock" | "service">;

function params(ctx: Ctx) {
  return ctx.service<SettingsService>("system").get("security.params").value;
}

export function createSessionService(ctx: Ctx): SessionService {
  const db = () => ctx.db.get();
  const loginDemand = createLoginDemand();
  return {
    registerPublicLoginDemand: loginDemand.register,
    publicLoginAvailable: loginDemand.available,
    create(userId, meta) {
      const { maxSessionHours } = params(ctx);
      const now = ctx.clock();
      const token = randomToken(32);
      const sessionId = sha256Hex(token);
      const csrfToken = randomToken(32);
      const maxAgeSeconds = maxSessionHours * 3600;
      const channel: SessionChannel = meta.channel ?? "panel";
      db()
        .prepare(
          `INSERT INTO auth_sessions (id_hash, user_id, csrf_token, channel, created_at, last_seen_at, expires_at, ip, user_agent)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          sessionId,
          userId,
          csrfToken,
          channel,
          now.toISOString(),
          now.toISOString(),
          new Date(now.getTime() + maxAgeSeconds * 1000).toISOString(),
          meta.ip,
          meta.userAgent.slice(0, USER_AGENT_MAX),
        );
      return { token, sessionId, csrfToken, maxAgeSeconds };
    },
    destroy(sessionId) {
      db().prepare("DELETE FROM auth_sessions WHERE id_hash = ?").run(sessionId);
    },
    invalidateUser(userId, exceptSessionId, channel) {
      const res =
        channel === undefined
          ? db()
              .prepare("DELETE FROM auth_sessions WHERE user_id = ? AND id_hash IS NOT ?")
              .run(userId, exceptSessionId ?? null)
          : db()
              .prepare("DELETE FROM auth_sessions WHERE user_id = ? AND id_hash IS NOT ? AND channel = ?")
              .run(userId, exceptSessionId ?? null, channel);
      return Number(res.changes);
    },
    invalidateAll() {
      return Number(db().prepare("DELETE FROM auth_sessions").run().changes);
    },
    unlockUser(username) {
      // painel e site (fase 002): a recuperação local libera a conta nos dois logins
      for (const key of [userKey(username), siteKey(username)]) {
        db().prepare("DELETE FROM auth_lockouts WHERE key = ?").run(key);
        db().prepare("DELETE FROM auth_login_attempts WHERE key = ? AND success = 0").run(key);
      }
    },
  };
}

/** `SessionResolver` do `CoreProviders` (T061). */
export function createSessionResolver(ctx: Ctx): SessionResolver {
  return {
    async resolve(token, now): Promise<SessionInfo | null> {
      if (!token || token.length > 200) return null;
      const id = sha256Hex(token);
      const row = ctx.db
        .prepare(
          "SELECT id_hash, user_id, csrf_token, channel, last_seen_at, expires_at FROM auth_sessions WHERE id_hash = ?",
        )
        .get(id) as SessionRow | undefined;
      if (!row) return null;
      const drop = () => {
        ctx.db.prepare("DELETE FROM auth_sessions WHERE id_hash = ?").run(id);
        return null;
      };
      const { idleMinutes } = params(ctx);
      const nowMs = now.getTime();
      const lastSeen = Date.parse(row.last_seen_at);
      if (nowMs >= Date.parse(row.expires_at) || nowMs - lastSeen >= idleMinutes * 60_000) return drop();
      const user = ctx.service<AccessService>("access").getAuthUser(row.user_id);
      if (!user) return drop();
      if (nowMs - lastSeen >= TOUCH_INTERVAL_MS) {
        ctx.db
          .prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE id_hash = ?")
          .run(now.toISOString(), id);
      }
      return { sessionId: id, user, csrfToken: row.csrf_token, channel: row.channel };
    },
  };
}

/**
 * Limpeza periódica: sessões vencidas ou de usuários removidos/desativados, tentativas com
 * mais de 24 h e bloqueios vencidos (data-model.md).
 */
export function cleanupAuth(ctx: Ctx): { sessions: number; attempts: number; lockouts: number } {
  const db = ctx.db.get();
  const now = ctx.clock();
  const { idleMinutes } = params(ctx);
  const idleCut = new Date(now.getTime() - idleMinutes * 60_000).toISOString();
  let sessions = Number(
    db
      .prepare("DELETE FROM auth_sessions WHERE expires_at <= ? OR last_seen_at <= ?")
      .run(now.toISOString(), idleCut).changes,
  );
  const access = ctx.service<AccessService>("access");
  const users = db.prepare("SELECT DISTINCT user_id AS id FROM auth_sessions").all() as { id: number }[];
  const del = db.prepare("DELETE FROM auth_sessions WHERE user_id = ?");
  for (const { id } of users) {
    if (!access.getAuthUser(id)) sessions += Number(del.run(id).changes);
  }
  const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const attempts = Number(db.prepare("DELETE FROM auth_login_attempts WHERE at < ?").run(dayAgo).changes);
  const lockouts = Number(
    db.prepare("DELETE FROM auth_lockouts WHERE locked_until <= ?").run(now.toISOString()).changes,
  );
  return { sessions, attempts, lockouts };
}
