import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migrate } from "../../../core/db/migrator.ts";
import { m001 } from "./001.ts";

// T042: migração `directory` 001 (data-model.md da 002, módulo `directory`).

const AT = "2026-12-01T10:00:00.000Z";

function freshDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db, [{ module: "directory", migrations: [m001] }]);
  return db;
}

/** Colunas de data-model.md, por tabela. */
const COLUMNS: Record<string, string[]> = {
  directory_categories: ["id", "kind", "name", "position", "version", "created_at", "updated_at"],
  directory_departments: [
    "id",
    "name",
    "acronym",
    "parent_id",
    "category_id",
    "area_id",
    "phone",
    "extension",
    "email",
    "location",
    "hours",
    "manager",
    "position",
    "active",
    "version",
    "created_at",
    "updated_at",
  ],
  directory_systems: [
    "id",
    "name",
    "url",
    "category_id",
    "description",
    "department_id",
    "internal",
    "position",
    "active",
    "version",
    "created_at",
    "updated_at",
  ],
  directory_field_visibility: ["entity", "field", "visibility", "version", "updated_by", "updated_at"],
};

function insertCategory(db: DatabaseSync, kind: string, name: string): number {
  const r = db
    .prepare("INSERT INTO directory_categories (kind, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(kind, name, AT, AT);
  return Number(r.lastInsertRowid);
}

function insertDepartment(db: DatabaseSync, acronym: string, extra: Record<string, unknown> = {}): number {
  const cols = { name: `Depto ${acronym}`, acronym, created_at: AT, updated_at: AT, ...extra };
  const keys = Object.keys(cols);
  const r = db
    .prepare(
      `INSERT INTO directory_departments (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    )
    .run(...(Object.values(cols) as Array<string | number | null>));
  return Number(r.lastInsertRowid);
}

function insertSystem(db: DatabaseSync, name: string, extra: Record<string, unknown> = {}): number {
  const cols = { name, url: "https://exemplo.local", created_at: AT, updated_at: AT, ...extra };
  const keys = Object.keys(cols);
  const r = db
    .prepare(`INSERT INTO directory_systems (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
    .run(...(Object.values(cols) as Array<string | number | null>));
  return Number(r.lastInsertRowid);
}

describe("migração directory 001", () => {
  it("toda coluna de data-model.md existe (PRAGMA table_info)", () => {
    const db = freshDb();
    for (const [table, expected] of Object.entries(COLUMNS)) {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(cols, table).toEqual(expect.arrayContaining(expected));
      expect(cols.length, table).toBe(expected.length);
    }
  });

  it("as tabelas são STRICT", () => {
    const db = freshDb();
    const rows = db
      .prepare("SELECT name, strict FROM pragma_table_list WHERE name LIKE 'directory_%'")
      .all() as Array<{ name: string; strict: number }>;
    expect(rows.map((r) => r.name).sort()).toEqual(Object.keys(COLUMNS).sort());
    for (const r of rows) expect(r.strict, r.name).toBe(1);
  });

  it("semente da visibilidade: tudo public, exceto manager hidden", () => {
    const db = freshDb();
    const rows = db
      .prepare(
        "SELECT entity, field, visibility, version, updated_by FROM directory_field_visibility ORDER BY entity, field",
      )
      .all() as Array<{
      entity: string;
      field: string;
      visibility: string;
      version: number;
      updated_by: null;
    }>;
    const byEntity = (e: string) =>
      rows
        .filter((r) => r.entity === e)
        .map((r) => r.field)
        .sort();
    expect(byEntity("department")).toEqual(
      ["acronym", "parent", "category", "phone", "extension", "email", "location", "hours", "manager"].sort(),
    );
    expect(byEntity("system")).toEqual(["url", "category", "description", "department", "internal"].sort());
    for (const r of rows) {
      expect(r.visibility, `${r.entity}.${r.field}`).toBe(r.field === "manager" ? "hidden" : "public");
      expect(r.version).toBe(1);
      expect(r.updated_by).toBeNull();
    }
  });

  it("visibilidade recusa valor, entidade ou campo fora da lista", () => {
    const db = freshDb();
    expect(() =>
      db
        .prepare(
          "UPDATE directory_field_visibility SET visibility = 'secreto' WHERE entity = 'system' AND field = 'url'",
        )
        .run(),
    ).toThrow(/CHECK/);
    db.prepare(
      "UPDATE directory_field_visibility SET visibility = 'login' WHERE entity = 'system' AND field = 'url'",
    ).run();
    const ins = db.prepare(
      "INSERT INTO directory_field_visibility (entity, field, visibility, updated_at) VALUES (?, ?, 'public', ?)",
    );
    expect(() => ins.run("department", "name", AT)).toThrow(/CHECK/);
    expect(() => ins.run("system", "manager", AT)).toThrow(/CHECK/);
    expect(() => ins.run("pessoa", "url", AT)).toThrow(/CHECK/);
    // PK (entity, field): a mesma linha não entra duas vezes
    expect(() => ins.run("system", "url", AT)).toThrow(/UNIQUE|PRIMARY KEY/);
  });

  it("departamento não pode ser superior de si mesmo", () => {
    const db = freshDb();
    const dep = insertDepartment(db, "SELF");
    expect(() => db.prepare("UPDATE directory_departments SET parent_id = id WHERE id = ?").run(dep)).toThrow(
      /CHECK/,
    );
  });

  it("campos 0/1 (active, internal) recusam outro valor", () => {
    const db = freshDb();
    const dep = insertDepartment(db, "TI");
    expect(
      db.prepare("SELECT active, position, version FROM directory_departments WHERE id = ?").get(dep),
    ).toEqual({ active: 1, position: 0, version: 1 });
    db.prepare("UPDATE directory_departments SET active = 0 WHERE id = ?").run(dep);
    expect(() => db.prepare("UPDATE directory_departments SET active = 2 WHERE id = ?").run(dep)).toThrow(
      /CHECK/,
    );
    expect(() => db.prepare("UPDATE directory_departments SET active = -1 WHERE id = ?").run(dep)).toThrow(
      /CHECK/,
    );

    const sys = insertSystem(db, "Webmail", { internal: 0 });
    db.prepare("UPDATE directory_systems SET internal = 1, active = 0 WHERE id = ?").run(sys);
    expect(() => db.prepare("UPDATE directory_systems SET internal = 2 WHERE id = ?").run(sys)).toThrow(
      /CHECK/,
    );
    expect(() => db.prepare("UPDATE directory_systems SET active = 5 WHERE id = ?").run(sys)).toThrow(
      /CHECK/,
    );
    // STRICT: texto não entra numa coluna INTEGER
    expect(() => db.prepare("UPDATE directory_systems SET internal = 'sim' WHERE id = ?").run(sys)).toThrow();
  });

  it("unicidades sem diferenciar maiúsculas: sigla, nome do sistema e nome da categoria por tipo", () => {
    const db = freshDb();
    insertDepartment(db, "RH");
    expect(() => insertDepartment(db, "rh")).toThrow(/UNIQUE/);
    insertSystem(db, "Portal");
    expect(() => insertSystem(db, "PORTAL")).toThrow(/UNIQUE/);
    insertCategory(db, "department", "Administrativo");
    expect(() => insertCategory(db, "department", "administrativo")).toThrow(/UNIQUE/);
    // o mesmo nome em outro tipo é permitido
    insertCategory(db, "system", "Administrativo");
  });

  it("CHECK de tipo, tamanhos, posição e URL", () => {
    const db = freshDb();
    expect(() => insertCategory(db, "pessoa", "X")).toThrow(/CHECK/);
    expect(() => insertCategory(db, "system", "")).toThrow(/CHECK/);
    expect(() => insertCategory(db, "system", "x".repeat(81))).toThrow(/CHECK/);
    expect(() => insertDepartment(db, "x".repeat(21))).toThrow(/CHECK/);
    expect(() => insertDepartment(db, "A1", { phone: "1".repeat(41) })).toThrow(/CHECK/);
    expect(() => insertDepartment(db, "A2", { manager: "" })).toThrow(/CHECK/);
    expect(() => insertDepartment(db, "A3", { position: 10000 })).toThrow(/CHECK/);
    expect(() => insertSystem(db, "S1", { url: "javascript:alert(1)" })).toThrow(/CHECK/);
    expect(() => insertSystem(db, "S2", { url: `https://${"a".repeat(2048)}` })).toThrow(/CHECK/);
    expect(() => insertSystem(db, "S3", { description: "d".repeat(501) })).toThrow(/CHECK/);
    insertSystem(db, "S4", { url: "HTTP://intranet.local/x" });
  });

  it("chaves estrangeiras: SET NULL no pai e no departamento, RESTRICT na categoria", () => {
    const db = freshDb();
    const catDep = insertCategory(db, "department", "Diretorias");
    const catSys = insertCategory(db, "system", "Internos");
    const parent = insertDepartment(db, "DIR", { category_id: catDep });
    const child = insertDepartment(db, "DIR-TI", { parent_id: parent });
    const sys = insertSystem(db, "ERP", { category_id: catSys, department_id: child });

    expect(() => db.prepare("DELETE FROM directory_categories WHERE id = ?").run(catDep)).toThrow(
      /FOREIGN KEY/,
    );
    expect(() => db.prepare("DELETE FROM directory_categories WHERE id = ?").run(catSys)).toThrow(
      /FOREIGN KEY/,
    );

    db.prepare("DELETE FROM directory_departments WHERE id = ?").run(parent);
    expect(db.prepare("SELECT parent_id FROM directory_departments WHERE id = ?").get(child)).toEqual({
      parent_id: null,
    });
    db.prepare("DELETE FROM directory_departments WHERE id = ?").run(child);
    expect(db.prepare("SELECT department_id FROM directory_systems WHERE id = ?").get(sys)).toEqual({
      department_id: null,
    });
    expect(() => insertDepartment(db, "X", { category_id: 999 })).toThrow(/FOREIGN KEY/);
  });
});
