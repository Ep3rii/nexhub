import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import { useToast } from "../../../ui/index.ts";
import type { DownloadedFile } from "../../api/client.ts";
import { type CsvDownload, useCsvDownload } from "./useCsvDownload.ts";

const FALLBACK_FILE_NAMES: Record<DirectoryCsvKind, string> = {
  departments: "diretorio-departamentos.csv",
  systems: "diretorio-sistemas.csv",
};

const ITEM_NAMES: Record<DirectoryCsvKind, { one: string; many: string }> = {
  departments: { one: "departamento", many: "departamentos" },
  systems: { one: "sistema", many: "sistemas" },
};

/** Texto do `X-Total-Rows`; sem o cabeçalho (ou ilegível), não afirma quantidade nenhuma. */
function exportedRowsMessage(kind: DirectoryCsvKind, totalRows: string | null): string | undefined {
  if (totalRows === null || !/^\d+$/.test(totalRows)) return undefined;
  const count = Number(totalRows);
  const { one, many } = ITEM_NAMES[kind];
  if (count === 0) return `Nenhum ${one} cadastrado: o arquivo tem só o cabeçalho.`;
  return `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many} no arquivo.`;
}

/** Exportação do diretório em CSV (FR-027a). */
export function useDirectoryExport(): CsvDownload {
  const toast = useToast();

  function announceExport(kind: DirectoryCsvKind, file: DownloadedFile): void {
    const description = exportedRowsMessage(kind, file.headers.get("x-total-rows"));
    toast({ title: "Exportação concluída", variant: "success", ...(description ? { description } : {}) });
  }

  return useCsvDownload({
    path: "/directory/export.csv",
    fallbackFileNames: FALLBACK_FILE_NAMES,
    onSaved: announceExport,
  });
}
