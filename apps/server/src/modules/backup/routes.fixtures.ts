import { generateKeyring } from "../../core/crypto/backup-keyring.ts";
import type { CoreContext, RouteFixture } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";
import type { BackupService } from "./service.ts";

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

export const FIXTURES = {
  list: { expect: 200 },
  create: { expect: 202, setup: ready },
  get: { expect: 200, setup: aBackup },
  download: { expect: 200, setup: aBackup },
  remove: { expect: 204, setup: aBackup },
  schedule: {
    expect: 200,
    body: { enabled: true, time: "02:30", retentionDays: 14, version: 1 },
    setup: (ctx: CoreContext) => {
      // a versão precisa bater a cada chamada da varredura
      ctx.db.get().prepare("UPDATE system_settings SET version = 1 WHERE key = 'backup.schedule'").run();
      return undefined;
    },
  },
  // senha atual errada: a rota é exercitada sem trocar o keyring
  password: {
    expect: 400,
    body: { currentPassword: "senha-que-nao-e-esta", newPassword: "outra-senha-de-backup-1" },
    setup: ready,
  },
  // corpo que não é um .mibk: a rota responde 422 depois de receber o arquivo
  upload: { expect: 422, body: { nao: "é um backup" } },
  // senha errada: nada é restaurado durante a varredura
  restore: {
    expect: 400,
    body: { confirm: "RESTAURAR", backupPassword: "senha-errada-da-varredura" },
    setup: aBackup,
  },
} satisfies Record<string, RouteFixture>;
