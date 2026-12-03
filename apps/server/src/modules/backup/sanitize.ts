import { DatabaseSync } from "node:sqlite";
import { type ModuleMigrations, migrate } from "../../core/db/migrator.ts";
import { AppError } from "../../core/http/errors.ts";

/**
 * Higiene do banco restaurado (revisão T097, F1). Um backup, principalmente um não verificado,
 * pode trazer no esquema triggers, views ou índices que não vêm das nossas migrações (ex.: um
 * trigger que troca o keyring copiado pelo gancho, ou que descarta eventos de auditoria). Depois
 * de migrar, o esquema do banco restaurado é comparado com o de um banco criado do zero pelas
 * mesmas migrações:
 * - trigger, view ou índice desconhecido, ou com SQL diferente, é removido (e o oficial recriado);
 * - tabela desconhecida é removida;
 * - `integrity_check` precisa dar "ok".
 * Os ganchos `onRestore` rodam só depois disso.
 */

interface SchemaItem {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
}

const invalid = (message = "O arquivo não é um backup válido ou foi alterado.") =>
  new AppError("unprocessable", { reason: "invalid_backup", message });

function objects(db: DatabaseSync): SchemaItem[] {
  return db
    .prepare(
      `SELECT type, name, tbl_name, sql FROM sqlite_schema
       WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`,
    )
    .all() as unknown as SchemaItem[];
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const norm = (sql: string | null) => (sql ?? "").replace(/\s+/g, " ").trim();

/** Banco com a estrutura que as migrações atuais produzem a partir do zero. */
export function referenceSchema(modules: ModuleMigrations[], clock: () => Date): Map<string, SchemaItem> {
  const ref = new DatabaseSync(":memory:");
  try {
    migrate(ref, modules, clock);
    return new Map(objects(ref).map((o) => [o.name, o]));
  } finally {
    ref.close();
  }
}

/** Abre o banco restaurado em modo defensivo e confere a integridade antes de qualquer escrita. */
export function openStaged(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.enableDefensive(true);
  db.exec("PRAGMA trusted_schema = OFF");
  const check = db.prepare("PRAGMA integrity_check").all() as Array<{ integrity_check: string }>;
  if (check.length !== 1 || check[0]?.integrity_check !== "ok") {
    db.close();
    throw invalid("O banco de dados do backup está corrompido.");
  }
  return db;
}

/** Remove do banco restaurado o que não vem das migrações; recria o oficial que faltar. */
export function sanitizeSchema(staged: DatabaseSync, reference: Map<string, SchemaItem>): string[] {
  const removed: string[] = [];
  const current = objects(staged);
  // views e triggers primeiro (dependem de tabelas), índices depois, tabelas por último
  const order = ["trigger", "view", "index", "table"];
  current.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  for (const o of current) {
    const ref = reference.get(o.name);
    if (o.type === "table") {
      if (ref?.type !== "table") {
        staged.exec(`DROP TABLE IF EXISTS ${quote(o.name)}`);
        removed.push(`table:${o.name}`);
      }
      continue;
    }
    if (!ref || ref.type !== o.type || norm(ref.sql) !== norm(o.sql)) {
      staged.exec(`DROP ${o.type.toUpperCase()} IF EXISTS ${quote(o.name)}`);
      removed.push(`${o.type}:${o.name}`);
    }
  }
  const present = new Set(objects(staged).map((o) => o.name));
  for (const ref of reference.values()) {
    if (ref.type === "table" || present.has(ref.name) || !ref.sql) continue;
    staged.exec(ref.sql);
  }
  // as tabelas oficiais precisam existir depois da migração
  for (const ref of reference.values()) {
    if (ref.type === "table" && !present.has(ref.name)) throw invalid();
  }
  return removed;
}
