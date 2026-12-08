import type { DirectoryCollection, ErrorReason } from "@nexhub/shared";
import { AppError } from "../../core/http/errors.ts";

export const DIRECTORY_NOT_FOUND = {
  categories: "Categoria não encontrada.",
  departments: "Departamento não encontrado.",
  systems: "Sistema não encontrado.",
} as const satisfies Record<DirectoryCollection, string>;

const KEY_TAKEN = {
  categories: { reason: "name_taken", field: "name", message: "Já existe uma categoria com esse nome." },
  departments: {
    reason: "acronym_taken",
    field: "acronym",
    message: "Já existe um departamento com essa sigla.",
  },
  systems: { reason: "name_taken", field: "name", message: "Já existe um sistema com esse nome." },
} as const satisfies Record<DirectoryCollection, { reason: ErrorReason; field: string; message: string }>;

export function directoryKeyTakenError(collection: DirectoryCollection): AppError {
  const { reason, field, message } = KEY_TAKEN[collection];
  return new AppError("conflict", { reason, message, fields: { [field]: message } });
}

export function directoryFieldError(field: string, message: string, reason?: ErrorReason): AppError {
  return new AppError("validation", {
    message,
    fields: { [field]: message },
    ...(reason ? { reason } : {}),
  });
}

export function directoryVersionMismatchError(): AppError {
  return new AppError("conflict", { reason: "version_mismatch" });
}
