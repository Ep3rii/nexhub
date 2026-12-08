import { byDisplayOrder, type DirectoryListedRow } from "./display-order.ts";

const NO_CATEGORY = { category_id: null, category_name: null, category_position: null } as const;

export interface PublicItemFilter {
  /** Categorias pedidas; `null` = todas. */
  wantedCategoryIds: ReadonlySet<number> | null;
  /** Categorias que existem para o tipo dos itens. */
  kindCategoryIds: ReadonlySet<number>;
  isCategoryVisible: boolean;
}

/**
 * Itens ativos, filtrados e na ordem de exibição. Com a categoria invisível, ela é apagada antes de
 * ordenar, e o filtro não separa os itens (pedir uma categoria por vez diria a de cada um): o tipo
 * vem inteiro se alguma categoria pedida é dele.
 */
export function selectPublicItems<Row extends DirectoryListedRow>(
  rows: Row[],
  filter: PublicItemFilter,
): Row[] {
  const { wantedCategoryIds, kindCategoryIds, isCategoryVisible } = filter;
  const activeRows = rows.filter((row) => row.active === 1);

  if (!isCategoryVisible) {
    const isKindWanted =
      wantedCategoryIds === null || [...wantedCategoryIds].some((id) => kindCategoryIds.has(id));
    if (!isKindWanted) return [];
    return activeRows.map((row) => ({ ...row, ...NO_CATEGORY })).sort(byDisplayOrder);
  }

  const hasKindCategory = (row: Row): boolean =>
    row.category_id !== null && kindCategoryIds.has(row.category_id);
  const isWanted = (row: Row): boolean =>
    wantedCategoryIds === null || (row.category_id !== null && wantedCategoryIds.has(row.category_id));
  return activeRows
    .map((row) => (hasKindCategory(row) ? row : { ...row, ...NO_CATEGORY }))
    .filter(isWanted)
    .sort(byDisplayOrder);
}
