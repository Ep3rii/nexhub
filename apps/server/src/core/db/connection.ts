import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

export interface OpenOptions {
  /** Caminho do arquivo, ou ":memory:" */
  path: string;
  readOnly?: boolean;
}

/** Abre uma conexão com os pragmas do projeto (research R2). */
export function openDatabase({ path, readOnly = false }: OpenOptions): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, {
    readOnly,
    enableForeignKeyConstraints: true,
    timeout: 5000,
    defensive: true,
  });
  if (!readOnly && path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

/**
 * Acesso ao banco que pode ser fechado e reaberto (restauração de backup).
 * Módulos chamam `get()` a cada uso e nunca guardam a conexão (module-contract).
 */
export class DbHandle {
  #db: DatabaseSync | null;
  #generation = 0;
  private readonly options: OpenOptions;

  constructor(options: OpenOptions) {
    this.options = options;
    this.#db = openDatabase(options);
  }

  get path(): string {
    return this.options.path;
  }

  get isOpen(): boolean {
    return this.#db !== null;
  }

  /** Incrementa a cada reabertura; útil para caches que dependem da conexão. */
  get generation(): number {
    return this.#generation;
  }

  get(): DatabaseSync {
    if (!this.#db) throw new DbClosedError();
    return this.#db;
  }

  /** Grava o WAL no arquivo principal e fecha. Chamadas a `get()` falham até `reopen()`. */
  close(): void {
    if (!this.#db) return;
    try {
      this.#db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.#db.close();
      this.#db = null;
    }
  }

  reopen(): void {
    if (this.#db) this.close();
    this.#db = openDatabase(this.options);
    this.#generation++;
  }
}

export class DbClosedError extends Error {
  constructor() {
    super("Banco de dados indisponível (restauração em andamento)");
    this.name = "DbClosedError";
  }
}

let savepointSeq = 0;

/**
 * Executa `fn` numa transação `BEGIN IMMEDIATE`. Chamadas aninhadas usam SAVEPOINT.
 * `fn` deve ser síncrona (a API do node:sqlite é síncrona).
 */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) {
    const name = `sp_${++savepointSeq}`;
    db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      db.exec(`RELEASE ${name}`);
      return result;
    } catch (err) {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
      throw err;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error("transaction(): a função deve ser síncrona");
    db.exec("COMMIT");
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}

export function nowIso(clock: () => Date = () => new Date()): string {
  return clock().toISOString();
}
