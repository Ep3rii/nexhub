import type { ServerModule } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { auditOnRestore } from "./restore-hook.ts";
import { createAuditSink } from "./service.ts";

/** Módulo `audit`: trilha somente inserção. A US5 acrescenta rotas, recurso e retenção (T101). */
export const auditModule: ServerModule = {
  name: "audit",
  migrations: [m001],
  providers: (ctx) => ({ auditSink: createAuditSink(ctx) }),
  backup: { onRestore: auditOnRestore },
};
