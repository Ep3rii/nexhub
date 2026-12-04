import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { generateKeyring } from "../../core/crypto/backup-keyring.ts";
import type { SettingsService } from "../service-contracts.ts";
import type { BackupService } from "./service.ts";

// T086 (FR-040): o site continua respondendo enquanto o backup é gerado.

describe("disponibilidade durante o backup", () => {
  it("responde ao health, ao painel e grava no banco enquanto o backup roda", async () => {
    const t = await createTestApp({ fileDb: true });
    t.ctx
      .service<SettingsService>("system")
      .set("backup.keyring", await generateKeyring("senha-de-backup-disp-1"));
    const admin = await t.userSession({ role: "admin" });
    // uploads grandes o bastante para o backup levar algum tempo
    const uploads = join(t.config.dataDir, "uploads");
    mkdirSync(uploads, { recursive: true });
    for (let i = 0; i < 8; i++)
      writeFileSync(join(uploads, `arquivo-${i}.bin`), randomBytes(4 * 1024 * 1024));

    const svc = t.ctx.service<BackupService>("backup");
    const { done } = svc.runner.start("manual", null);
    let servedWhileBusy = 0;
    while (svc.lock.busy) {
      const [health, list] = await Promise.all([
        t.request("GET", "/health"),
        t.request("GET", "/backups", { session: admin }),
      ]);
      expect(health.status).toBe(200);
      expect(list.status).toBe(200);
      // escrita no banco durante o snapshot
      await t.createUser();
      if (svc.lock.busy) servedWhileBusy += 1;
      await new Promise((r) => setTimeout(r, 5));
    }
    await done;
    expect(servedWhileBusy).toBeGreaterThan(0);
    expect(svc.repo.list()[0]?.status).toBe("completed");
  });
});
