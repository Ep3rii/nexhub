import { rmSync } from "node:fs";
import type { CoreContext, JobDefinition } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";
import type { BackupRepo } from "./repo.ts";
import type { BackupLock, BackupRunner } from "./runner.ts";

/**
 * Agendamento diário, retenção e alerta (T093, FR-041/046).
 * - O job lê `backup.schedule` a cada agendamento (desativado → não roda).
 * - Retenção: remove só `scheduled` concluídos mais antigos que `retentionDays`.
 * - Alerta: o último automático falhou, ou nenhum backup bem-sucedido há mais de 2 dias.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_MS = 2 * DAY_MS;
const BUSY_POLL_MS = 5_000;
const BUSY_MAX_MS = 60 * 60 * 1000;

export type BackupAlert = "last_failed" | "stale" | null;

export function backupAlert(repo: BackupRepo, now: Date): BackupAlert {
  if (repo.lastScheduled()?.status === "failed") return "last_failed";
  const last = repo.lastSuccessAt() ?? repo.installedAt();
  if (!last) return null;
  return now.getTime() - new Date(last).getTime() > STALE_MS ? "stale" : null;
}

/** Remove os agendados vencidos; devolve quantos removeu. */
export function applyRetention(
  ctx: Pick<CoreContext, "service" | "clock" | "logger">,
  repo: BackupRepo,
  runner: BackupRunner,
): number {
  const { retentionDays } = ctx.service<SettingsService>("system").get("backup.schedule").value;
  const cutoff = new Date(ctx.clock().getTime() - retentionDays * DAY_MS).toISOString();
  let removed = 0;
  for (const row of repo.scheduledOlderThan(cutoff)) {
    if (row.file_name) rmSync(runner.filePath(row.file_name), { force: true });
    repo.remove(row.id);
    removed += 1;
  }
  if (removed) ctx.logger.info("retenção de backups aplicada", { removidos: removed, retentionDays });
  return removed;
}

export function backupJobs(
  ctx: CoreContext,
  repo: BackupRepo,
  lock: BackupLock,
  runner: () => BackupRunner,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): JobDefinition[] {
  return [
    {
      id: "backup.daily",
      dailyAt: () => {
        const s = ctx.service<SettingsService>("system").get("backup.schedule").value;
        return s.enabled ? s.time : null;
      },
      async run(signal) {
        // um backup manual em andamento não cancela o automático: espera terminar (mas não
        // segura o encerramento do servidor)
        for (let waited = 0; lock.busy && waited < BUSY_MAX_MS; waited += BUSY_POLL_MS) {
          if (signal.aborted) return;
          await sleep(BUSY_POLL_MS);
        }
        if (signal.aborted) return;
        const { done } = runner().start("scheduled", null);
        // retenção só depois de um backup bem-sucedido: se os backups começarem a falhar, os
        // antigos não somem um a um até não sobrar nenhum (revisão T114)
        await done;
        applyRetention(ctx, repo, runner());
      },
    },
  ];
}
