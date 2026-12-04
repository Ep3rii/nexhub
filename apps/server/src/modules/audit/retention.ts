import { AUDIT_RETENTION_DAYS } from "@nexhub/shared";
import type { CoreContext, JobDefinition } from "../../core/modules/types.ts";
import { withRetentionDelete } from "./service.ts";

/** Retenção de 365 dias (T101, FR-031): única rotina que apaga eventos, com o gatilho liberado só nela. */
export function purgeOldEvents(ctx: Pick<CoreContext, "db" | "clock">, days = AUDIT_RETENTION_DAYS): number {
  const cutoff = new Date(ctx.clock().getTime() - days * 86_400_000).toISOString();
  const conn = ctx.db.get();
  return withRetentionDelete(conn, () =>
    Number(conn.prepare("DELETE FROM audit_events WHERE at < ?").run(cutoff).changes),
  );
}

export function auditJobs(ctx: CoreContext): JobDefinition[] {
  return [
    {
      id: "audit.retention",
      dailyAt: "03:30",
      run() {
        const removed = purgeOldEvents(ctx);
        // registrado sempre, também com 0 removidos: mostra que a rotina rodou (contracts/api.md)
        ctx.logger.info("retenção da auditoria aplicada", { removidos: removed });
        ctx.audit.record({
          userId: null,
          username: "sistema",
          action: "audit.retention",
          resource: "audit.events",
          outcome: "success",
          summary: { removidos: removed, dias: AUDIT_RETENTION_DAYS },
        });
      },
    },
  ];
}
