import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackupKeyring } from "@nexhub/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";
import { testDocumentsModule } from "../../../test/helpers/test-documents.ts";
import { generateKeyring } from "../../core/crypto/backup-keyring.ts";
import type { Migration } from "../../core/db/migrator.ts";
import { readJournal, recoverRestore, writeJournal } from "../../core/db/restore-journal.ts";
import { silentLogger } from "../../core/log/index.ts";
import type { ServerModule } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";
import { newFileName, writeBackup } from "./format.ts";
import type { RestoreTestHooks } from "./restore.ts";
import { SimulatedCrash } from "./restore.ts";
import { applyRetention, backupAlert } from "./schedule.ts";
import type { BackupService } from "./service.ts";

// T085: backup e restauração de ponta a ponta (FR-040–046, contracts/backup-format.md).

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

const PASSWORD = "senha-de-backup-teste-1";
const OTHER_PASSWORD = "senha-da-outra-instalacao-2";
let keyring: BackupKeyring;
let otherKeyring: BackupKeyring;

beforeAll(async () => {
  [keyring, otherKeyring] = await Promise.all([generateKeyring(PASSWORD), generateKeyring(OTHER_PASSWORD)]);
});

/** Módulo de teste com 1 ou 2 migrações: simula um backup de uma versão anterior. */
function extraModule(versions: 1 | 2): ServerModule {
  return {
    name: "extra",
    migrations: [
      {
        version: 1,
        up: (db: import("node:sqlite").DatabaseSync) =>
          db.exec("CREATE TABLE extra_items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"),
      },
      {
        version: 2,
        up: (db: import("node:sqlite").DatabaseSync) =>
          db.exec("ALTER TABLE extra_items ADD COLUMN note TEXT NOT NULL DEFAULT 'migrado'"),
      },
    ].slice(0, versions) as Migration[],
  };
}

interface SetupOptions {
  ring?: BackupKeyring;
  hooks?: RestoreTestHooks;
  modules?: ServerModule[];
  seed?: string;
  uploadMaxBytes?: number;
}

async function setup(o: SetupOptions = {}) {
  const t = await createTestApp({
    fileDb: true,
    modules: o.modules ?? [testDocumentsModule],
    moduleOptions: o.hooks
      ? { backup: { restoreHooks: { drainMs: 50, ...o.hooks } } }
      : { backup: { restoreHooks: { drainMs: 50 } } },
    config: {
      ...(o.seed ? { backupSigningSeed: o.seed } : {}),
      ...(o.uploadMaxBytes ? { uploadMaxBytes: o.uploadMaxBytes } : {}),
    },
  });
  t.ctx.service<SettingsService>("system").set("backup.keyring", o.ring ?? keyring);
  const admin = await t.userSession({ role: "admin", username: "chefe" });
  const svc = t.ctx.service<BackupService>("backup");
  mkdirSync(join(t.config.dataDir, "uploads"), { recursive: true });
  return { t, admin, svc };
}

async function idle(svc: BackupService) {
  for (let i = 0; i < 800 && svc.lock.busy; i++) await new Promise((r) => setTimeout(r, 25));
  expect(svc.lock.busy).toBe(false);
}

async function backupNow(t: TestApp, admin: TestSession, svc: BackupService): Promise<number> {
  const res = await t.request("POST", "/backups", { session: admin });
  expect(res.status).toBe(202);
  const { id } = await json(res);
  await idle(svc);
  expect((await json(await t.request("GET", `/backups/${id}`, { session: admin }))).status).toBe("completed");
  return id as number;
}

function restore(t: TestApp, admin: TestSession, id: number, extra: Json = {}) {
  return t.request("POST", `/backups/${id}/restore`, {
    session: admin,
    body: { confirm: "RESTAURAR", backupPassword: PASSWORD, ...extra },
  });
}

const userExists = (t: TestApp, username: string) =>
  Boolean(t.db.get().prepare("SELECT 1 FROM access_users WHERE username = ?").get(username));
const uploadFile = (t: TestApp) => join(t.config.dataDir, "uploads", "a.txt");
const audits = (t: TestApp, action: string) =>
  t.db
    .get()
    .prepare("SELECT outcome, summary FROM audit_events WHERE action = ? ORDER BY id")
    .all(action) as Array<{
    outcome: string;
    summary: string;
  }>;
