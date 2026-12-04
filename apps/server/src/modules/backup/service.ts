import type { CoreContext } from "../../core/modules/types.ts";
import { type BackupRepo, createBackupRepo } from "./repo.ts";
import { createRestorer, type Restorer, type RestoreTestHooks } from "./restore.ts";
import { BackupLock, type BackupRunner, createRunner } from "./runner.ts";

/** Serviço do módulo `backup`: repositório, trava, runner e restauração. */
export interface BackupService {
  repo: BackupRepo;
  lock: BackupLock;
  runner: BackupRunner;
  restorer: Restorer;
}

export function createBackupService(ctx: CoreContext, hooks?: RestoreTestHooks): BackupService {
  const repo = createBackupRepo(ctx.db);
  const lock = new BackupLock();
  const runner = createRunner(ctx, repo, lock);
  const restorer = createRestorer(ctx, repo, lock, runner, hooks ? { hooks } : {});
  return {
    repo,
    lock,
    runner,
    restorer,
  };
}
