import type { CurrentDepartment } from "./csv-current-directory.ts";
import type { CsvImportRow } from "./csv-import-row.ts";
import { describeParentCycle, findParentCycles } from "./csv-parent-cycles.ts";
import type { CsvRowRejections } from "./csv-row-rejections.ts";
import { foldUniqueKey } from "./text-folding.ts";

/** Sigla do superior pedida pela linha; `null` = sem superior, `undefined` = não mexer. */
function requestedParent(row: CsvImportRow): string | null | undefined {
  const parent = row.values.sigla_superior;
  return parent === undefined || parent === null ? parent : String(parent);
}

/**
 * Confere `sigla_superior` depois de todas as linhas (regra 5): superior desconhecido, linha que aponta
 * para uma recusada e ciclo no estado final (linhas aceitas mais os departamentos como já estão).
 */
export function rejectInvalidParents(
  rows: readonly CsvImportRow[],
  departments: ReadonlyMap<string, CurrentDepartment>,
  rejections: CsvRowRejections,
): void {
  // com a chave repetida, todas as linhas dela já estão recusadas: basta uma
  const rowByKey = new Map(
    rows.filter(({ foldedKey }) => foldedKey !== "").map((row) => [row.foldedKey, row]),
  );
  // a procura de ciclos pode se repetir: a chave do superior é calculada uma vez por linha
  const parentKeyByRow = new Map(rows.map((row) => [row, foldUniqueKey(requestedParent(row) ?? "")]));
  const requestedParentKey = (row: CsvImportRow): string => parentKeyByRow.get(row) ?? "";
  const rowsByParentKey = Map.groupBy(rows, requestedParentKey);

  function rejectUnknownParents(): void {
    for (const row of rows) {
      const parentKey = requestedParentKey(row);
      if (parentKey === "" || rowByKey.has(parentKey) || departments.has(parentKey)) continue;
      rejections.reject(row, `Departamento superior ${requestedParent(row)} não encontrado`);
    }
  }

  /** Recusa, em cadeia, as linhas aceitas que apontam para as recusadas. */
  function rejectDependents(rejectedRows: readonly CsvImportRow[]): void {
    const pending = rejectedRows.filter(({ foldedKey }) => foldedKey !== "");
    for (let parentRow = pending.pop(); parentRow; parentRow = pending.pop()) {
      const dependents = (rowsByParentKey.get(parentRow.foldedKey) ?? []).filter(
        (row) => !rejections.isRejected(row),
      );
      for (const row of dependents) {
        const parent = requestedParent(row);
        rejections.reject(
          row,
          `Departamento superior ${parent} está na linha ${parentRow.line}, que foi recusada`,
        );
      }
      pending.push(...dependents);
    }
  }

  const changesParent = (row: CsvImportRow | undefined): row is CsvImportRow =>
    row !== undefined && !rejections.isRejected(row) && requestedParent(row) !== undefined;

  /** Uma linha recusada não é gravada: o departamento dela fica com o superior atual. */
  function finalParentKey(key: string): string | null {
    const row = rowByKey.get(key);
    if (changesParent(row)) return requestedParentKey(row) || null;
    return departments.get(key)?.parentKey ?? null;
  }

  function rejectCycle(cycle: readonly string[]): CsvImportRow[] {
    const acronyms = cycle.map((key) => rowByKey.get(key)?.key ?? departments.get(key)?.acronym ?? key);
    const involved = cycle
      .map((key, index) => ({ row: rowByKey.get(key), index }))
      .filter((entry): entry is { row: CsvImportRow; index: number } => changesParent(entry.row));
    for (const { row, index } of involved) {
      rejections.reject(
        row,
        `Departamento superior forma um ciclo (${describeParentCycle(acronyms, index)})`,
      );
    }
    return involved.map(({ row }) => row);
  }

  rejectUnknownParents();
  rejectDependents(rows.filter(rejections.isRejected));
  // recusar um ciclo devolve os departamentos dele ao superior atual, o que pode fechar outro
  let newlyRejected: CsvImportRow[];
  do {
    const startKeys = rows.filter(changesParent).map(({ foldedKey }) => foldedKey);
    newlyRejected = findParentCycles(startKeys, finalParentKey).flatMap(rejectCycle);
    rejectDependents(newlyRejected);
  } while (newlyRejected.length > 0);
}
