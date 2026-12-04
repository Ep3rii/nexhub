import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { backup as sqliteBackup } from "node:sqlite";
import type { BackupKind } from "@nexhub/shared";
import { signingKeyFromSeed } from "../../core/crypto/backup-keyring.ts";
import { schemaVersions } from "../../core/db/migrator.ts";
import { journalPath } from "../../core/db/restore-journal.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import { APP_VERSION } from "../../core/version.ts";
import type { SettingsService } from "../service-contracts.ts";
import {
  isBackupFileName,
  kindFromFileName,
  newFileName,
  readBackupHeader,
  type Source,
  signatureStatus,
  writeBackup,
} from "./format.ts";
import type { BackupRepo } from "./repo.ts";

/**
 * Runner de backup (T090, FR-040/041/045):
 * - uma operação por vez: trava em memória (reentrante para a restauração, que gera o backup
 *   `safety` sob a própria trava) + linha `running` única no banco;
 * - snapshot online do banco (`sqlite.backup()`), sem parar o site;
 * - grava em `data/tmp/<nome>.partial` e só renomeia para `data/backups/` no fim;
 * - cifra só com a chave pública (sem senha) e assina com a chave desta instalação.
 */

/** Trava de exclusão mútua (FR-045). O dono recebe um token e pode reentrar com ele. */
export class BackupLock {
  #token: symbol | null = null;

  get busy(): boolean {
    return this.#token !== null;
  }

