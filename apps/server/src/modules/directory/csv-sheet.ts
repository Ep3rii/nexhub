import type { DirectoryCsvKind } from "@nexhub/shared";
import { CSV_SEPARATOR, type CsvRecord, CsvSyntaxError, parseCsv } from "../../core/http/csv.ts";
import type { DirectoryCsvColumnName } from "./csv-columns.ts";
import { readCsvHeader } from "./csv-header.ts";
import { csvInvalidError, csvTooLargeError } from "./csv-import-errors.ts";

const MAX_DATA_ROWS = 2000;
const LINE_BREAK = /\r\n|\r|\n/g;

/** Planilha lida: as colunas do cabeçalho e as linhas com algum conteúdo. */
export interface DirectoryCsvSheet {
  columns: DirectoryCsvColumnName[];
  rows: CsvRecord[];
}

function refuseCommaSeparator(text: string): void {
  const [firstLine = ""] = text.split(/[\r\n]/, 1);
  if (firstLine.includes(CSV_SEPARATOR) || !firstLine.includes(",")) return;
  throw csvInvalidError(
    "O separador das colunas precisa ser ponto e vírgula (;), e o cabeçalho usa vírgula (,). Baixe a planilha de exemplo para ver o formato.",
  );
}

function parseRecords(text: string): CsvRecord[] {
  try {
    return parseCsv(text);
  } catch (error) {
    if (!(error instanceof CsvSyntaxError)) throw error;
    throw csvInvalidError(`${error.message} O problema começa na linha ${error.line} do arquivo.`);
  }
}

/** O leitor conta linhas físicas; no Excel, uma célula com quebra de linha continua numa linha só. */
function numberLinesAsExcel(records: readonly CsvRecord[]): CsvRecord[] {
  let breaksInsideCells = 0;
  return records.map((record) => {
    const line = record.line - breaksInsideCells;
    if (record.hasLineBreak) {
      breaksInsideCells += record.fields.reduce(
        (total, field) => total + (field.match(LINE_BREAK)?.length ?? 0),
        0,
      );
    }
    return { ...record, line };
  });
}

const hasContent = ({ fields }: CsvRecord): boolean => fields.some((field) => field.trim() !== "");

export function readDirectoryCsvSheet(kind: DirectoryCsvKind, text: string): DirectoryCsvSheet {
  refuseCommaSeparator(text);
  const [header, ...rows] = numberLinesAsExcel(parseRecords(text)).filter(hasContent);
  if (!header) throw csvInvalidError("O arquivo está vazio. O cabeçalho é obrigatório na primeira linha.");
  if (header.line !== 1) {
    throw csvInvalidError(`O cabeçalho precisa estar na primeira linha, e está na linha ${header.line}.`);
  }
  const columns = readCsvHeader(kind, header.fields);
  if (rows.length > MAX_DATA_ROWS) {
    const [rowCount, limit] = [rows.length, MAX_DATA_ROWS].map((count) => count.toLocaleString("pt-BR"));
    throw csvTooLargeError(`A planilha tem ${rowCount} linhas de dados e o limite é ${limit}.`);
  }
  return { columns, rows };
}
