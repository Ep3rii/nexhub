import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { RestoreRequest } from "@nexhub/shared";
import type { FileKeys } from "../../core/crypto/backup-keyring.ts";
import { migrate, targetVersions } from "../../core/db/migrator.ts";
import { removeJournal, writeJournal } from "../../core/db/restore-journal.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext, ServerModule } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";
import {
  checkCompatibility,
  extractBackup,
  invalidBackup,
  type OpenedBackup,
  readBackupHeader,
  signatureStatus,
  unlockBackup,
} from "./format.ts";
import type { BackupRepo } from "./repo.ts";
import { type BackupLock, type BackupRunner, busy } from "./runner.ts";
import { openStaged, referenceSchema, sanitizeSchema } from "./sanitize.ts";

/**
 * Restauração (T091, FR-044), passos 1–8 de contracts/backup-format.md "Execução da restauração".
 * Nada muda até a senha e o header serem verificados; o banco restaurado é preparado por
 * completo antes da troca; a troca dos diretórios, sob o journal, é o único ponto sem volta.
 */

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const DRAIN_MS = 30_000;
const RETRY_MS = 10_000;
/** Espera máxima para o `202` da restauração sair antes da manutenção. */
const RESPONSE_FLUSH_MS = 2_000;

export interface RestoreActor {
  userId: number;
  username: string;
  ip: string;
}

/** Pontos de injeção para os testes (queda simulada, EBUSY). */
export interface RestoreTestHooks {
  rename?: (from: string, to: string) => void;
  /** Chamado após cada passo do journal; lançar `SimulatedCrash` interrompe sem limpar nada. */
  afterStage?: (stage: "prepared" | "swapped" | "moved") => void;
  drainMs?: number;
  retryMs?: number;
}

export class SimulatedCrash extends Error {}

const unverified = () =>
  new AppError("unprocessable", {
    reason: "unverified_backup",
    message:
      "Este backup não foi gerado por esta instalação (não verificado). Confirme para restaurar mesmo assim.",
  });

