import { AppError } from "../../core/http/errors.ts";

/** O arquivo inteiro é recusado; `fields` traz o problema de cada coluna do cabeçalho. */
export function csvInvalidError(message: string, fields?: Record<string, string>): AppError {
  return new AppError("unprocessable", { reason: "csv_invalid", message, ...(fields ? { fields } : {}) });
}

export function csvTooLargeError(problem: string): AppError {
  return new AppError("payload_too_large", {
    reason: "csv_too_large",
    message: `${problem} Divida em arquivos menores.`,
  });
}

export function planChangedError(): AppError {
  return new AppError("conflict", {
    reason: "plan_changed",
    message: "O arquivo ou o diretório mudou depois da pré-visualização. Pré-visualize de novo.",
  });
}
