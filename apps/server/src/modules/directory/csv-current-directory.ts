import type { DirectoryCsvKind } from "@nexhub/shared";
import { departmentCsvCells, systemCsvCells } from "./csv-cells.ts";
import {
  DIRECTORY_CSV_CATEGORY_KIND,
  type DirectoryCsvColumnName,
  type DirectoryCsvLinkColumn,
} from "./csv-columns.ts";
import type { DepartmentRow, DirectoryRepo, SystemRow } from "./repo.ts";
import { foldUniqueKey } from "./text-folding.ts";

/** Item gravado que uma linha pode atualizar. */
export interface CurrentDirectoryItem {
  id: number;
  version: number;
  /** Valores como sairiam na exportação. */
  cells: Partial<Record<DirectoryCsvColumnName, string | null>>;
  linkIds: Partial<Record<DirectoryCsvLinkColumn, number | null>>;
}

export interface CurrentDepartment {
  id: number;
  acronym: string;
  /** Chave do superior atual. */
  parentKey: string | null;
}

/** Retrato do diretório para montar um plano sem consulta por linha. As chaves passam por `foldUniqueKey`. */
export interface CurrentDirectory {
  items: ReadonlyMap<string, CurrentDirectoryItem>;
  departments: ReadonlyMap<string, CurrentDepartment>;
  categoryIds: ReadonlyMap<string, number>;
}

function currentDepartmentItem(row: DepartmentRow): [string, CurrentDirectoryItem] {
  const linkIds = { sigla_superior: row.parent_id, categoria: row.category_id };
  return [
    foldUniqueKey(row.acronym),
    { id: row.id, version: row.version, cells: departmentCsvCells(row), linkIds },
  ];
}

function currentSystemItem(row: SystemRow): [string, CurrentDirectoryItem] {
  const linkIds = { categoria: row.category_id, sigla_departamento: row.department_id };
  return [foldUniqueKey(row.name), { id: row.id, version: row.version, cells: systemCsvCells(row), linkIds }];
}

function currentDepartment(row: DepartmentRow): [string, CurrentDepartment] {
  const parentKey = row.parent_acronym === null ? null : foldUniqueKey(row.parent_acronym);
  return [foldUniqueKey(row.acronym), { id: row.id, acronym: row.acronym, parentKey }];
}

export function readCurrentDirectory(repo: DirectoryRepo, kind: DirectoryCsvKind): CurrentDirectory {
  const departments = repo.departments();
  const categories = repo.categories().filter((row) => row.kind === DIRECTORY_CSV_CATEGORY_KIND[kind]);
  return {
    items: new Map(
      kind === "departments" ? departments.map(currentDepartmentItem) : repo.systems().map(currentSystemItem),
    ),
    departments: new Map(departments.map(currentDepartment)),
    categoryIds: new Map(categories.map((row) => [foldUniqueKey(row.name), row.id])),
  };
}
