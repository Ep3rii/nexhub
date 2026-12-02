import type { DatabaseSync } from "node:sqlite";
import type { AuditEvent, AuditSink, CoreContext } from "../../core/modules/types.ts";

export const ANONYMOUS = "anônimo";

/** Chaves cujo valor nunca entra no `summary` (FR-030); comparação por substring, sem caixa. */
const SENSITIVE = [
  "password",
  "senha",
  "hash",
  "token",
  "cookie",
  "secret",
  "authorization",
  "passphrase",
  "seed",
  "privatekey",
  "vault",
  "wrap",
];
const MAX_DEPTH = 4;
const MAX_STRING = 500;

/** Remove chaves sensíveis (a chave fica, o valor vira `[redigido]`) e limita tamanho. */
export function sanitizeSummary(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[...]";
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => sanitizeSummary(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const lower = k.toLowerCase().replace(/[_-]/g, "");
    out[k] = SENSITIVE.some((s) => lower.includes(s)) ? "[redigido]" : sanitizeSummary(v, depth + 1);
  }
  return out;
}

export function createAuditSink(ctx: Pick<CoreContext, "db" | "clock">): AuditSink {
  return {
    record(event: AuditEvent) {
      const summary = JSON.stringify(sanitizeSummary(event.summary ?? {}));
      ctx.db
        .get()
        .prepare(
          `INSERT INTO audit_events (at, user_id, username, ip, action, resource, item_id, outcome, summary)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ctx.clock().toISOString(),
          event.userId,
          event.userId === null && !event.username ? ANONYMOUS : event.username || ANONYMOUS,
          event.ip ?? "",
          event.action,
          event.resource ?? "",
          event.itemId ?? null,
          event.outcome,
          summary,
        );
    },
  };
}

/**
 * Executa `fn` com o DELETE de `audit_events` liberado nesta conexão (rotina de retenção, T101).
 * A função SQL volta a devolver 0 ao terminar, mesmo com erro.
 */
export function withRetentionDelete<T>(db: DatabaseSync, fn: () => T): T {
  let allowed = 0;
  db.function("mi_audit_delete_allowed", { deterministic: false }, () => allowed);
  allowed = 1;
  try {
    return fn();
  } finally {
    allowed = 0;
  }
}
