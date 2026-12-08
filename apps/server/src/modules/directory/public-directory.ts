import { DIRECTORY_KINDS, type DirectoryKind } from "@nexhub/shared";
import type { PublicDirectory } from "@nexhub/shared/site/directory-public";
import { byCategoryOrder, type DirectoryListedRow } from "./display-order.ts";
import { toPublicDepartment, toPublicSystem } from "./public-item-fields.ts";
import { selectPublicItems } from "./public-item-selection.ts";
import type { DirectoryRepo } from "./repo.ts";
import { type Viewer, visibleFieldsFor } from "./visibility.ts";

export interface PublicDirectoryQuery {
  /** Ausente ou vazia = os dois tipos. */
  kinds?: readonly DirectoryKind[];
  /** Ausente ou vazia = todas. */
  categories?: readonly number[];
}

/** Resposta de `GET /public/directory` para quem vê. */
export function publicDirectory(
  repo: DirectoryRepo,
  viewer: Viewer,
  query: PublicDirectoryQuery = {},
): PublicDirectory {
  const kinds = query.kinds?.length ? query.kinds : DIRECTORY_KINDS;
  const wantedCategoryIds = query.categories?.length ? new Set(query.categories) : null;
  const visibility = visibleFieldsFor(repo, viewer);
  const categories = repo.categories();

  function selectKind<Row extends DirectoryListedRow>(kind: DirectoryKind, loadRows: () => Row[]): Row[] {
    if (!kinds.includes(kind)) return [];
    return selectPublicItems(loadRows(), {
      wantedCategoryIds,
      kindCategoryIds: new Set(categories.filter((row) => row.kind === kind).map((row) => row.id)),
      isCategoryVisible: visibility[kind].category !== undefined,
    });
  }

  const departmentRows = selectKind("department", () => repo.departments());
  const systemRows = selectKind("system", () => repo.systems());
  const usedCategoryIds = new Set([...departmentRows, ...systemRows].map((row) => row.category_id));

  return {
    visibility,
    categories: categories
      .filter((row) => usedCategoryIds.has(row.id))
      .sort(byCategoryOrder)
      .map(({ id, kind, name, position }) => ({ id, kind, name, position })),
    departments: departmentRows.map((row) => toPublicDepartment(row, visibility)),
    systems: systemRows.map((row) => toPublicSystem(row, visibility)),
  };
}
