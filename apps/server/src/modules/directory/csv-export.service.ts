import type { DirectoryCsvKind } from "@nexhub/shared";
import { csvRow } from "../../core/http/csv.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { DirectoryActor } from "./actor.ts";
import { departmentCsvCells, systemCsvCells } from "./csv-cells.ts";
import { DIRECTORY_CSV_COLUMNS } from "./csv-columns.ts";
import { DIRECTORY_CSV_FILE_KINDS, type DirectoryCsvFile, directoryCsvContent } from "./csv-file.ts";
import { guardQuotedFormula } from "./csv-formula-guard.ts";
import { byDisplayOrder } from "./display-order.ts";
import type { DirectoryItemStore } from "./item-store.ts";
import type { DirectoryRepo } from "./repo.ts";

export interface DirectoryCsvExport extends DirectoryCsvFile {
  /** Linhas de dados, sem o cabeçalho. */
  rowCount: number;
}

function csvLinesOf<Column extends string>(
  columns: readonly Column[],
  items: Array<Record<Column, string | null>>,
): string[] {
  return items.map((cells) => csvRow(columns.map((column) => guardQuotedFormula(cells[column] ?? ""))));
}

/** Exportação do diretório em CSV (FR-027a; contracts/csv-diretorio.md, "Exportação"). */
export function createDirectoryCsvExportService(
  repo: DirectoryRepo,
  store: DirectoryItemStore,
  clock: CoreContext["clock"],
) {
  const itemLines: Record<DirectoryCsvKind, () => string[]> = {
    departments: () =>
      csvLinesOf(
        DIRECTORY_CSV_COLUMNS.departments,
        repo.departments().sort(byDisplayOrder).map(departmentCsvCells),
      ),
    systems: () =>
      csvLinesOf(DIRECTORY_CSV_COLUMNS.systems, repo.systems().sort(byDisplayOrder).map(systemCsvCells)),
  };

  return {
    /** Todos os itens do tipo, ativos e inativos. */
    exportCsv(actor: DirectoryActor, kind: DirectoryCsvKind): DirectoryCsvExport {
      const lines = itemLines[kind]();
      store.audit(actor, "export", null, { tipo: kind, linhas: lines.length });
      const exportDate = clock().toISOString().slice(0, 10);
      return {
        fileName: `diretorio-${DIRECTORY_CSV_FILE_KINDS[kind]}-${exportDate}.csv`,
        content: directoryCsvContent(kind, lines),
        rowCount: lines.length,
      };
    },
  };
}
