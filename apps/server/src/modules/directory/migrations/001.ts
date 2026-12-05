import type { Migration } from "../../../core/db/migrator.ts";

/** Campo 0/1. */
const bool = (col: string, def: 0 | 1) => `${col} INTEGER NOT NULL DEFAULT ${def} CHECK (${col} IN (0, 1))`;

/** Texto opcional com tamanho máximo. */
const optText = (col: string, max: number) =>
  `${col} TEXT CHECK (${col} IS NULL OR length(${col}) BETWEEN 1 AND ${max})`;

/** Campos configuráveis da visibilidade (data-model.md, FR-030); o nome é sempre público. */
const FIELDS: Record<"department" | "system", readonly string[]> = {
  department: [
    "acronym",
    "parent",
    "category",
    "phone",
    "extension",
    "email",
    "location",
    "hours",
    "manager",
  ],
  system: ["url", "category", "description", "department", "internal"],
};

/**
 * Migração `directory` 001 (data-model.md da 002, módulo `directory`): categorias,
 * departamentos, sistemas e visibilidade dos campos.
 *
 * - Tabelas `STRICT`; chaves estrangeiras só entre tabelas do próprio módulo. A área de
 *   permissão é valor simples, sem FK (Constituição III).
 * - Os formatos (telefone, ramal, e-mail, sigla, URL), o tipo da categoria e os ciclos de
 *   departamento são conferidos no serviço, que responde com o `reason` certo; aqui ficam só
 *   os limites e as unicidades, como última barreira.
 * - A visibilidade já nasce preenchida: tudo `public`, exceto `manager`, que começa `hidden`.
 */
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE directory_categories (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('department', 'system')),
      name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
      position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT`);
    db.exec(
      "CREATE UNIQUE INDEX directory_categories_kind_name ON directory_categories (kind, name COLLATE NOCASE)",
    );
    db.exec("CREATE INDEX directory_categories_kind_position ON directory_categories (kind, position)");

    db.exec(`CREATE TABLE directory_departments (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
      acronym TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(acronym)) BETWEEN 1 AND 20),
      parent_id INTEGER REFERENCES directory_departments (id) ON DELETE SET NULL,
      category_id INTEGER REFERENCES directory_categories (id) ON DELETE RESTRICT,
      area_id INTEGER,
      ${optText("phone", 40)},
      ${optText("extension", 20)},
      ${optText("email", 254)},
      ${optText("location", 200)},
      ${optText("hours", 200)},
      ${optText("manager", 120)},
      position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
      ${bool("active", 1)},
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (parent_id IS NULL OR parent_id <> id)
    ) STRICT`);
    db.exec("CREATE INDEX directory_departments_parent ON directory_departments (parent_id)");
    db.exec("CREATE INDEX directory_departments_category ON directory_departments (category_id)");
    db.exec("CREATE INDEX directory_departments_position ON directory_departments (position, name)");

    db.exec(`CREATE TABLE directory_systems (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 120),
      url TEXT NOT NULL CHECK (
        length(url) BETWEEN 1 AND 2048
        AND (lower(substr(url, 1, 7)) = 'http://' OR lower(substr(url, 1, 8)) = 'https://')
      ),
      category_id INTEGER REFERENCES directory_categories (id) ON DELETE RESTRICT,
      ${optText("description", 500)},
      department_id INTEGER REFERENCES directory_departments (id) ON DELETE SET NULL,
      ${bool("internal", 1)},
      position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
      ${bool("active", 1)},
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT`);
    db.exec("CREATE INDEX directory_systems_category ON directory_systems (category_id)");
    db.exec("CREATE INDEX directory_systems_department ON directory_systems (department_id)");
    db.exec("CREATE INDEX directory_systems_position ON directory_systems (position, name)");

    const fieldCheck = (Object.keys(FIELDS) as Array<keyof typeof FIELDS>)
      .map((e) => `(entity = '${e}' AND field IN (${FIELDS[e].map((f) => `'${f}'`).join(", ")}))`)
      .join(" OR ");
    db.exec(`CREATE TABLE directory_field_visibility (
      entity TEXT NOT NULL CHECK (entity IN ('department', 'system')),
      field TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK (visibility IN ('public', 'login', 'hidden')),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      updated_by INTEGER,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (entity, field),
      CHECK (${fieldCheck})
    ) STRICT, WITHOUT ROWID`);

    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO directory_field_visibility (entity, field, visibility, updated_at) VALUES (?, ?, ?, ?)",
    );
    for (const [entity, fields] of Object.entries(FIELDS)) {
      for (const field of fields) insert.run(entity, field, field === "manager" ? "hidden" : "public", now);
    }
  },
};