const rows = (t: TestApp) =>
  t.db.get().prepare("SELECT id, kind, status, error FROM backup_runs ORDER BY id").all() as Array<{
    id: number;
    kind: string;
    status: string;
    error: string | null;
  }>;

/** Estado "do backup": maria existe e o upload diz v1. Estado "atual": maria excluída e v2. */
async function divergeAfterBackup(t: TestApp, admin: TestSession) {
  const maria = t.db.get().prepare("SELECT id FROM access_users WHERE username = 'maria'").get() as {
    id: number;
  };
  t.clock.advance(60_000);
  expect((await t.request("DELETE", `/users/${maria.id}`, { session: admin })).status).toBe(204);
  writeFileSync(uploadFile(t), "v2");
}

describe("backup e restauração", () => {
  it("backup → excluir usuário → restaurar: usuário volta, sessões caem, safety criado, auditoria e estado da instalação preservados", async () => {
    const { t, admin, svc } = await setup();
    await t.createUser({ username: "maria" });
    writeFileSync(uploadFile(t), "v1");
    const id = await backupNow(t, admin, svc);

    await divergeAfterBackup(t, admin);
    const settings = t.ctx.service<SettingsService>("system");
    settings.set("jobs.lastRun", { "backup.daily": "2026-12-02" });
    // falha de backup automático depois do backup: o alerta sobrevive à restauração (FR-046)
    const failed = svc.repo.insertRunning({
      kind: "scheduled",
      appVersion: "x",
      startedAt: t.clock.now().toISOString(),
      createdBy: null,
    });
    svc.repo.fail(failed as number, "disco cheio", t.clock.now().toISOString());

    t.clock.advance(60_000);
    const res = await restore(t, admin, id);
    expect(res.status).toBe(202);
    await idle(svc);

    expect(userExists(t, "maria")).toBe(true);
    expect(readFileSync(uploadFile(t), "utf8")).toBe("v1");
    expect((await t.request("GET", "/auth/me", { session: admin })).status).toBe(401);
    expect(t.ctx.maintenance.active).toBe(false);

    const kinds = rows(t).map((r) => `${r.kind}:${r.status}`);
    expect(kinds).toEqual(["manual:completed", "scheduled:failed", "safety:completed"]);
    expect(settings.get("jobs.lastRun").value).toEqual({ "backup.daily": "2026-12-02" });
    expect(settings.get("backup.keyring").value).toEqual(keyring);

    // eventos posteriores ao backup preservados, sem duplicar os anteriores
    expect(audits(t, "access.user.delete")).toHaveLength(1);
    expect(audits(t, "backup.create")).toHaveLength(1);
    expect(audits(t, "backup.restore").map((a) => a.outcome)).toEqual(["success"]);
  });

  it("dois backups ao mesmo tempo → 409 busy; o safety da restauração não conflita", async () => {
    const { t, admin, svc } = await setup();
    const first = await t.request("POST", "/backups", { session: admin });
    const second = await t.request("POST", "/backups", { session: admin });
    expect(first.status).toBe(202);
    expect(second.status).toBe(409);
    expect((await json(second)).error.reason).toBe("busy");
    await idle(svc);
    // durante uma restauração, outro backup também é recusado
    const id = (await json(first)).id as number;
    expect((await restore(t, admin, id)).status).toBe(202);
    expect((await t.request("POST", "/backups", { session: admin })).status).toBe(409);
    await idle(svc);
  });

  it("não administrador recebe 403 em todas as rotas", async () => {
    const { t } = await setup();
    const user = await t.userSession({ role: [{ resource: "access.users", action: "view", scope: "all" }] });
    for (const [m, p] of [
      ["GET", "/backups"],
      ["POST", "/backups"],
      ["PUT", "/backups/schedule"],
      ["PUT", "/backups/password"],
      ["POST", "/backups/1/restore"],
    ] as const) {
      const body = m === "GET" ? {} : { body: {} };
      expect((await t.request(m, p, { session: user, ...body })).status, `${m} ${p}`).toBe(403);
    }
  });

  it("retenção remove só agendados vencidos", async () => {
    const { t, svc } = await setup();
    t.clock.advance(-20 * 86_400_000);
    const old = svc.runner.start("scheduled", null);
    await old.done;
    const oldManual = svc.runner.start("manual", null);
    await oldManual.done;
    t.clock.advance(20 * 86_400_000);
    const recent = svc.runner.start("scheduled", null);
    await recent.done;
    const oldFile = svc.repo.get(old.id)?.file_name as string;

    expect(applyRetention(t.ctx, svc.repo, svc.runner)).toBe(1);
    expect(svc.repo.get(old.id)).toBeUndefined();
    expect(existsSync(svc.runner.filePath(oldFile))).toBe(false);
    expect(svc.repo.get(oldManual.id)?.status).toBe("completed");
    expect(svc.repo.get(recent.id)?.status).toBe("completed");
  });

  it("retenção não apaga nada quando o backup automático da noite falha (revisão T114)", async () => {
    const { t, svc } = await setup();
    t.clock.advance(-20 * 86_400_000);
    const old = svc.runner.start("scheduled", null);
    await old.done;
    t.clock.advance(20 * 86_400_000);
    // keyring corrompido: o backup da noite falha
    t.db.get().prepare("UPDATE system_settings SET value = '{}' WHERE key = 'backup.keyring'").run();
    const job = t.core.jobs.find((j) => j.id === "backup.daily");
    await expect(job?.run(new AbortController().signal)).rejects.toThrow();
    expect(svc.repo.get(old.id)?.status).toBe("completed");
  });

  it("salvar o agendamento rearma os jobs (revisão T114)", async () => {
    const { t, admin } = await setup();
    let calls = 0;
    t.core.bindScheduler({ pause() {}, resume() {}, reschedule: () => void calls++ });
    const list = await json(await t.request("GET", "/backups", { session: admin }));
    const res = await t.request("PUT", "/backups/schedule", {
      session: admin,
      body: { enabled: true, time: "23:00", retentionDays: 7, version: list.scheduleVersion },
    });
    expect(res.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("alerta FR-046: sem backup há mais de 2 dias, último automático falho, backup recente", async () => {
    const { t, admin, svc } = await setup();
    expect((await json(await t.request("GET", "/backups", { session: admin }))).alert).toBeNull(); // instalação nova
    // o relógio avança dias: a sessão expiraria, então o alerta é lido direto do serviço
    const alert = async () => backupAlert(svc.repo, t.clock.now());
    t.clock.advance(3 * 86_400_000);
    expect(await alert()).toBe("stale");
    await (await svc.runner.start("manual", null)).done;
    expect(await alert()).toBeNull();
    const id = svc.repo.insertRunning({
      kind: "scheduled",
      appVersion: "x",
      startedAt: t.clock.now().toISOString(),
      createdBy: null,
    });
    svc.repo.fail(id as number, "falhou", t.clock.now().toISOString());
    expect(await alert()).toBe("last_failed");
    // a falha sobrevive a reinício (reconciliação no boot não apaga linhas failed)
    await svc.runner.reconcile();
    expect(await alert()).toBe("last_failed");
    t.clock.advance(1000);
    const ok = svc.runner.start("scheduled", null);
    await ok.done;
    expect(await alert()).toBeNull();
  });

  it("backup de versão anterior: migrações aplicadas na restauração; outra instalação mantém o keyring atual e exige confirmar não verificado", async () => {
    const a = await setup({ modules: [testDocumentsModule, extraModule(1)], ring: otherKeyring });
    a.t.db.get().exec("INSERT INTO extra_items (name) VALUES ('do backup')");
    const id = await backupNow(a.t, a.admin, a.svc);
    const file = readFileSync(a.svc.runner.filePath(a.svc.repo.get(id)?.file_name as string));

    const b = await setup({ modules: [testDocumentsModule, extraModule(2)], seed: "B".repeat(43) });
    const up = await b.t.request("PUT", "/backups/upload", { session: b.admin, rawBody: file });
    expect(up.status).toBe(201);
    const uploaded = await json(up);
    expect(uploaded.signature).toBe("unverified");
    expect(b.svc.repo.get(uploaded.id)?.file_name).toMatch(/-uploaded-/);

    const noConfirm = await restore(b.t, b.admin, uploaded.id, { backupPassword: OTHER_PASSWORD });
    expect(noConfirm.status).toBe(422);
    expect((await json(noConfirm)).error.reason).toBe("unverified_backup");
    expect(b.t.ctx.maintenance.active).toBe(false);

    const ok = await restore(b.t, b.admin, uploaded.id, {
      backupPassword: OTHER_PASSWORD,
      acceptUnverified: true,
    });
    expect(ok.status).toBe(202);
    await idle(b.svc);
    expect(b.t.db.get().prepare("SELECT name, note FROM extra_items").all()).toEqual([
      { name: "do backup", note: "migrado" },
    ]);
    expect(b.t.ctx.service<SettingsService>("system").get("backup.keyring").value).toEqual(keyring);
    expect(audits(b.t, "backup.restore").at(-1)?.outcome).toBe("success");
  });

  it("senha errada → 400 sem manutenção nem safety; a 6ª em 15 min → 429", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    for (let i = 0; i < 5; i++) {
      const res = await restore(t, admin, id, { backupPassword: `errada-${i}-xxxxxxxx` });
      expect(res.status).toBe(400);
      expect((await json(res)).error.reason).toBe("bad_backup_password");
    }
    expect(rows(t).map((r) => r.kind)).toEqual(["manual"]);
    expect(t.ctx.maintenance.active).toBe(false);
    expect(audits(t, "backup.restore").every((a) => a.outcome === "denied")).toBe(true);
    expect((await restore(t, admin, id)).status).toBe(429); // até com a senha certa
    t.clock.advance(16 * 60_000);
    expect((await restore(t, admin, id)).status).toBe(202);
    await idle(svc);
  });

  it("o bloqueio da senha de backup é fixo: 15 min a partir da 5ª falha, com retryAfterSeconds", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    const wrong = (i: number) => restore(t, admin, id, { backupPassword: `errada-${i}-xxxxxxxx` });
    for (let i = 0; i < 4; i++) expect((await wrong(i)).status).toBe(400);
    t.clock.advance(10 * 60_000);
    expect((await wrong(4)).status).toBe(400); // 5ª falha: abre o bloqueio aqui
    // as 4 primeiras já saíram da janela de 15 min, mas o bloqueio conta da 5ª
    t.clock.advance(6 * 60_000);
    const locked = await restore(t, admin, id);
    expect(locked.status).toBe(429);
    const body = await json(locked);
    expect(body.error.retryAfterSeconds).toBe(9 * 60);
    expect(locked.headers.get("retry-after")).toBe(String(9 * 60));
    t.clock.advance(9 * 60_000);
    expect((await restore(t, admin, id)).status).toBe(202);
    await idle(svc);
  });

  it("DELETE /backups/:id respeita a trava de backup e restauração (409 busy)", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    const token = svc.lock.tryAcquire();
    expect(token).not.toBeNull();
    try {
      const res = await t.request("DELETE", `/backups/${id}`, { session: admin });
      expect(res.status).toBe(409);
      expect((await json(res)).error.reason).toBe("busy");
      expect(rows(t).map((r) => r.id)).toContain(id);
    } finally {
      svc.lock.release(token as symbol);
    }
    expect((await t.request("DELETE", `/backups/${id}`, { session: admin })).status).toBe(204);
  });

  it("após trocar a senha de backup, um backup antigo restaura com a senha nova", async () => {
    const ring = await generateKeyring(PASSWORD);
    const { t, admin, svc } = await setup({ ring });
    const id = await backupNow(t, admin, svc);
    const change = (body: Json) => t.request("PUT", "/backups/password", { session: admin, body });

    expect((await change({ currentPassword: PASSWORD, newPassword: "curta-11ch" })).status).toBe(400);
    const wrong = await change({
      currentPassword: "nao-e-esta-senha",
      newPassword: "senha-nova-de-backup-9",
    });
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).error.reason).toBe("bad_backup_password");
    expect(audits(t, "backup.password_change").map((a) => a.outcome)).toEqual(["denied"]);

    expect((await change({ currentPassword: PASSWORD, newPassword: "senha-nova-de-backup-9" })).status).toBe(
      204,
    );
    expect((await restore(t, admin, id)).status).toBe(400);
    expect((await restore(t, admin, id, { backupPassword: "senha-nova-de-backup-9" })).status).toBe(202);
    await idle(svc);
    expect(audits(t, "backup.restore").at(-1)?.outcome).toBe("success");
  });

  it("backup interrompido: linha running vira failed, .partial some e o próximo backup não recebe 409", async () => {
    const { t, admin, svc } = await setup();
    svc.repo.insertRunning({
      kind: "manual",
      appVersion: "x",
      startedAt: t.clock.now().toISOString(),
      createdBy: null,
    });
    mkdirSync(svc.runner.dirs.tmp, { recursive: true });
    writeFileSync(join(svc.runner.dirs.tmp, "nexhub-backup-x.nxbk.partial"), "meio arquivo");
    await svc.runner.reconcile();
    expect(rows(t)).toMatchObject([{ status: "failed", error: "interrompido" }]);
    expect(readdirSync(svc.runner.dirs.tmp)).toEqual([]);
    await backupNow(t, admin, svc);
    // a lista mostra a falha com mensagem amigável e o id, sem o detalhe técnico
    const list = await json(await t.request("GET", "/backups", { session: admin }));
    expect(list.items.find((r: Json) => r.status === "failed").error).toMatch(/registro \d+/);
  });

  it("download devolve o arquivo; upload acima do limite → 413 sem sobras; arquivo qualquer → 422", async () => {
    const { t, admin, svc } = await setup({ uploadMaxBytes: 4096 });
    const id = await backupNow(t, admin, svc);
    const dl = await t.request("GET", `/backups/${id}/download`, { session: admin });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toMatch(
      /attachment; filename="nexhub-backup-.*-manual-.*\.nxbk"/,
    );
    const bytes = new Uint8Array(await dl.arrayBuffer());
    expect(Buffer.from(bytes)).toEqual(
      readFileSync(svc.runner.filePath(svc.repo.get(id)?.file_name as string)),
    );

    const big = await t.request("PUT", "/backups/upload", { session: admin, rawBody: bytes });
    expect(big.status).toBe(413);
    expect(readdirSync(svc.runner.dirs.tmp)).toEqual([]);
    const junk = await t.request("PUT", "/backups/upload", {
      session: admin,
      rawBody: Buffer.from("isto não é um backup"),
    });
    expect(junk.status).toBe(422);
    expect((await json(junk)).error.reason).toBe("invalid_backup");
  });
  it("upload de um backup desta instalação: assinatura válida e SHA-256 do arquivo gravados na mesma leitura (T114)", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    const file = readFileSync(svc.runner.filePath(svc.repo.get(id)?.file_name as string));
    const up = await t.request("PUT", "/backups/upload", { session: admin, rawBody: file });
    expect(up.status).toBe(201);
    const uploaded = await json(up);
    expect(uploaded.signature).toBe("valid");
    const row = svc.repo.get(uploaded.id);
    expect(row?.signature).toBe("valid");
    expect(row?.size_bytes).toBe(file.length);
    expect(row?.sha256).toBe(createHash("sha256").update(file).digest("hex"));
  });
});

