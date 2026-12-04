import { generateKeyring } from "../../src/core/crypto/backup-keyring.ts";
import type { CoreContext } from "../../src/core/modules/types.ts";
import type { BackupService } from "../../src/modules/backup/service.ts";
import type { SettingsService } from "../../src/modules/service-contracts.ts";
import type { RouteFixtures } from "./routes.ts";

/**
 * Dados para a varredura de autorização (T035) exercitar cada rota de backup como
 * administrador. Os backups das fixtures são pequenos (banco de teste) e gerados na hora.
 */

const FIXTURE_PASSWORD = "senha-de-backup-da-varredura";

async function ensureKeyring(ctx: CoreContext): Promise<void> {
  const settings = ctx.service<SettingsService>("system");
  if (settings.tryGet("backup.keyring") === undefined) {
    settings.set("backup.keyring", await generateKeyring(FIXTURE_PASSWORD));
  }
}

async function idle(s: BackupService): Promise<void> {
  for (let i = 0; i < 400 && s.lock.busy; i++) await new Promise((r) => setTimeout(r, 25));
}

/** Gera um backup concluído e devolve o id como parâmetro da rota. */
async function aBackup(ctx: CoreContext): Promise<Record<string, string>> {
  await ensureKeyring(ctx);
  const s = ctx.service<BackupService>("backup");
  await idle(s);
  const { id, done } = s.runner.start("manual", null);
  await done;
  return { id: String(id) };
}

const ready = async (ctx: CoreContext) => {
  await ensureKeyring(ctx);
  await idle(ctx.service<BackupService>("backup"));
  return undefined;
};

export const BACKUP_ROUTE_FIXTURES = {
  "GET /backups": { expect: 200 },
  "POST /backups": { expect: 202, setup: ready },
  "GET /backups/:id": { expect: 200, setup: aBackup },
  "GET /backups/:id/download": { expect: 200, setup: aBackup },
  "DELETE /backups/:id": { expect: 204, setup: aBackup },
  "PUT /backups/schedule": {
    expect: 200,
    body: (ctx: CoreContext) => ({
      enabled: true,
      time: "02:30",
      retentionDays: 14,
      version: ctx.service<SettingsService>("system").get("backup.schedule").version,
    }),
  },
  // senha atual errada: a rota é exercitada sem trocar o keyring
  "PUT /backups/password": {
    expect: 400,
    body: { currentPassword: "senha-que-nao-e-esta", newPassword: "outra-senha-de-backup-1" },
    setup: ready,
  },
  // corpo que não é um .nxbk: a rota responde 422 depois de receber o arquivo
  "PUT /backups/upload": { expect: 422, body: { nao: "é um backup" } },
  // senha errada: nada é restaurado durante a varredura
  "POST /backups/:id/restore": {
    expect: 400,
    body: { confirm: "RESTAURAR", backupPassword: "senha-errada-da-varredura" },
    setup: aBackup,
  },
} satisfies RouteFixtures;
