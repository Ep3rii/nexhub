import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DbClosedError, DbHandle, transaction } from "./connection.ts";

function tempHandle() {
  const dir = mkdtempSync(join(tmpdir(), "nexhub-db-"));
  return new DbHandle({ path: join(dir, "db", "app.sqlite") });
}

describe("DbHandle", () => {
  it("abre em WAL com chaves estrangeiras", () => {
    const h = tempHandle();
    const db = h.get();
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    h.close();
  });

  it("após reopen, get() devolve a nova conexão e a antiga recusa uso", () => {
    const h = tempHandle();
    const old = h.get();
    old.exec("CREATE TABLE t (x INTEGER)");
    old.exec("INSERT INTO t VALUES (1)");
    h.close();
    expect(() => h.get()).toThrow(DbClosedError);
    expect(h.isOpen).toBe(false);
    h.reopen();
    const fresh = h.get();
    expect(fresh === old).toBe(false);
    expect(() => old.prepare("SELECT 1")).toThrow();
    expect(fresh.prepare("SELECT x FROM t").get()).toEqual({ x: 1 });
    expect(h.generation).toBe(1);
    h.close();
  });
});

describe("transaction", () => {
  it("confirma, desfaz em erro e aninha com savepoint", () => {
    const h = tempHandle();
    const db = h.get();
    db.exec("CREATE TABLE t (x INTEGER)");
    transaction(db, () => db.exec("INSERT INTO t VALUES (1)"));
    expect(() =>
      transaction(db, () => {
        db.exec("INSERT INTO t VALUES (2)");
        throw new Error("falha");
      }),
    ).toThrow("falha");
    transaction(db, () => {
      db.exec("INSERT INTO t VALUES (3)");
      expect(() =>
        transaction(db, () => {
          db.exec("INSERT INTO t VALUES (4)");
          throw new Error("interna");
        }),
      ).toThrow("interna");
    });
    const rows = db.prepare("SELECT x FROM t ORDER BY x").all();
    expect(rows).toEqual([{ x: 1 }, { x: 3 }]);
    expect(db.isTransaction).toBe(false);
    h.close();
  });
});
