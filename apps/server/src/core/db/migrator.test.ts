import { describe, expect, it } from "vitest";
import { openDatabase } from "./connection.ts";
import { migrate, schemaVersions, targetVersions } from "./migrator.ts";

const mods = () => [
  {
    module: "alpha",
    migrations: [
      {
        version: 2,
        up: (db: import("node:sqlite").DatabaseSync) => db.exec("ALTER TABLE alpha_t ADD y INTEGER"),
      },
      {
        version: 1,
        up: (db: import("node:sqlite").DatabaseSync) => db.exec("CREATE TABLE alpha_t (x INTEGER)"),
      },
    ],
  },
  {
    module: "beta",
    migrations: [
      {
        version: 1,
        up: (db: import("node:sqlite").DatabaseSync) => db.exec("CREATE TABLE beta_t (x INTEGER)"),
      },
    ],
  },
];

describe("migrator", () => {
  it("aplica em ordem e é idempotente", () => {
    const db = openDatabase({ path: ":memory:" });
    const first = migrate(db, mods());
    expect(first).toEqual([
      { module: "alpha", version: 1 },
      { module: "alpha", version: 2 },
      { module: "beta", version: 1 },
    ]);
    expect(migrate(db, mods())).toEqual([]);
    expect(schemaVersions(db)).toEqual({ alpha: 2, beta: 1 });
    expect(targetVersions(mods())).toEqual({ alpha: 2, beta: 1 });
  });

  it("desfaz a migração que falha sem registrá-la", () => {
    const db = openDatabase({ path: ":memory:" });
    expect(() =>
      migrate(db, [
        {
          module: "gama",
          migrations: [
            {
              version: 1,
              up: (d) => {
                d.exec("CREATE TABLE gama_t (x INTEGER)");
                throw new Error("quebrou");
              },
            },
          ],
        },
      ]),
    ).toThrow("quebrou");
    expect(schemaVersions(db)).toEqual({});
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'gama_t'").get()).toBeUndefined();
  });

  it("recusa versões não sequenciais e banco mais novo que o código", () => {
    const db = openDatabase({ path: ":memory:" });
    expect(() => migrate(db, [{ module: "x", migrations: [{ version: 2, up: () => {} }] }])).toThrow(
      /sequenciais/,
    );
    migrate(db, mods());
    expect(() => migrate(db, [{ module: "alpha", migrations: [{ version: 1, up: () => {} }] }])).toThrow(
      /mais nova/,
    );
  });
});
