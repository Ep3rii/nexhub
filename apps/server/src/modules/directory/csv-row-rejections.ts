import type { DirectoryCsvKind, DirectoryImportRejection } from "@nexhub/shared";
import type { CsvImportRow } from "./csv-import-row.ts";

const MAX_REPORTED_LINES = 10;

const REPEATED_KEY: Record<DirectoryCsvKind, string> = {
  departments: "Sigla repetida",
  systems: "Nome repetido",
};

/** Linhas recusadas de um plano; começa com os problemas que cada linha já tem sozinha. */
export function createCsvRowRejections(rows: readonly CsvImportRow[]) {
  const reasonsByRow = new Map(
    rows.filter(({ problems }) => problems.length > 0).map((row) => [row, [...row.problems]]),
  );
  return {
    isRejected: (row: CsvImportRow): boolean => reasonsByRow.has(row),
    reject(row: CsvImportRow, reason: string): void {
      reasonsByRow.set(row, [...(reasonsByRow.get(row) ?? []), reason]);
    },
    list: (): DirectoryImportRejection[] =>
      rows.flatMap((row) => {
        const reasons = reasonsByRow.get(row);
        return reasons ? [{ line: row.line, ...(row.key ? { key: row.key } : {}), reasons }] : [];
      }),
  };
}

export type CsvRowRejections = ReturnType<typeof createCsvRowRejections>;

/** "4 e 9", "4, 9 e 12" ou, acima do limite, "4, 9, … e mais 30". */
function describeLines(lines: readonly number[]): string {
  const hiddenCount = lines.length - MAX_REPORTED_LINES;
  if (hiddenCount > 0) return `${lines.slice(0, MAX_REPORTED_LINES).join(", ")} e mais ${hiddenCount}`;
  return `${lines.slice(0, -1).join(", ")} e ${lines.at(-1)}`;
}

/** Regra 4: chave repetida recusa todas as ocorrências. */
export function rejectRepeatedKeys(
  kind: DirectoryCsvKind,
  rows: readonly CsvImportRow[],
  rejections: CsvRowRejections,
): void {
  const keyedRows = rows.filter(({ foldedKey }) => foldedKey !== "");
  for (const sameKeyRows of Map.groupBy(keyedRows, ({ foldedKey }) => foldedKey).values()) {
    if (sameKeyRows.length === 1) continue;
    const reason = `${REPEATED_KEY[kind]} nas linhas ${describeLines(sameKeyRows.map(({ line }) => line))}`;
    for (const row of sameKeyRows) rejections.reject(row, reason);
  }
}