const migrationsOf = (modules: readonly ServerModule[]) =>
  modules.map((m) => ({ module: m.name, migrations: m.migrations }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createRestorer(
  ctx: CoreContext,
  repo: BackupRepo,
  lock: BackupLock,
  runner: BackupRunner,
  opts: { hooks?: RestoreTestHooks },
) {
  const failures: number[] = [];
  /** Fim do bloqueio fixo aberto pela 5ª falha (não se prolonga com novas tentativas). */
  let lockedUntil = 0;
  const hooks = opts.hooks ?? {};
  const rename = hooks.rename ?? renameSync;
  const { dirs } = runner;

  function rateCheck(): void {
    const now = ctx.clock().getTime();
    if (now < lockedUntil) {
      const seconds = Math.ceil((lockedUntil - now) / 1000);
      const minutes = Math.ceil(seconds / 60);
      throw new AppError("locked", {
        message: `Muitas senhas de backup erradas. Tente novamente em ${minutes} minuto${minutes === 1 ? "" : "s"}.`,
        retryAfterSeconds: seconds,
      });
    }
  }

  /** Conta uma senha errada; a 5ª em 15 minutos abre um bloqueio fixo de 15 minutos. */
  function recordFailure(): void {
    const now = ctx.clock().getTime();
    while (failures.length && (failures[0] as number) <= now - WINDOW_MS) failures.shift();
    failures.push(now);
    if (failures.length >= MAX_FAILURES) {
      lockedUntil = now + WINDOW_MS;
      failures.length = 0;
    }
  }

  function audit(
    actor: RestoreActor | null,
    outcome: "success" | "error" | "denied",
    summary: Record<string, unknown>,
  ) {
    ctx.audit.record({
      userId: actor?.userId ?? null,
      username: actor?.username ?? "sistema",
      action: "backup.restore",
      resource: "backup.runs",
      outcome,
      summary,
      ...(actor?.ip ? { ip: actor.ip } : {}),
    });
  }

  /** Renomeia com repetição em EBUSY/EPERM (Windows: antivírus, indexador). */
  async function renameRetry(from: string, to: string): Promise<void> {
    const limit = Date.now() + (hooks.retryMs ?? RETRY_MS);
    let wait = 50;
    for (;;) {
      try {
        rename(from, to);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if ((code !== "EBUSY" && code !== "EPERM") || Date.now() >= limit) throw err;
        await sleep(wait);
        wait = Math.min(wait * 2, 1000);
      }
    }
  }

  /**
   * Passo 2, antes do `202` e com o site no ar: extrai e verifica o arquivo no staging,
   * recalculando a assinatura. Falha → staging apagado, auditada, e o erro (`422`) volta a quem
   * pediu; nada no sistema mudou.
   */
  async function extractAndVerify(
    opened: OpenedBackup,
    keys: FileKeys,
    req: RestoreRequest,
    actor: RestoreActor,
    staging: string,
    base: Record<string, string>,
  ): Promise<void> {
    try {
      // o banco é obrigatório: um backup sem ele restauraria uma instalação vazia, sem nenhum admin
      if (!opened.header.paths.includes("db")) throw invalidBackup();
      await extractBackup(opened, keys, staging);
      if (!existsSync(join(staging, "db", "app.sqlite"))) throw invalidBackup();
      const signature = await signatureStatus(opened, runner.signingKey.publicRaw);
      if (signature !== "valid" && !req.acceptUnverified) throw unverified();
      for (const p of ctx.platform.backupPaths()) mkdirSync(join(staging, p), { recursive: true });
    } catch (err) {
      rmSync(staging, { recursive: true, force: true });
      ctx.logger.error("restauração recusada na extração", { ...base, error: String(err) });
      audit(actor, "error", { ...base, etapa: "extração", erro: (err as Error).message });
      throw err;
    }
  }

  /** Passos 3–8, em segundo plano, com a trava já adquirida e o staging pronto. */
  async function run(
    restoreId: string,
    opened: OpenedBackup,
    actor: RestoreActor,
    token: symbol,
    staging: string,
    base: Record<string, string>,
  ): Promise<void> {
    const paths = [...ctx.platform.backupPaths()];
    const previous = join(dirs.data, `.previous-${restoreId}`);

    // o `202` desta própria requisição ainda não saiu: a manutenção cancelaria a resposta. Espera
    // o handler devolver e, por pouco tempo, o corpo terminar de ser enviado
    const drainMs = hooks.drainMs ?? DRAIN_MS;
    await new Promise((r) => setImmediate(r));
    await ctx.maintenance.waitIdle(Math.min(drainMs, RESPONSE_FLUSH_MS));

    // 3. manutenção: sem novas requisições, jobs pausados, downloads e exportações cancelados
    const quiet = await ctx.platform.quiesce(`restauração ${restoreId}`, drainMs);
    const leave = quiet.release;
    // requisições que não terminam no prazo poderiam gravar no banco atual depois da cópia dos
    // ganchos e se perder na troca: a restauração é abortada em vez de seguir por cima delas
    if (!quiet.idle) {
      const inflight = ctx.maintenance.inflight;
      rmSync(staging, { recursive: true, force: true });
      leave();
      ctx.logger.error("restauração abortada: requisições em andamento não terminaram", {
        ...base,
        inflight,
      });
      audit(actor, "error", {
        ...base,
        etapa: "manutenção",
        erro: "requisições em andamento não terminaram",
      });
      return;
    }

    // 4–5. backup de segurança e preparo completo do banco restaurado
    let safetyId: number;
    try {
      safetyId = await runner.runHeld("safety", token);
      const staged = openStaged(join(staging, "db", "app.sqlite"));
      try {
        staged.exec("PRAGMA foreign_keys = ON");
        const modules = ctx.platform.modules();
        const migrations = migrationsOf(modules);
        migrate(staged, migrations, ctx.clock);
        // esquema só das migrações: triggers, views e tabelas estranhas saem antes dos ganchos
        const removed = sanitizeSchema(staged, referenceSchema(migrations, ctx.clock));
        if (removed.length)
          ctx.logger.warn("objetos estranhos removidos do banco restaurado", { ...base, removed });
        const current = ctx.db.get();
        const info = { snapshotAt: opened.header.snapshotAt };
        for (const m of modules) m.backup?.onRestore?.(staged, current, info);
        staged.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally {
        staged.close();
      }
    } catch (err) {
      rmSync(staging, { recursive: true, force: true });
      leave();
      ctx.logger.error("restauração abortada no preparo", {
        ...base,
        error: (err as Error)?.stack ?? String(err),
      });
      audit(actor, "error", { ...base, etapa: "preparo", erro: (err as Error).message });
      return;
    }

    // 6. journal `prepared`
    const absent = paths.filter((p) => !existsSync(join(dirs.data, p)));
    const journal = { id: restoreId, stage: "prepared" as const, paths, staging, previous, absent };
    writeJournal(dirs.data, journal);
    hooks.afterStage?.("prepared");

    // 7. troca dos diretórios
    ctx.db.close();
    const movedOut: string[] = [];
    const movedIn: string[] = [];
    try {
      mkdirSync(previous, { recursive: true });
      for (const p of paths) {
        const live = join(dirs.data, p);
        if (existsSync(live)) {
          await renameRetry(live, join(previous, p));
          movedOut.push(p);
        }
        await renameRetry(join(staging, p), live);
        movedIn.push(p);
        hooks.afterStage?.("moved");
      }
    } catch (err) {
      if (err instanceof SimulatedCrash) throw err;
      try {
        for (const p of [...paths].reverse()) {
          const live = join(dirs.data, p);
          if (movedIn.includes(p)) rename(live, join(staging, p));
          if (movedOut.includes(p)) rename(join(previous, p), live);
        }
      } catch (undoErr) {
        // o journal `prepared` continua no disco: a recuperação no boot termina de desfazer
        ctx.logger.error("falha ao desfazer a troca; o serviço vai reiniciar e desfazer no boot", {
          ...base,
          error: String(undoErr),
        });
        process.exitCode = 1;
        setImmediate(() => process.exit(1));
        return;
      }
      removeJournal(dirs.data);
      rmSync(staging, { recursive: true, force: true });
      rmSync(previous, { recursive: true, force: true });
      ctx.db.reopen();
      leave();
      ctx.logger.error("restauração desfeita: não foi possível trocar os arquivos", {
        ...base,
        error: String(err),
      });
      audit(actor, "error", {
        ...base,
        etapa: "troca",
        erro: (err as Error).message,
        backupSeguranca: safetyId,
      });
      return;
    }
    writeJournal(dirs.data, { ...journal, stage: "swapped" });
    hooks.afterStage?.("swapped");

    // 8. reabre, limpa e volta ao ar
    ctx.db.reopen();
    rmSync(previous, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
    removeJournal(dirs.data);
    try {
      await runner.reconcile();
    } catch (err) {
      ctx.logger.warn("reconciliação após restauração falhou", { error: String(err) });
    }
    leave();
    ctx.logger.info("restauração concluída", { ...base, safetyId });
    audit(actor, "success", { ...base, backupSeguranca: safetyId, criadoEm: opened.header.createdAt });
  }

  return {
    /**
     * Limite de senhas de backup erradas (restauração e troca de senha compartilham o contador):
     * 5 em 15 minutos → `429` (com `retryAfterSeconds`) por 15 minutos fixos a partir da 5ª.
     */
    passwordAttempts: {
      check: rateCheck,
      fail: recordFailure,
    },

    /**
     * Passos 1–2, antes do `202`: header, versões, assinatura e senha; depois extração e
     * verificação completas no staging. Senha errada → `400` auditado (sem manutenção nem backup
     * de segurança); 5 erradas em 15 min → `429`; arquivo inválido → `422 invalid_backup`.
     */
    async start(
      id: number,
      req: RestoreRequest,
      actor: RestoreActor,
    ): Promise<{ restoreId: string; done: Promise<void> }> {
      rateCheck();
      const row = repo.get(id);
      if (row?.status !== "completed" || !row.file_name) {
        throw new AppError("not_found", { message: "Backup não encontrado." });
      }
      const fileName = row.file_name;
      if (!existsSync(runner.filePath(fileName))) {
        throw new AppError("not_found", { message: "O arquivo deste backup não existe mais." });
      }
      const token = lock.tryAcquire();
      if (!token) throw busy();
      try {
        const opened = readBackupHeader(runner.filePath(fileName));
        const modules = ctx.platform.modules();
        checkCompatibility(opened.header, {
          schemaVersions: targetVersions(migrationsOf(modules)),
          paths: [...ctx.platform.backupPaths()],
        });
        if (row.signature !== "valid" && !req.acceptUnverified) throw unverified();
        let keys: FileKeys;
        try {
          const keyring = ctx.service<SettingsService>("system").get("backup.keyring").value;
          keys = await unlockBackup(opened, keyring, req.backupPassword);
        } catch (err) {
          if (err instanceof AppError && err.reason === "bad_backup_password") {
            recordFailure();
            audit(actor, "denied", { backup: fileName, motivo: "senha de backup incorreta" });
          }
          throw err;
        }
        const restoreId = `${ctx.clock().getTime().toString(36)}${randomBytes(4).toString("hex")}`;
        const staging = join(dirs.tmp, `restore-${restoreId}`);
        const base = { backup: fileName, restauracao: restoreId };
        await extractAndVerify(opened, keys, req, actor, staging, base);
        const done = run(restoreId, opened, actor, token, staging, base).finally(() => lock.release(token));
        done.catch((err) => {
          if (!(err instanceof SimulatedCrash))
            ctx.logger.error("restauração falhou", { error: String(err) });
        });
        return { restoreId, done };
      } catch (err) {
        lock.release(token);
        throw err;
      }
    },
  };
}
export type Restorer = ReturnType<typeof createRestorer>;
