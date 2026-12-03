import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { FAILED_MARKER } from "../../core/db/restore-journal.ts";
import type { ServerModule } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { backupOnRestore } from "./repo.ts";
import type { RestoreTestHooks } from "./restore.ts";
import { backupRoutes } from "./routes.ts";
import { backupJobs } from "./schedule.ts";
import { type BackupService, createBackupService } from "./service.ts";

export interface BackupModuleOptions {
  /** Só testes: simular queda e EBUSY na restauração. */
  restoreHooks?: RestoreTestHooks;
}

/**
 * Módulo `backup` (US4): backup cifrado agendado e manual, retenção, download, envio e
 * restauração (FR-040–046). `db` (snapshot do banco) e `uploads` são os caminhos desta fase;
 * módulos futuros declaram os seus em `backup.paths`.
 */
export function createBackupModule(opts: BackupModuleOptions = {}): ServerModule {
  return {
    name: "backup",
    migrations: [m001],
    resources: [
      {
        id: "backup.runs",
        label: "Backups",
        actions: ["view", "create", "edit", "delete"],
        ownable: false,
        areaScoped: false,
        adminOnly: true,
      },
    ],
    services: (ctx) => createBackupService(ctx, opts.restoreHooks),
    async onBoot(ctx) {
      const s = ctx.service<BackupService>("backup");
      await s.runner.reconcile();
      // restauração desfeita no boot (core/db/restore-journal.ts): registra a falha
      const marker = join(ctx.config.dataDir, FAILED_MARKER);
      if (existsSync(marker)) {
        let id = "desconhecido";
        try {
          id = String((JSON.parse(readFileSync(marker, "utf8")) as { id?: unknown }).id ?? id);
        } catch {
          // marcador ilegível: registra mesmo assim
        }
        ctx.audit.record({
          userId: null,
          username: "sistema",
          action: "backup.restore",
          resource: "backup.runs",
          outcome: "error",
          summary: { restauracao: id, motivo: "interrompida e desfeita na inicialização" },
        });
        rmSync(marker, { force: true });
      }
    },
    routes: (r, ctx) => backupRoutes(r, ctx, ctx.service<BackupService>("backup")),
    jobs: (ctx) => {
      const s = ctx.service<BackupService>("backup");
      return backupJobs(ctx, s.repo, s.lock, () => s.runner);
    },
    backup: {
      paths: ["db", "uploads"],
      onRestore: backupOnRestore,
    },
  };
}

export const backupModule: ServerModule = createBackupModule();
