import { DIRECTORY_POSITION_MAX } from "@nexhub/shared";
import { nextCategoryPosition } from "./category-position.ts";
import type { CsvCellValue } from "./csv-cell-readers.ts";
import {
  DIRECTORY_CSV_CATEGORY_KIND,
  DIRECTORY_CSV_COLUMNS,
  DIRECTORY_CSV_FIELDS,
  type DirectoryCsvColumnName,
  type DirectoryCsvField,
} from "./csv-columns.ts";
import {
  type CsvLinkTarget,
  type DirectoryImportPlan,
  isLinkColumn,
  type PlannedImportItem,
} from "./csv-import-plan.ts";
import type { DirectoryItemStore } from "./item-store.ts";
import type { DirectoryRepo } from "./repo.ts";

type IdsByKey = ReadonlyMap<string, number>;

/** Superiores antes dos subordinados: cada item novo já nasce com o vínculo, na `version` 1. */
function orderParentsFirst(items: readonly PlannedImportItem[]): PlannedImportItem[] {
  const itemByKey = new Map(items.map((item) => [item.foldedKey, item]));
  const ordered = new Set<PlannedImportItem>();
  const newParentOf = ({ links }: PlannedImportItem): PlannedImportItem | undefined => {
    const parent = links.sigla_superior;
    return parent && "newKey" in parent ? itemByKey.get(parent.newKey) : undefined;
  };
  for (const item of items) {
    const ancestors: PlannedImportItem[] = [];
    for (
      let next: PlannedImportItem | undefined = item;
      next && !ordered.has(next);
      next = newParentOf(next)
    ) {
      ancestors.push(next);
    }
    for (const ancestor of ancestors.reverse()) ordered.add(ancestor);
  }
  return [...ordered];
}

function requireLinkId(target: CsvLinkTarget | undefined, createdIds: IdsByKey): number | null {
  if (!target) return null;
  if ("id" in target) return target.id;
  const id = createdIds.get(target.newKey);
  if (id === undefined) throw new Error("Importação do diretório: vínculo com um item que não foi criado");
  return id;
}

/** Grava um plano do diretório. Quem chama abre a transação (regra 9). */
export function createDirectoryImportWriter(repo: DirectoryRepo, store: DirectoryItemStore) {
  function createCategories({ kind, newCategories }: DirectoryImportPlan): IdsByKey {
    const categoryKind = DIRECTORY_CSV_CATEGORY_KIND[kind];
    const firstPosition = nextCategoryPosition(repo.categories(), categoryKind);
    return new Map(
      newCategories.map(({ key, name }, index) => {
        const position = Math.min(firstPosition + index, DIRECTORY_POSITION_MAX);
        return [key, store.insert("categories", { kind: categoryKind, name, position })];
      }),
    );
  }

  return {
    writeImportPlan(plan: DirectoryImportPlan): void {
      const { kind, items } = plan;
      const categoryIds = createCategories(plan);
      const departmentIds = new Map<string, number>();

      function fieldValues(
        { values, links }: PlannedImportItem,
        columns: readonly DirectoryCsvColumnName[],
      ): Partial<Record<DirectoryCsvField, CsvCellValue>> {
        const writtenColumns = columns.filter((column) => values[column] !== undefined);
        return Object.fromEntries(
          writtenColumns.map((column) => {
            const createdIds = column === "categoria" ? categoryIds : departmentIds;
            const value = isLinkColumn(column) ? requireLinkId(links[column], createdIds) : values[column];
            return [DIRECTORY_CSV_FIELDS[column], value];
          }),
        );
      }

      for (const item of orderParentsFirst(items.filter(({ action }) => action === "create"))) {
        const id = store.insert(kind, fieldValues(item, DIRECTORY_CSV_COLUMNS[kind]));
        if (kind === "departments") departmentIds.set(item.foldedKey, id);
      }
      for (const item of items) {
        if (item.action !== "update" || !item.current) continue;
        store.update(kind, item.current.id, fieldValues(item, item.changes), item.current.version);
      }
    },
  };
}
