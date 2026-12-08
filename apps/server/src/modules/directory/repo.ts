import type { DatabaseSync } from "node:sqlite";
import type { DirectoryCollection, DirectoryKind, DirectoryVisibility } from "@nexhub/shared";

// Repositório do diretório (T128; data-model.md, módulo `directory`). Só consultas parametrizadas;
// os nomes de tabela e de coluna vêm das listas fechadas abaixo. As regras ficam no serviço.

export interface CategoryRow {
  id: number;
  kind: DirectoryKind;
  name: string;
  position: number;
  version: number;
  item_count: number;
}

export interface DepartmentRow {
  id: number;
  name: string;
  acronym: string;
  parent_id: number | null;
  parent_name: string | null;
  parent_acronym: string | null;
  parent_active: 0 | 1 | null;
  category_id: number | null;
  category_name: string | null;
  category_position: number | null;
  area_id: number | null;
  phone: string | null;
  extension: string | null;
  email: string | null;
  location: string | null;
  hours: string | null;
  manager: string | null;
  position: number;
  active: 0 | 1;
  child_count: number;
  system_count: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface SystemRow {
  id: number;
  name: string;
  url: string;
  category_id: number | null;
  category_name: string | null;
  category_position: number | null;
  description: string | null;
  department_id: number | null;
  department_name: string | null;
  department_acronym: string | null;
  department_active: 0 | 1 | null;
  internal: 0 | 1;
  position: number;
  active: 0 | 1;
  version: number;
  created_at: string;
  updated_at: string;
}

/** Visibilidade gravada de um campo. */
export interface VisibilityRow {
  entity: DirectoryKind;
  field: string;
  visibility: DirectoryVisibility;
  version: number;
}

/** Valor da chave única de um item (sigla ou nome). */
export interface KeyRow {
  id: number;
  key: string;
}

const TABLES = {
  categories: "directory_categories",
  departments: "directory_departments",
  systems: "directory_systems",
} as const satisfies Record<DirectoryCollection, string>;

/** Colunas graváveis de cada coleção, pelo nome do campo na API. */
const COLUMNS = {
  categories: { kind: "kind", name: "name", position: "position" },
  departments: {
    name: "name",
    acronym: "acronym",
    parentId: "parent_id",
    categoryId: "category_id",
    areaId: "area_id",
    phone: "phone",
    extension: "extension",
    email: "email",
    location: "location",
    hours: "hours",
    manager: "manager",
    position: "position",
    active: "active",
  },
  systems: {
    name: "name",
    url: "url",
    categoryId: "category_id",
    description: "description",
    departmentId: "department_id",
    internal: "internal",
    position: "position",
    active: "active",
  },
} as const satisfies Record<DirectoryCollection, Record<string, string>>;

type Value = string | number | boolean | null | undefined;
/** Valores por campo da API; `undefined` = não gravar. */
export type Values<C extends DirectoryCollection> = { [K in keyof (typeof COLUMNS)[C]]?: Value };

const CATEGORY_SELECT = `SELECT c.id, c.kind, c.name, c.position, c.version,
  CASE c.kind
    WHEN 'department' THEN (SELECT COUNT(*) FROM directory_departments d WHERE d.category_id = c.id)
    ELSE (SELECT COUNT(*) FROM directory_systems s WHERE s.category_id = c.id)
  END AS item_count
  FROM directory_categories c`;

const DEPARTMENT_SELECT = `SELECT d.*, p.name AS parent_name, p.acronym AS parent_acronym,
  p.active AS parent_active,
  c.name AS category_name, c.position AS category_position,
  (SELECT COUNT(*) FROM directory_departments x WHERE x.parent_id = d.id) AS child_count,
  (SELECT COUNT(*) FROM directory_systems s WHERE s.department_id = d.id) AS system_count
  FROM directory_departments d
  LEFT JOIN directory_departments p ON p.id = d.parent_id
  LEFT JOIN directory_categories c ON c.id = d.category_id`;

const SYSTEM_SELECT = `SELECT s.*, d.name AS department_name, d.acronym AS department_acronym,
  d.active AS department_active,
  c.name AS category_name, c.position AS category_position
  FROM directory_systems s
  LEFT JOIN directory_departments d ON d.id = s.department_id
  LEFT JOIN directory_categories c ON c.id = s.category_id`;

export function createDirectoryRepo(db: () => DatabaseSync) {
  const prepare = (sql: string) => db().prepare(sql);

  /** Colunas e valores definidos (booleanos viram 0/1). */
  function assignments<C extends DirectoryCollection>(collection: C, values: Values<C>) {
    const columns: string[] = [];
    const params: Array<string | number | null> = [];
    for (const [field, column] of Object.entries(COLUMNS[collection])) {
      const value = (values as Record<string, Value>)[field];
      if (value === undefined) continue;
      columns.push(column);
      params.push(typeof value === "boolean" ? Number(value) : value);
    }
    return { columns, params };
  }

  return {
    categories(): CategoryRow[] {
      return prepare(CATEGORY_SELECT).all() as unknown as CategoryRow[];
    },
    category(id: number): CategoryRow | undefined {
      return prepare(`${CATEGORY_SELECT} WHERE c.id = ?`).get(id) as CategoryRow | undefined;
    },
    departments(): DepartmentRow[] {
      return prepare(DEPARTMENT_SELECT).all() as unknown as DepartmentRow[];
    },
    department(id: number): DepartmentRow | undefined {
      return prepare(`${DEPARTMENT_SELECT} WHERE d.id = ?`).get(id) as DepartmentRow | undefined;
    },
    systems(): SystemRow[] {
      return prepare(SYSTEM_SELECT).all() as unknown as SystemRow[];
    },
    system(id: number): SystemRow | undefined {
      return prepare(`${SYSTEM_SELECT} WHERE s.id = ?`).get(id) as SystemRow | undefined;
    },

    visibility(): VisibilityRow[] {
      return prepare(
        "SELECT entity, field, visibility, version FROM directory_field_visibility",
      ).all() as unknown as VisibilityRow[];
    },
    updateVisibility(row: VisibilityRow, updatedBy: number, now: string): void {
      prepare(
        `UPDATE directory_field_visibility
         SET visibility = ?, version = version + 1, updated_by = ?, updated_at = ?
         WHERE entity = ? AND field = ?`,
      ).run(row.visibility, updatedBy, now, row.entity, row.field);
    },

    /** Siglas de todos os departamentos (a comparação sem maiúsculas é do serviço). */
    acronyms(): KeyRow[] {
      return prepare("SELECT id, acronym AS key FROM directory_departments").all() as unknown as KeyRow[];
    },
    systemNames(): KeyRow[] {
      return prepare("SELECT id, name AS key FROM directory_systems").all() as unknown as KeyRow[];
    },
    categoryNames(kind: DirectoryKind): KeyRow[] {
      return prepare("SELECT id, name AS key FROM directory_categories WHERE kind = ?").all(
        kind,
      ) as unknown as KeyRow[];
    },

    parentOf(id: number): number | null {
      const row = prepare("SELECT parent_id FROM directory_departments WHERE id = ?").get(id) as
        | { parent_id: number | null }
        | undefined;
      return row?.parent_id ?? null;
    },

    insert<C extends DirectoryCollection>(collection: C, values: Values<C>, now: string): number {
      const { columns, params } = assignments(collection, values);
      const all = [...columns, "created_at", "updated_at"];
      const res = prepare(
        `INSERT INTO ${TABLES[collection]} (${all.join(", ")}) VALUES (${all.map(() => "?").join(", ")})`,
      ).run(...params, now, now);
      return Number(res.lastInsertRowid);
    },

    /** Grava os campos definidos se a `version` ainda é a informada. */
    update<C extends DirectoryCollection>(
      collection: C,
      id: number,
      values: Values<C>,
      version: number,
      now: string,
    ): boolean {
      const { columns, params } = assignments(collection, values);
      const sets = [...columns.map((c) => `${c} = ?`), "version = version + 1", "updated_at = ?"];
      const res = prepare(
        `UPDATE ${TABLES[collection]} SET ${sets.join(", ")} WHERE id = ? AND version = ?`,
      ).run(...params, now, id, version);
      return Number(res.changes) === 1;
    },

    delete(collection: DirectoryCollection, id: number, version: number): boolean {
      const res = prepare(`DELETE FROM ${TABLES[collection]} WHERE id = ? AND version = ?`).run(id, version);
      return Number(res.changes) === 1;
    },

    /** Ids do escopo da reordenação; `categoryId` ausente = a coleção inteira, `null` = sem categoria. */
    scopeIds(
      collection: DirectoryCollection,
      scope: { kind?: DirectoryKind | undefined; categoryId?: number | null | undefined },
    ): number[] {
      const selectIds = `SELECT id FROM ${TABLES[collection]}`;
      const toIds = (rows: unknown[]): number[] => (rows as Array<{ id: number }>).map((row) => row.id);
      if (collection === "categories") {
        return toIds(prepare(`${selectIds} WHERE kind = ?`).all(scope.kind ?? null));
      }
      if (scope.categoryId === undefined) return toIds(prepare(selectIds).all());
      return toIds(prepare(`${selectIds} WHERE category_id IS ?`).all(scope.categoryId));
    },

    /** Posição = índice na lista. Só muda (e só sobe a `version` de) quem trocou de posição. */
    writeOrder(collection: DirectoryCollection, ids: number[], now: string): void {
      const stmt = prepare(
        `UPDATE ${TABLES[collection]} SET position = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND position <> ?`,
      );
      for (const [i, id] of ids.entries()) stmt.run(i, now, id, i);
    },
  };
}

export type DirectoryRepo = ReturnType<typeof createDirectoryRepo>;
