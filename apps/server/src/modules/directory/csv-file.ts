import type { DirectoryCsvKind } from "@nexhub/shared";
import { CSV_BOM, CSV_EOL, csvRow } from "../../core/http/csv.ts";
import { DIRECTORY_CSV_COLUMNS } from "./csv-columns.ts";

/** Arquivo CSV para download. */
export interface DirectoryCsvFile {
  fileName: string;
  content: string;
}

/** Nome de cada tipo nos arquivos baixados. */
export const DIRECTORY_CSV_FILE_KINDS: Record<DirectoryCsvKind, string> = {
  departments: "departamentos",
  systems: "sistemas",
};

/** BOM, cabeçalho completo e as linhas de dados já montadas. */
export function directoryCsvContent(kind: DirectoryCsvKind, lines: readonly string[]): string {
  return `${CSV_BOM}${[csvRow(DIRECTORY_CSV_COLUMNS[kind]), ...lines, ""].join(CSV_EOL)}`;
}