  tryAcquire(): symbol | null {
    if (this.#token) return null;
    this.#token = Symbol("backup-lock");
    return this.#token;
  }

  holds(token: symbol | undefined): boolean {
    return token !== undefined && this.#token === token;
  }

  release(token: symbol): void {
    if (this.#token === token) this.#token = null;
  }
}

export const busy = () =>
  new AppError("conflict", {
    reason: "busy",
    message: "Já há um backup ou uma restauração em andamento. Aguarde terminar.",
  });

export interface BackupDirs {
  data: string;
  backups: string;
  tmp: string;
}

export function backupDirs(dataDir: string): BackupDirs {
  return { data: dataDir, backups: join(dataDir, "backups"), tmp: join(dataDir, "tmp") };
}

export function createRunner(ctx: CoreContext, repo: BackupRepo, lock: BackupLock) {
  const dirs = backupDirs(ctx.config.dataDir);
  const settings = () => ctx.service<SettingsService>("system");
  const signingKey = signingKeyFromSeed(ctx.config.backupSigningSeed);
  const now = () => ctx.clock().toISOString();

  function sourcesFor(snapshotDir: string): { sources: Source[]; paths: string[] } {
    const paths = [...ctx.platform.backupPaths()];
    return {
      paths,
      sources: paths.map((p) => ({
        archivePath: p,
        absolute: p === "db" ? snapshotDir : join(dirs.data, p),
      })),
    };
  }

  /** Gera o arquivo; a linha `running` já existe e a trava já está com quem chama. */
  async function produce(id: number, kind: BackupKind): Promise<void> {
    const startedAt = ctx.clock();
    const fileName = newFileName(kind, startedAt);
    const work = join(dirs.tmp, `snapshot-${id}-${randomBytes(4).toString("hex")}`);
    const partial = join(dirs.tmp, `${fileName}.partial`);
    try {
      mkdirSync(dirs.backups, { recursive: true });
      mkdirSync(join(work, "db"), { recursive: true });
      const conn = ctx.db.get();
      const versions = schemaVersions(conn);
      await sqliteBackup(conn, join(work, "db", "app.sqlite"));
      const snapshotAt = ctx.clock().toISOString();
      const { sources, paths } = sourcesFor(join(work, "db"));
      const result = await writeBackup({
        target: partial,
        header: {
          appVersion: APP_VERSION,
          createdAt: startedAt.toISOString(),
          snapshotAt,
          originKind: kind,
          schemaVersions: versions,
          paths,
        },
        keyring: settings().get("backup.keyring").value,
        signingKey,
        sources,
      });
      if (result.skipped.length > 0) {
        ctx.logger.warn("backup ignorou itens que não são arquivos nem pastas", {
          id,
          itens: result.skipped.slice(0, 20),
        });
      }
      renameSync(partial, join(dirs.backups, fileName));
      repo.complete(id, {
        fileName,
        size: result.size,
        sha256: result.sha256,
        schemaVersions: versions,
        finishedAt: now(),
      });
      ctx.logger.info("backup concluído", { id, kind, fileName, bytes: result.size });
    } catch (err) {
      rmSync(partial, { force: true });
      const detail = (err as Error)?.stack ?? String(err);
      ctx.logger.error("backup falhou", { id, kind, error: detail });
      repo.fail(id, (err as Error)?.message ?? String(err), now());
      throw err;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  function begin(kind: BackupKind, createdBy: number | null): number {
    const id = repo.insertRunning({ kind, appVersion: APP_VERSION, startedAt: now(), createdBy });
    if (id === null) throw busy();
    return id;
  }

  /** Conferência em segundo plano das assinaturas da última reconciliação (testes aguardam). */
  let verified: Promise<void> = Promise.resolve();

  return {
    dirs,
    signingKey,
    get verified() {
      return verified;
    },

    /**
     * Inicia um backup em segundo plano (rota e agendamento): devolve o id na hora; a promessa
     * termina com o backup. Ocupado → `409 busy`.
     */
    start(kind: BackupKind, createdBy: number | null): { id: number; done: Promise<void> } {
      const token = lock.tryAcquire();
      if (!token) throw busy();
      let id: number;
      try {
        id = begin(kind, createdBy);
      } catch (err) {
        lock.release(token);
        throw err;
      }
      const done = produce(id, kind).finally(() => lock.release(token));
      done.catch(() => {}); // a falha já foi registrada na linha e no log
      return { id, done };
    },

    /** Backup sob uma trava que quem chama já tem (restauração → `safety`). */
    async runHeld(kind: BackupKind, token: symbol): Promise<number> {
      if (!lock.holds(token)) throw new Error("runHeld sem a trava");
      const id = begin(kind, null);
      await produce(id, kind);
      return id;
    },

    /** Caminho absoluto do arquivo de uma linha concluída (sempre dentro de data/backups). */
    filePath(fileName: string): string {
      if (!isBackupFileName(fileName)) throw new Error("Nome de backup inválido");
      return join(dirs.backups, fileName);
    },

    /**
     * Reconciliação (boot e após restauração, data-model.md `backup_runs.status`): `running`
     * vira `failed`; `.partial` some; arquivo sem linha ganha linha (kind do nome); linha
     * `completed` sem arquivo é removida; `failed` fica (sustenta o alerta FR-046).
     */
    async reconcile(): Promise<void> {
      const at = now();
      const orphans = repo.failRunning(at);
      if (orphans) ctx.logger.warn("backups interrompidos marcados como falha", { quantidade: orphans });
      if (existsSync(dirs.tmp)) {
        for (const name of readdirSync(dirs.tmp)) {
          // `restore-*`: área de uma restauração que caiu antes do journal (o boot já tratou o journal)
          const staleRestore = name.startsWith("restore-") && !existsSync(journalPath(dirs.data));
          if (
            name.endsWith(".partial") ||
            name.startsWith("snapshot-") ||
            name.startsWith("upload-") ||
            staleRestore
          ) {
            rmSync(join(dirs.tmp, name), { recursive: true, force: true });
          }
        }
      }
      mkdirSync(dirs.backups, { recursive: true });
      const onDisk = new Set(readdirSync(dirs.backups).filter(isBackupFileName));
      for (const row of repo.list()) {
        if (row.status === "completed" && row.file_name && !onDisk.has(row.file_name)) {
          repo.remove(row.id);
          ctx.logger.warn("backup sem arquivo removido da lista", { id: row.id, fileName: row.file_name });
        }
        if (row.file_name) onDisk.delete(row.file_name);
      }
      // arquivos sem linha entram como "não verificado" na hora; a assinatura (que lê o arquivo
      // inteiro) é conferida em segundo plano, sem atrasar a inicialização
      const toVerify: Array<{ id: number; opened: ReturnType<typeof readBackupHeader> }> = [];
      for (const name of onDisk) {
        const path = join(dirs.backups, name);
        try {
          const opened = readBackupHeader(path);
          const id = repo.insertCompleted({
            kind: kindFromFileName(name) as BackupKind,
            fileName: name,
            size: statSync(path).size,
            sha256: null,
            appVersion: opened.header.appVersion,
            schemaVersions: opened.header.schemaVersions,
            signature: "unverified",
            startedAt: opened.header.createdAt,
            finishedAt: at,
            createdBy: null,
          });
          toVerify.push({ id, opened });
          ctx.logger.info("backup encontrado no disco adicionado à lista", { fileName: name });
        } catch (err) {
          ctx.logger.warn("arquivo em data/backups não é um backup válido; ignorado", {
            fileName: name,
            error: (err as Error).message,
          });
        }
      }
      if (toVerify.length) {
        verified = (async () => {
          for (const { id, opened } of toVerify) {
            try {
              if ((await signatureStatus(opened, signingKey.publicRaw)) === "valid")
                repo.setSignature(id, "valid");
            } catch (err) {
              ctx.logger.warn("não foi possível conferir a assinatura do backup", { id, error: String(err) });
            }
          }
        })();
      }
    },
  };
}
export type BackupRunner = ReturnType<typeof createRunner>;
