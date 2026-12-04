import type { ServerModule } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002.ts";
import { createAuditRepo } from "./repo.ts";
import { auditOnRestore } from "./restore-hook.ts";
import { auditJobs } from "./retention.ts";
import { auditRoutes } from "./routes.ts";
import { createAuditSink } from "./service.ts";

/**
 * Módulo `audit`: trilha somente inserção (FR-030), consulta e exportação (US5, FR-032) e
 * retenção de 365 dias (FR-031). Ver a auditoria é delegável pela matriz (`audit.events: view`).
 */
export const auditModule: ServerModule = {
  name: "audit",
  migrations: [m001, m002],
  resources: [
    {
      id: "audit.events",
      label: "Auditoria",
      actions: ["view"],
      ownable: false,
      areaScoped: false,
      adminOnly: false,
    },
  ],
  providers: (ctx) => ({ auditSink: createAuditSink(ctx) }),
  routes: (r, ctx) => auditRoutes(r, ctx, createAuditRepo(ctx.db)),
  jobs: (ctx) => auditJobs(ctx),
  backup: { onRestore: auditOnRestore },
};
