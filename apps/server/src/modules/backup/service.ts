import type { Readable } from "node:stream";
import type { CoreContext } from "../../core/modules/types.ts";
import { type BackupRepo, createBackupRepo } from "./repo.ts";
import { createRestorer, type Restorer, type RestoreTestHooks } from "./restore.ts";
import { BackupLock, type BackupRunner, createRunner } from "./runner.ts";

/** Serviço do módulo `backup`: repositório, trava, runner, restauração e downloads ativos. */
export interface BackupService {
  repo: BackupRepo;
  lock: BackupLock;
  runner: BackupRunner;
  restorer: Restorer;
  /** Download em andamento: cancelado quando a restauração entra em manutenção. */
  trackDownload(stream: Readable): void;
}

export function createBackupService(ctx: CoreContext, hooks?: RestoreTestHooks): BackupService {
  const repo = createBackupRepo(ctx.db);
  const lock = new BackupLock();
  const runner = createRunner(ctx, repo, lock);
  const downloads = new Set<Readable>();
  const restorer = createRestorer(ctx, repo, lock, runner, {
    cancelDownloads() {
      for (const d of downloads) d.destroy(new Error("cancelado pela restauração"));
      downloads.clear();
    },
    ...(hooks ? { hooks } : {}),
  });
  return {
    repo,
    lock,
    runner,
    restorer,
    trackDownload(stream) {
      downloads.add(stream);
      const forget = () => downloads.delete(stream);
      stream.once("close", forget);
    },
  };
}
