import type { CategoryRow, DepartmentRow } from "./repo.ts";

export const directoryCollator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

/** Colunas que departamentos e sistemas têm em comum nas listas. */
export type DirectoryListedRow = Pick<
  DepartmentRow,
  "id" | "name" | "category_id" | "category_name" | "category_position" | "position" | "active"
>;

function compareItemCategories(a: DirectoryListedRow, b: DirectoryListedRow): number {
  if (a.category_id === b.category_id) return 0;
  if (a.category_id === null) return 1;
  if (b.category_id === null) return -1;
  return (
    (a.category_position ?? 0) - (b.category_position ?? 0) ||
    directoryCollator.compare(a.category_name ?? "", b.category_name ?? "") ||
    a.category_id - b.category_id
  );
}

/** Ordem do site: categoria (os sem categoria no fim), `position` e nome. */
export function byDisplayOrder(a: DirectoryListedRow, b: DirectoryListedRow): number {
  return (
    compareItemCategories(a, b) ||
    a.position - b.position ||
    directoryCollator.compare(a.name, b.name) ||
    a.id - b.id
  );
}

export function byCategoryOrder(a: CategoryRow, b: CategoryRow): number {
  return (
    a.kind.localeCompare(b.kind) ||
    a.position - b.position ||
    directoryCollator.compare(a.name, b.name) ||
    a.id - b.id
  );
}
