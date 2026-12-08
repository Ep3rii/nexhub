import type { DirectoryCsvKind, DirectoryImportItem, DirectoryImportRejection } from "@nexhub/shared";
import { cleanCsvCell, readCsvCell } from "./csv-cell-readers.ts";
import {
  DIRECTORY_CSV_COLUMNS,
  DIRECTORY_CSV_LINK_COLUMNS,
  type DirectoryCsvColumnName,
  type DirectoryCsvLinkColumn,
} from "./csv-columns.ts";
import type { CurrentDirectory, CurrentDirectoryItem } from "./csv-current-directory.ts";
import type { CsvImportRow } from "./csv-import-row.ts";
import { rejectInvalidParents } from "./csv-parent-checks.ts";
import { type CsvRowRejections, createCsvRowRejections, rejectRepeatedKeys } from "./csv-row-rejections.ts";
import { foldUniqueKey } from "./text-folding.ts";

/** Item existente, item que a própria importação cria (pela chave) ou nenhum. */
export type CsvLinkTarget = { id: number } | { newKey: string } | null;

export interface PlannedImportItem {
  line: number;
  key: string;
  foldedKey: string;
  action: DirectoryImportItem["action"];
  values: CsvImportRow["values"];
  links: Partial<Record<DirectoryCsvLinkColumn, CsvLinkTarget>>;
  /** Colunas que mudam no item existente. */
  changes: DirectoryCsvColumnName[];
  /** Item existente, quando a linha casa com um. */
  current?: CurrentDirectoryItem;
}

export interface DirectoryImportPlan {
  kind: DirectoryCsvKind;
  items: PlannedImportItem[];
  rejected: DirectoryImportRejection[];
  /** Só as usadas por linhas aceitas, com a grafia da primeira. */
  newCategories: Array<{ key: string; name: string }>;
}

export function isLinkColumn(column: DirectoryCsvColumnName): column is DirectoryCsvLinkColumn {
  return (DIRECTORY_CSV_LINK_COLUMNS as readonly DirectoryCsvColumnName[]).includes(column);
}

function rejectUnknownDepartments(
  rows: readonly CsvImportRow[],
  directory: CurrentDirectory,
  rejections: CsvRowRejections,
): void {
  for (const row of rows) {
    const acronym = row.values.sigla_departamento;
    if (typeof acronym !== "string" || directory.departments.has(foldUniqueKey(acronym))) continue;
    rejections.reject(row, `Departamento ${acronym} não encontrado`);
  }
}

function resolveLinks(row: CsvImportRow, directory: CurrentDirectory): PlannedImportItem["links"] {
  const idOf = (column: DirectoryCsvLinkColumn, key: string): number | undefined =>
    column === "categoria" ? directory.categoryIds.get(key) : directory.departments.get(key)?.id;
  const links: PlannedImportItem["links"] = {};
  for (const column of DIRECTORY_CSV_LINK_COLUMNS) {
    const text = row.values[column];
    if (text === null) links[column] = null;
    if (typeof text !== "string") continue;
    const newKey = foldUniqueKey(text);
    const id = idOf(column, newKey);
    links[column] = id === undefined ? { newKey } : { id };
  }
  return links;
}

function isLinkChanged(target: CsvLinkTarget, currentId: number | null): boolean {
  if (target === null) return currentId !== null;
  return "newKey" in target || target.id !== currentId;
}

/** O valor gravado passa pela mesma leitura da célula: diferença só de normalização não é mudança. */
function currentValueOf(current: CurrentDirectoryItem, column: DirectoryCsvColumnName) {
  const text = cleanCsvCell(column, current.cells[column] ?? "");
  const { value, problem } = readCsvCell(column, text);
  return problem === undefined ? value : text;
}

function changedColumns(
  kind: DirectoryCsvKind,
  values: PlannedImportItem["values"],
  links: PlannedImportItem["links"],
  current: CurrentDirectoryItem,
): DirectoryCsvColumnName[] {
  return DIRECTORY_CSV_COLUMNS[kind].filter((column: DirectoryCsvColumnName) => {
    if (values[column] === undefined) return false;
    if (isLinkColumn(column)) return isLinkChanged(links[column] ?? null, current.linkIds[column] ?? null);
    return values[column] !== currentValueOf(current, column);
  });
}

function planItem(
  kind: DirectoryCsvKind,
  { line, key, foldedKey, values }: CsvImportRow,
  links: PlannedImportItem["links"],
  current: CurrentDirectoryItem | undefined,
): PlannedImportItem {
  const item = { line, key, foldedKey, values, links };
  if (!current) return { ...item, action: "create", changes: [] };
  const changes = changedColumns(kind, values, links, current);
  return { ...item, action: changes.length > 0 ? "update" : "unchanged", changes, current };
}

function categoriesToCreate(
  rows: readonly CsvImportRow[],
  directory: CurrentDirectory,
): DirectoryImportPlan["newCategories"] {
  const nameByKey = new Map<string, string>();
  for (const { values } of rows) {
    if (typeof values.categoria !== "string") continue;
    const key = foldUniqueKey(values.categoria);
    if (!directory.categoryIds.has(key) && !nameByKey.has(key)) nameByKey.set(key, values.categoria);
  }
  return [...nameByKey].map(([key, name]) => ({ key, name }));
}

/** Plano da importação (contracts/csv-diretorio.md, "Regras de casamento e do plano"); não grava nada. */
export function buildDirectoryImportPlan(
  kind: DirectoryCsvKind,
  rows: readonly CsvImportRow[],
  directory: CurrentDirectory,
): DirectoryImportPlan {
  const rejections = createCsvRowRejections(rows);
  rejectRepeatedKeys(kind, rows, rejections);
  if (kind === "departments") rejectInvalidParents(rows, directory.departments, rejections);
  else rejectUnknownDepartments(rows, directory, rejections);

  const acceptedRows = rows.filter((row) => !rejections.isRejected(row));
  return {
    kind,
    items: acceptedRows.map((row) =>
      planItem(kind, row, resolveLinks(row, directory), directory.items.get(row.foldedKey)),
    ),
    rejected: rejections.list(),
    newCategories: categoriesToCreate(acceptedRows, directory),
  };
}
