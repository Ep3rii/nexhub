import { UnreadableFileError } from "./UnreadableFileError.ts";

/** O mesmo limite do servidor (contracts/csv-diretorio.md, "Limites"). */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export const MISSING_FILE = "Escolha um arquivo .csv para conferir.";
const FILE_TOO_LARGE = "O arquivo passa de 2 MB. Divida a planilha em arquivos menores e escolha de novo.";

export function importFileError(file: File): string | null {
  return file.size > MAX_IMPORT_BYTES ? FILE_TOO_LARGE : null;
}

/**
 * Copia o arquivo para a memória: a gravação envia os mesmos bytes da conferência, mesmo que a
 * planilha seja salva de novo no disco nesse meio-tempo.
 */
export async function readFileContent(file: File): Promise<Blob> {
  try {
    return new Blob([await file.arrayBuffer()], { type: "text/csv" });
  } catch (cause) {
    throw new UnreadableFileError(file.name, cause);
  }
}
