import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./connection.ts";

export interface Migration {
  /** Sequencial por módulo, começando em 1. */
  version: number;
  up(db: DatabaseSync): void;
}

export interface ModuleMigrations {
  module: string;
  migrations: Migration[];
}

const CREATE = `CREATE TABLE IF NOT EXISTS system_migrations (
  module TEXT NOT NULL,
  version INTEGER NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (module, version)
) STRICT`;

/** Versão atual de cada módulo (data-model `system_migrations`). */
export function schemaVersions(db: DatabaseSync): Record<string, number> {
  db.exec(CREATE);
  const rows = db
    .prepare("SELECT module, MAX(version) AS v FROM system_migrations GROUP BY module")
    .all() as Array<{ module: string; v: number }>;
  return Object.fromEntries(rows.map((r) => [r.module, r.v]));
}

/** Última versão declarada por módulo (o que o código espera). */
export function targetVersions(modules: ModuleMigrations[]): Record<string, number> {
  return Object.fromEntries(
    modules.map((m) => [m.module, m.migrations.reduce((max, x) => Math.max(max, x.version), 0)]),
  );
}

/**
 * Aplica, na ordem dos módulos, as migrações ainda não aplicadas. Cada migração roda na
 * própria transação junto com o registro em `system_migrations` (idempotente).
 */
export function migrate(
  db: DatabaseSync,
  modules: ModuleMigrations[],
  now: () => Date = () => new Date(),
): Array<{ module: string; version: number }> {
  db.exec(CREATE);
  const applied: Array<{ module: string; version: number }> = [];
  const current = schemaVersions(db);
  for (const mod of modules) {
    const sorted = [...mod.migrations].sort((a, b) => a.version - b.version);
    sorted.forEach((m, i) => {
      if (m.version !== i + 1) {
        throw new Error(`Migrações de "${mod.module}" devem ser sequenciais a partir de 1`);
      }
    });
    const have = current[mod.module] ?? 0;
    const target = sorted.length;
    if (have > target) {
      throw new Error(`O banco tem "${mod.module}" na versão ${have}, mais nova que a do código (${target})`);
    }
    for (const m of sorted) {
      if (m.version <= have) continue;
      transaction(db, () => {
        m.up(db);
        db.prepare("INSERT INTO system_migrations (module, version, applied_at) VALUES (?, ?, ?)").run(
          mod.module,
          m.version,
          now().toISOString(),
        );
      });
      applied.push({ module: mod.module, version: m.version });
    }
  }
  return applied;
}
