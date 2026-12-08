import type { DirectoryCsvKind } from "@nexhub/shared";
import type { CsvRecord } from "../../core/http/csv.ts";
import { type CsvCellReading, type CsvCellValue, cleanCsvCell, readCsvCell } from "./csv-cell-readers.ts";
import {
  DIRECTORY_CSV_COLUMNS,
  DIRECTORY_CSV_KEY_COLUMN,
  type DirectoryCsvColumnName,
} from "./csv-columns.ts";
import { removeFormulaGuard } from "./csv-formula-guard.ts";
import type { DirectoryCsvSheet } from "./csv-sheet.ts";
import { foldUniqueKey } from "./text-folding.ts";

const MAX_REPORTED_KEY_LENGTH = 120;

/** Linha da planilha conferida sozinha, sem olhar o banco nem as outras linhas. */
export interface CsvImportRow {
  line: number;
  /** Sigla ou nome como está na planilha; vazio se a célula não pôde ser lida. */
  key: string;
  /** Chave de comparação (`foldUniqueKey`). */
  foldedKey: string;
  /** Por coluna, na ordem do contrato; ausente = não mexer no campo. */
  values: Partial<Record<DirectoryCsvColumnName, CsvCellValue>>;
  problems: string[];
}

const hasLineBreak = (text: string): boolean => /[\r\n]/.test(text);

const cleanImportedCell = (column: DirectoryCsvColumnName, text: string): string =>
  removeFormulaGuard(cleanCsvCell(column, text));

function readImportedCell(column: DirectoryCsvColumnName, text: string): CsvCellReading {
  if (hasLineBreak(text)) return { problem: `Quebra de linha não permitida em ${column}` };
  return readCsvCell(column, cleanImportedCell(column, text));
}

function rowShapeProblems(record: CsvRecord, columnCount: number): string[] {
  const hasExtraCells = record.fields.slice(columnCount).some((field) => field.trim() !== "");
  return [
    ...(record.malformed ? ["Texto depois das aspas de fechamento"] : []),
    ...(hasExtraCells ? ["A linha tem mais células que o cabeçalho"] : []),
  ];
}

function parseImportRow(
  kind: DirectoryCsvKind,
  fileColumns: readonly DirectoryCsvColumnName[],
  record: CsvRecord,
): CsvImportRow {
  // o Excel omite os separadores do fim da linha: célula que falta é célula vazia
  const cellOf = (column: DirectoryCsvColumnName): string => record.fields[fileColumns.indexOf(column)] ?? "";
  const keyColumn = DIRECTORY_CSV_KEY_COLUMN[kind];
  const keyCell = cellOf(keyColumn);
  const key = hasLineBreak(keyCell) ? "" : cleanImportedCell(keyColumn, keyCell);

  const values: CsvImportRow["values"] = {};
  const problems = rowShapeProblems(record, fileColumns.length);
  for (const column of DIRECTORY_CSV_COLUMNS[kind]) {
    if (!fileColumns.includes(column)) continue;
    const { value, problem } = readImportedCell(column, cellOf(column));
    if (problem !== undefined) problems.push(problem);
    if (value !== undefined) values[column] = value;
  }
  return {
    line: record.line,
    key: key.slice(0, MAX_REPORTED_KEY_LENGTH),
    foldedKey: foldUniqueKey(key),
    values,
    problems,
  };
}

export function parseImportRows(kind: DirectoryCsvKind, sheet: DirectoryCsvSheet): CsvImportRow[] {
  return sheet.rows.map((record) => parseImportRow(kind, sheet.columns, record));
}