describe("reconciliação", () => {
  it("backup avulso em data/backups entra na lista na hora e a assinatura é conferida em segundo plano", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    const fileName = svc.repo.get(id)?.file_name as string;
    // some a linha, fica o arquivo (ex.: banco restaurado de outro dia)
    svc.repo.remove(id);
    await svc.runner.reconcile();
    const row = svc.repo.byFileName(fileName);
    expect(row?.signature).toBe("unverified");
    await svc.runner.verified;
    expect(svc.repo.byFileName(fileName)?.signature).toBe("valid");
  });
});

describe("manutenção e respostas em stream", () => {
  it("um download aberto conta até o fim do corpo e é cancelado ao entrar em manutenção", async () => {
    const { t, admin, svc } = await setup();
    // arquivo grande o bastante para não caber num pedaço só
    writeFileSync(join(t.config.dataDir, "uploads", "grande.bin"), Buffer.alloc(4 * 1024 * 1024, 7));
    const id = await backupNow(t, admin, svc);
    const res = await t.request("GET", `/backups/${id}/download`, { session: admin });
    expect(res.status).toBe(200);
    expect(t.ctx.maintenance.inflight).toBe(1); // o handler já voltou, o corpo não

    const quiet = await t.ctx.platform.quiesce("teste", 50);
    await expect(res.arrayBuffer()).rejects.toThrow();
    expect(t.ctx.maintenance.inflight).toBe(0);
    expect(quiet.idle).toBe(true);
    quiet.release();
    expect(t.ctx.maintenance.active).toBe(false);
  });

  it("respostas comuns deixam de contar quando o corpo é lido", async () => {
    const { t, admin } = await setup();
    const res = await t.request("GET", "/backups", { session: admin });
    await res.json();
    expect(t.ctx.maintenance.inflight).toBe(0);
  });
});

