import type { Migration } from "../../../core/db/migrator.ts";

/**
 * data-model.md `backup_runs`. O índice parcial único garante no máximo uma linha `running`
 * (FR-045, junto com a trava em memória). `started_at` guarda o `createdAt` do header: é a data
 * usada na retenção.
 */
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE backup_runs (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('scheduled', 'manual', 'safety', 'uploaded')),
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
      file_name TEXT UNIQUE,
      size_bytes INTEGER,
      app_version TEXT NOT NULL,
      schema_versions TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(schema_versions)),
      sha256 TEXT,
      signature TEXT NOT NULL DEFAULT 'unverified' CHECK (signature IN ('valid', 'unverified')),
      error TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      created_by INTEGER
    ) STRICT`);
    db.exec("CREATE UNIQUE INDEX backup_runs_one_running ON backup_runs (status) WHERE status = 'running'");
    db.exec("CREATE INDEX backup_runs_kind_started ON backup_runs (kind, started_at)");
  },
};
