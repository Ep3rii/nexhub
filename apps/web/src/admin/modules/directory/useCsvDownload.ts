import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import { useRef, useState } from "react";
import { type DownloadedFile, describeError } from "../../api/client.ts";
import { saveFile } from "../../api/save-file.ts";
import { useSession } from "../../session.tsx";
import type { Problem } from "../common.tsx";

interface CsvDownloadSource {
  path: string;
  /** Usado quando a resposta não traz o nome do arquivo. */
  fallbackFileNames: Record<DirectoryCsvKind, string>;
  onSaved: (kind: DirectoryCsvKind, file: DownloadedFile) => void;
}

export interface CsvDownload {
  /** Planilha sendo baixada; `null` = nenhuma. */
  downloadingKind: DirectoryCsvKind | null;
  problem: Problem | null;
  downloadCsv: (kind: DirectoryCsvKind) => Promise<void>;
}

/** Baixa e salva uma planilha do diretório (`?kind=`), um download por vez. */
export function useCsvDownload({ path, fallbackFileNames, onSaved }: CsvDownloadSource): CsvDownload {
  const { api } = useSession();
  const [downloadingKind, setDownloadingKind] = useState<DirectoryCsvKind | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // o estado só muda no próximo desenho da tela; a referência barra o segundo clique na hora
  const downloading = useRef(false);

  async function downloadCsv(kind: DirectoryCsvKind): Promise<void> {
    if (downloading.current) return;
    downloading.current = true;
    setDownloadingKind(kind);
    setProblem(null);
    try {
      const file = await api.download(path, { query: { kind } });
      saveFile(file.blob, file.fileName ?? fallbackFileNames[kind]);
      onSaved(kind, file);
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      downloading.current = false;
      setDownloadingKind(null);
    }
  }

  return { downloadingKind, problem, downloadCsv };
}