describe("restauração interrompida (journal) e EBUSY", () => {
  async function crashed(stage: "prepared" | "moved" | "swapped") {
    const s = await setup({
      hooks: {
        afterStage: (st) => {
          if (st === stage) throw new SimulatedCrash(stage);
        },
      },
    });
    await s.t.createUser({ username: "maria" });
    writeFileSync(uploadFile(s.t), "v1");
    const id = await backupNow(s.t, s.admin, s.svc);
    await divergeAfterBackup(s.t, s.admin);
    expect((await restore(s.t, s.admin, id)).status).toBe(202);
    await idle(s.svc);
    // "queda de energia": o processo morre aqui; no boot seguinte a recuperação roda antes do banco
    s.t.db.close();
    const outcome = recoverRestore(s.t.config.dataDir, silentLogger);
    s.t.db.reopen();
    return { ...s, outcome };
  }

  it.each([
    ["prepared", "rolled-back", false, "v2"],
    ["moved", "rolled-back", false, "v2"],
    ["swapped", "completed", true, "v1"],
  ] as const)(
    "queda após %s → %s; banco e arquivos do mesmo momento",
    async (stage, outcome, maria, upload) => {
      const s = await crashed(stage);
      expect(s.outcome).toBe(outcome);
      expect(userExists(s.t, "maria")).toBe(maria);
      expect(readFileSync(uploadFile(s.t), "utf8")).toBe(upload);
      expect(existsSync(join(s.t.config.dataDir, "restore.journal"))).toBe(false);
      expect(readdirSync(s.t.config.dataDir).filter((n) => n.startsWith(".previous-"))).toEqual([]);
    },
  );

  it("EBUSY persistente na troca desfaz tudo e mantém o estado atual", async () => {
    let failing = false;
    const s = await setup({
      hooks: {
        retryMs: 100,
        // o banco já foi trocado; mover o "uploads" preparado para o lugar falha sempre
        rename: (from, to) => {
          if (failing && from.includes("restore-") && to.endsWith("uploads")) {
            throw Object.assign(new Error("EBUSY simulado"), { code: "EBUSY" });
          }
          renameSync(from, to);
        },
      },
    });
    await s.t.createUser({ username: "maria" });
    writeFileSync(uploadFile(s.t), "v1");
    const id = await backupNow(s.t, s.admin, s.svc);
    await divergeAfterBackup(s.t, s.admin);
    failing = true;
    expect((await restore(s.t, s.admin, id)).status).toBe(202);
    await idle(s.svc);

    expect(userExists(s.t, "maria")).toBe(false);
    expect(readFileSync(uploadFile(s.t), "utf8")).toBe("v2");
    expect(s.t.ctx.maintenance.active).toBe(false);
    expect(existsSync(join(s.t.config.dataDir, "restore.journal"))).toBe(false);
    expect(audits(s.t, "backup.restore").at(-1)).toMatchObject({ outcome: "error" });
    expect((await s.t.request("GET", "/backups", { session: s.admin })).status).toBe(200);
  });
});

