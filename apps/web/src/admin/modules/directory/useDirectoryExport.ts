import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import { useRef, useState } from "react";
import { useToast } from "../../../ui/index.ts";
import { describeError } from "../../api/client.ts";
import { saveFile } from "../../api/save-file.ts";
import { useSession } from "../../session.tsx";
import type { Problem } from "../common.tsx";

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

export interface DirectoryExport {
  /** Planilha sendo baixada; `null` = nenhuma. */
  exportingKind: DirectoryCsvKind | null;
  problem: Problem | null;
  exportDirectory: (kind: DirectoryCsvKind) => Promise<void>;
}

/** Exportação do diretório em CSV (FR-027a), um download por vez. */
export function useDirectoryExport(): DirectoryExport {
  const { api } = useSession();
  const toast = useToast();
  const [exportingKind, setExportingKind] = useState<DirectoryCsvKind | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // o estado só muda no próximo desenho da tela; a referência barra o segundo clique na hora
  const downloading = useRef(false);

  async function exportDirectory(kind: DirectoryCsvKind): Promise<void> {
    if (downloading.current) return;
    downloading.current = true;
    setExportingKind(kind);
    setProblem(null);
    try {
      const file = await api.download("/directory/export.csv", { query: { kind } });
      saveFile(file.blob, file.fileName ?? FALLBACK_FILE_NAMES[kind]);
      const description = exportedRowsMessage(kind, file.headers.get("x-total-rows"));
      toast({ title: "Exportação concluída", variant: "success", ...(description ? { description } : {}) });
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      downloading.current = false;
      setExportingKind(null);
    }
  }

  return { exportingKind, problem, exportDirectory };
}
