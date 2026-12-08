import type { DirectoryCsvKind } from "@nexhub/shared";
import {
  DIRECTORY_CSV_COLUMNS,
  DIRECTORY_CSV_REQUIRED_COLUMNS,
  type DirectoryCsvColumnName,
} from "./csv-columns.ts";
import { csvInvalidError } from "./csv-import-errors.ts";
import { foldSearchText } from "./text-folding.ts";

/** Um cabeçalho enorme não pode gerar uma resposta enorme. */
const MAX_REPORTED_PROBLEMS = 10;
const MAX_COLUMN_NAME_LENGTH = 40;

/** Um nome longo demais nem é comparado: normalizar um cabeçalho hostil pode travar o servidor. */
function findKnownColumn(
  knownColumns: readonly DirectoryCsvColumnName[],
  cell: string,
): DirectoryCsvColumnName | undefined {
  const name = cell.trim();
  if (name.length > MAX_COLUMN_NAME_LENGTH) return undefined;
  const foldedName = foldSearchText(name);
  return knownColumns.find((column) => column === foldedName);
}

type HeaderProblem = [field: string, message: string];

function columnProblem(
  cell: string,
  index: number,
  column: DirectoryCsvColumnName | undefined,
  previousColumns: ReadonlyArray<DirectoryCsvColumnName | undefined>,
): HeaderProblem | null {
  const name = cell.trim().slice(0, MAX_COLUMN_NAME_LENGTH);
  if (name === "") return [`coluna ${index + 1}`, `A coluna ${index + 1} está sem nome.`];
  if (!column) return [name, `Coluna desconhecida: ${name}.`];
  return previousColumns.includes(column) ? [column, `Coluna repetida: ${column}.`] : null;
}

/** Colunas na ordem do arquivo. Coluna ausente, desconhecida ou repetida recusa o arquivo (regra 7). */
export function readCsvHeader(kind: DirectoryCsvKind, cells: readonly string[]): DirectoryCsvColumnName[] {
  const knownColumns: readonly DirectoryCsvColumnName[] = DIRECTORY_CSV_COLUMNS[kind];
  // daqui em diante só há mais problemas do mesmo tipo: o limite de motivos já foi atingido
  const checkedCells = cells.slice(0, knownColumns.length + MAX_REPORTED_PROBLEMS);
  const columns = checkedCells.map((cell) => findKnownColumn(knownColumns, cell));
  const problems = checkedCells
    .map((cell, index) => columnProblem(cell, index, columns[index], columns.slice(0, index)))
    .filter((problem) => problem !== null);
  const missing = DIRECTORY_CSV_REQUIRED_COLUMNS[kind]
    .filter((column) => !columns.includes(column))
    .map((column): HeaderProblem => [column, `Falta a coluna obrigatória ${column}.`]);

  const reported = [...problems, ...missing].slice(0, MAX_REPORTED_PROBLEMS);
  if (reported.length > 0) {
    const fields = Object.fromEntries(reported);
    throw csvInvalidError(`Cabeçalho inválido. ${Object.values(fields).join(" ")}`, fields);
  }
  return columns.filter((column) => column !== undefined);
}