describe("revisão de segurança (T097)", () => {
  const schemaNames = (t: TestApp) =>
    (t.db.get().prepare("SELECT name FROM sqlite_schema").all() as Array<{ name: string }>).map(
      (r) => r.name,
    );

  it("F1: triggers, views e tabelas que não vêm das migrações são removidos antes dos ganchos", async () => {
    const { t, admin, svc } = await setup();
    const db = t.db.get();
    db.exec("CREATE TABLE intrusa (x TEXT)");
    db.exec("CREATE VIEW espia AS SELECT * FROM access_users");
    db.exec(`CREATE TRIGGER troca_keyring AFTER INSERT ON system_settings WHEN NEW.key = 'backup.keyring'
      BEGIN UPDATE system_settings SET value = '{"roubado":true}' WHERE key = 'backup.keyring'; END`);
    db.exec("CREATE TRIGGER cala_auditoria BEFORE INSERT ON audit_events BEGIN SELECT RAISE(IGNORE); END");
    db.exec("CREATE INDEX audit_events_at_hostil ON audit_events (username)");
    const id = await backupNow(t, admin, svc);
    // o banco atual volta ao normal; só o backup carrega os objetos hostis
    db.exec("DROP TRIGGER cala_auditoria; DROP TRIGGER troca_keyring; DROP VIEW espia; DROP TABLE intrusa;");
    db.exec("DROP INDEX audit_events_at_hostil");

    expect((await restore(t, admin, id)).status).toBe(202);
    await idle(svc);
    const names = schemaNames(t);
    for (const bad of ["intrusa", "espia", "troca_keyring", "cala_auditoria", "audit_events_at_hostil"]) {
      expect(names, bad).not.toContain(bad);
    }
    expect(names).toContain("audit_events_no_update"); // os oficiais continuam
    expect(t.ctx.service<SettingsService>("system").get("backup.keyring").value).toEqual(keyring);
    expect(audits(t, "backup.restore").at(-1)?.outcome).toBe("success");
  });

  it("F2: eventos com data no futuro dentro do backup não escondem a auditoria atual", async () => {
    const { t, admin, svc } = await setup();
    await t.createUser({ username: "maria" });
    t.db
      .get()
      .prepare(
        "INSERT INTO audit_events (at, username, action, outcome) VALUES (?, 'x', 'forjado', 'success')",
      )
      .run("9999-12-31T00:00:00.000Z");
    const id = await backupNow(t, admin, svc);
    await divergeAfterBackup(t, admin);
    expect((await restore(t, admin, id)).status).toBe(202);
    await idle(svc);
    expect(audits(t, "access.user.delete")).toHaveLength(1);
  });

  it("F3: backup sem o banco é recusado e nada muda", async () => {
    const { t, admin, svc } = await setup();
    writeFileSync(uploadFile(t), "atual");
    const fileName = newFileName("manual", t.clock.now());
    const uploads = join(t.config.dataDir, "uploads-do-forjado");
    mkdirSync(uploads, { recursive: true });
    writeFileSync(join(uploads, "a.txt"), "do backup");
    await writeBackup({
      target: svc.runner.filePath(fileName),
      header: {
        appVersion: "x",
        createdAt: t.clock.now().toISOString(),
        snapshotAt: t.clock.now().toISOString(),
        originKind: "manual",
        schemaVersions: {},
        paths: ["uploads"],
      },
      keyring,
      signingKey: svc.runner.signingKey,
      sources: [{ archivePath: "uploads", absolute: uploads }],
    });
    const id = svc.repo.insertCompleted({
      kind: "manual",
      fileName,
      size: 1,
      sha256: null,
      appVersion: "x",
      schemaVersions: {},
      signature: "valid",
      startedAt: t.clock.now().toISOString(),
      finishedAt: t.clock.now().toISOString(),
      createdBy: null,
    });
    // recusado antes do `202` (T116 h): a extração e a verificação acontecem na requisição
    const res = await restore(t, admin, id);
    expect(res.status).toBe(422);
    expect((await json(res)).error.reason).toBe("invalid_backup");
    expect(svc.lock.busy).toBe(false);
    expect(userExists(t, "chefe")).toBe(true);
    expect(readFileSync(uploadFile(t), "utf8")).toBe("atual");
    expect(audits(t, "backup.restore").at(-1)).toMatchObject({ outcome: "error" });
  });

  it("corpo adulterado → 422 invalid_backup antes do 202, sem manutenção, safety nem sobras", async () => {
    const { t, admin, svc } = await setup();
    await t.createUser({ username: "maria" });
    const id = await backupNow(t, admin, svc);
    const path = svc.runner.filePath(svc.repo.get(id)?.file_name as string);
    const bytes = readFileSync(path);
    const bodyStart = 10 + bytes.readUInt32BE(6) + 32;
    // um byte no meio dos blocos: header, senha e keyCheck continuam certos; só a extração percebe
    const at = bodyStart + Math.floor((bytes.length - 100 - bodyStart) / 2);
    bytes[at] = (bytes[at] as number) ^ 0xff;
    writeFileSync(path, bytes);
    await divergeAfterBackup(t, admin);

    const res = await restore(t, admin, id);
    expect(res.status).toBe(422);
    expect((await json(res)).error.reason).toBe("invalid_backup");
    expect(svc.lock.busy).toBe(false);
    expect(t.ctx.maintenance.active).toBe(false);
    expect(rows(t).map((r) => r.kind)).toEqual(["manual"]); // nem backup de segurança
    expect(userExists(t, "maria")).toBe(false); // nada foi restaurado
    const tmp = svc.runner.dirs.tmp;
    const leftovers = existsSync(tmp) ? readdirSync(tmp).filter((n) => n.startsWith("restore-")) : [];
    expect(leftovers).toEqual([]);
    expect(audits(t, "backup.restore").at(-1)).toMatchObject({ outcome: "error" });
  });

  it("F4: journal recusa caminhos vazios ou '.'; caminho que não existia antes é removido ao desfazer", async () => {
    const { t } = await setup();
    const dataDir = t.config.dataDir;
    const base = { id: "j1", stage: "prepared" as const, staging: "x", previous: "y" };
    writeJournal(dataDir, { ...base, paths: ["."] });
    expect(readJournal(dataDir)).toBe("unreadable");
    writeJournal(dataDir, { ...base, paths: [""] });
    expect(readJournal(dataDir)).toBe("unreadable");

    // uploads não existia antes; a troca já tinha trazido o do backup quando o processo caiu
    rmSync(join(dataDir, "uploads"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    mkdirSync(join(dataDir, "uploads"), { recursive: true });
    writeFileSync(join(dataDir, "uploads", "do-backup.txt"), "x");
    writeJournal(dataDir, { ...base, paths: ["uploads"], absent: ["uploads"] });
    expect(recoverRestore(dataDir, silentLogger)).toBe("rolled-back");
    expect(existsSync(join(dataDir, "uploads"))).toBe(false);
  });

  it("F4: área de restauração que caiu antes do journal é limpa na reconciliação", async () => {
    const { svc } = await setup();
    const stale = join(svc.runner.dirs.tmp, "restore-abc123");
    mkdirSync(join(stale, "db"), { recursive: true });
    writeFileSync(join(stale, "db", "app.sqlite"), "decifrado");
    await svc.runner.reconcile();
    expect(existsSync(stale)).toBe(false);
  });

  it("F6: requisição que não termina no prazo aborta a restauração sem mudar nada", async () => {
    const { t, admin, svc } = await setup();
    await t.createUser({ username: "maria" });
    const id = await backupNow(t, admin, svc);
    await divergeAfterBackup(t, admin);
    t.ctx.maintenance.track(1); // requisição "presa"
    try {
      expect((await restore(t, admin, id)).status).toBe(202);
      await idle(svc);
    } finally {
      t.ctx.maintenance.track(-1);
    }
    expect(userExists(t, "maria")).toBe(false);
    expect(t.ctx.maintenance.active).toBe(false);
    expect(audits(t, "backup.restore").at(-1)).toMatchObject({ outcome: "error" });
    expect(rows(t).map((r) => r.kind)).toEqual(["manual"]); // nem backup de segurança
  });

  it("F7: troca de senha divide o limite de tentativas com a restauração", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    for (let i = 0; i < 5; i++) {
      const res = await t.request("PUT", "/backups/password", {
        session: admin,
        body: { currentPassword: `errada-${i}-xxxxxx`, newPassword: "senha-nova-de-backup-9" },
      });
      expect(res.status).toBe(400);
    }
    const blocked = await t.request("PUT", "/backups/password", {
      session: admin,
      body: { currentPassword: PASSWORD, newPassword: "senha-nova-de-backup-9" },
    });
    expect(blocked.status).toBe(429);
    expect((await restore(t, admin, id)).status).toBe(429);
  });

  it("F8: arquivo apagado do disco → 404; arquivo sem blocos → invalid_backup", async () => {
    const { t, admin, svc } = await setup();
    const id = await backupNow(t, admin, svc);
    rmSync(svc.runner.filePath(svc.repo.get(id)?.file_name as string));
    expect((await restore(t, admin, id)).status).toBe(404);

    const id2 = await backupNow(t, admin, svc);
    const path = svc.runner.filePath(svc.repo.get(id2)?.file_name as string);
    const bytes = readFileSync(path);
    const headerEnd = 10 + bytes.readUInt32BE(6) + 32;
    writeFileSync(path, Buffer.concat([bytes.subarray(0, headerEnd), bytes.subarray(bytes.length - 100)]));
    const res = await restore(t, admin, id2);
    expect(res.status).toBe(422);
    expect((await json(res)).error.reason).toBe("invalid_backup");
  });
});
