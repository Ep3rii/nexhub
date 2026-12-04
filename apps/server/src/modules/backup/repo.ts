import type { DatabaseSync } from "node:sqlite";
import type { BackupKind, BackupRun } from "@nexhub/shared";
import type { DbHandle } from "../../core/db/connection.ts";

/** Acesso a `backup_runs` (data-model.md). */

export interface RunRow {
  id: number;
  kind: BackupKind;
  status: "running" | "completed" | "failed";
  file_name: string | null;
  size_bytes: number | null;
  app_version: string;
  schema_versions: string;
  sha256: string | null;
  signature: "valid" | "unverified";
  error: string | null;
  started_at: string;
  finished_at: string | null;
  created_by: number | null;
}

/** Mensagem amigável na tela; o detalhe técnico fica no log e na linha (FR-052). */
export function toRunDto(r: RunRow): BackupRun {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    fileName: r.file_name,
    sizeBytes: r.size_bytes,
    appVersion: r.app_version,
    signature: r.signature,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    error: r.status === "failed" ? `O backup falhou (registro ${r.id}). Detalhes no log do servidor.` : null,
  };
}

const COLUMNS =
  "id, kind, status, file_name, size_bytes, app_version, schema_versions, sha256, signature, error, started_at, finished_at, created_by";

export function createBackupRepo(db: DbHandle) {
  const conn = () => db.get();
  return {
    list(): RunRow[] {
      return conn()
        .prepare(`SELECT ${COLUMNS} FROM backup_runs ORDER BY started_at DESC, id DESC`)
        .all() as unknown as RunRow[];
    },
    get(id: number): RunRow | undefined {
      return conn().prepare(`SELECT ${COLUMNS} FROM backup_runs WHERE id = ?`).get(id) as RunRow | undefined;
    },
    byFileName(name: string): RunRow | undefined {
      return conn().prepare(`SELECT ${COLUMNS} FROM backup_runs WHERE file_name = ?`).get(name) as
        | RunRow
        | undefined;
    },
    /** `null` se já existe uma linha `running` (índice parcial único). */
    insertRunning(row: {
      kind: BackupKind;
      appVersion: string;
      startedAt: string;
      createdBy: number | null;
    }): number | null {
      try {
        const r = conn()
          .prepare(
            "INSERT INTO backup_runs (kind, status, app_version, started_at, created_by) VALUES (?, 'running', ?, ?, ?)",
          )
          .run(row.kind, row.appVersion, row.startedAt, row.createdBy);
        return Number(r.lastInsertRowid);
      } catch (e) {
        if (String(e).includes("UNIQUE")) return null;
        throw e;
      }
    },
    complete(
      id: number,
      v: {
        fileName: string;
        size: number;
        sha256: string;
        schemaVersions: Record<string, number>;
        finishedAt: string;
      },
    ): void {
      conn()
        .prepare(
          `UPDATE backup_runs SET status = 'completed', file_name = ?, size_bytes = ?, sha256 = ?,
           schema_versions = ?, signature = 'valid', finished_at = ?, error = NULL WHERE id = ?`,
        )
        .run(v.fileName, v.size, v.sha256, JSON.stringify(v.schemaVersions), v.finishedAt, id);
    },
    fail(id: number, error: string, finishedAt: string): void {
      conn()
        .prepare("UPDATE backup_runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?")
        .run(error.slice(0, 2000), finishedAt, id);
    },
    /** Arquivo encontrado sem linha (reconciliação) ou recebido por upload. */
    insertCompleted(row: {
      kind: BackupKind;
      fileName: string;
      size: number;
      sha256: string | null;
      appVersion: string;
      schemaVersions: Record<string, number>;
      signature: "valid" | "unverified";
      startedAt: string;
      finishedAt: string;
      createdBy: number | null;
    }): number {
      const r = conn()
        .prepare(
          `INSERT INTO backup_runs (kind, status, file_name, size_bytes, sha256, app_version, schema_versions,
             signature, started_at, finished_at, created_by)
           VALUES (?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          row.kind,
          row.fileName,
          row.size,
          row.sha256,
          row.appVersion,
          JSON.stringify(row.schemaVersions),
          row.signature,
          row.startedAt,
          row.finishedAt,
          row.createdBy,
        );
      return Number(r.lastInsertRowid);
    },
    setSignature(id: number, signature: "valid" | "unverified"): void {
      conn().prepare("UPDATE backup_runs SET signature = ? WHERE id = ?").run(signature, id);
    },
    remove(id: number): void {
      conn().prepare("DELETE FROM backup_runs WHERE id = ?").run(id);
    },
    /** Reconciliação: `running` órfão vira `failed`. */
    failRunning(finishedAt: string): number {
      const r = conn()
        .prepare(
          "UPDATE backup_runs SET status = 'failed', error = 'interrompido', finished_at = ? WHERE status = 'running'",
        )
        .run(finishedAt);
      return Number(r.changes);
    },
    /** Agendados concluídos mais antigos que o limite (retenção, FR-041). */
    scheduledOlderThan(cutoffIso: string): RunRow[] {
      return conn()
        .prepare(
          `SELECT ${COLUMNS} FROM backup_runs WHERE kind = 'scheduled' AND status = 'completed' AND started_at < ?`,
        )
        .all(cutoffIso) as unknown as RunRow[];
    },
    lastScheduled(): RunRow | undefined {
      return conn()
        .prepare(
          `SELECT ${COLUMNS} FROM backup_runs WHERE kind = 'scheduled' AND status != 'running'
           ORDER BY started_at DESC, id DESC LIMIT 1`,
        )
        .get() as RunRow | undefined;
    },
    lastSuccessAt(): string | null {
      const r = conn()
        .prepare(
          "SELECT MAX(finished_at) AS at FROM backup_runs WHERE status = 'completed' AND kind != 'uploaded'",
        )
        .get() as { at: string | null };
      return r.at;
    },
    /** Data da instalação (primeira migração aplicada). */
    installedAt(): string | null {
      const r = conn().prepare("SELECT MIN(applied_at) AS at FROM system_migrations").get() as {
        at: string | null;
      };
      return r.at;
    },
  };
}
export type BackupRepo = ReturnType<typeof createBackupRepo>;

/** Gancho `onRestore` do módulo: o histórico de backups (e as falhas) sobrevive à restauração. */
export function backupOnRestore(staged: DatabaseSync, current: DatabaseSync): void {
  const rows = current.prepare(`SELECT ${COLUMNS} FROM backup_runs`).all() as unknown as RunRow[];
  staged.exec("DELETE FROM backup_runs");
  const insert = staged.prepare(
    `INSERT INTO backup_runs (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    insert.run(
      r.id,
      r.kind,
      r.status,
      r.file_name,
      r.size_bytes,
      r.app_version,
      r.schema_versions,
      r.sha256,
      r.signature,
      r.error,
      r.started_at,
      r.finished_at,
      r.created_by,
    );
  }
}
