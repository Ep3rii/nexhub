import type { DirectoryListQuery } from "@nexhub/shared";
import { byDisplayOrder, type DirectoryListedRow } from "./display-order.ts";
import { foldSearchText } from "./text-folding.ts";

export interface DirectoryListPage<Row> {
  rows: Row[];
  page: number;
  pageSize: number;
  total: number;
}

/** Filtra, ordena e pagina em memória: o `LIKE` do SQLite não ignora acentos. */
export function selectDirectoryPage<Row extends DirectoryListedRow>(
  allRows: Row[],
  query: DirectoryListQuery,
  searchableTexts: (row: Row) => Array<string | null>,
): DirectoryListPage<Row> {
  const term = query.q ? foldSearchText(query.q) : "";
  const categoryId = query.categoryId === "none" ? null : query.categoryId;

  const matchesCategory = (row: Row): boolean => categoryId === undefined || row.category_id === categoryId;
  const matchesSituation = (row: Row): boolean =>
    query.active === undefined || (row.active === 1) === query.active;
  const matchesTerm = (row: Row): boolean =>
    term === "" || searchableTexts(row).some((text) => text !== null && foldSearchText(text).includes(term));

  const matching = allRows
    .filter((row) => matchesCategory(row) && matchesSituation(row) && matchesTerm(row))
    .sort(byDisplayOrder);
  const start = (query.page - 1) * query.pageSize;
  return {
    rows: matching.slice(start, start + query.pageSize),
    page: query.page,
    pageSize: query.pageSize,
    total: matching.length,
  };
}
