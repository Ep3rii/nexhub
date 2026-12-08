import type { ErrorReason } from "@nexhub/shared";
import type { DirectoryKind } from "@nexhub/shared/schemas/directory";
import { ApiError } from "../../api/client.ts";

/** Recusas do diretório (contracts/api.md, "Diretório") em mensagens que dizem o que fazer. */

export type DirectoryEntity = DirectoryKind | "category";

const NAME_TAKEN: Record<DirectoryEntity, string> = {
  department: "Já existe um departamento com este nome. Use outro.",
  system: "Já existe um sistema com este nome. Use outro.",
  category: "Já existe uma categoria deste tipo com este nome. Use outro.",
};

/** Recusa ligada a um campo do formulário: campo e mensagem. */
function fieldError(reason: ErrorReason | undefined, entity: DirectoryEntity): [string, string] | null {
  switch (reason) {
    case "acronym_taken":
      return ["acronym", "Já existe um departamento com esta sigla. Use outra."];
    case "name_taken":
      return ["name", NAME_TAKEN[entity]];
    case "category_kind":
      return [
        "categoryId",
        `Esta categoria não é de ${entity === "system" ? "sistemas" : "departamentos"}. Escolha outra.`,
      ];
    case "department_cycle":
      return [
        "parentId",
        "O departamento superior não pode ser o próprio departamento nem um que já esteja abaixo dele.",
      ];
    default:
      return null;
  }
}

const MESSAGES: Partial<Record<ErrorReason, string>> = {
  category_in_use:
    "Esta categoria ainda tem itens. Mude a categoria deles (ou deixe-os sem categoria) e tente de novo.",
  order_mismatch:
    "A lista mudou enquanto você reordenava, e a ordem não foi gravada. A lista foi atualizada: confira e tente de novo.",
  version_mismatch:
    "Outra pessoa alterou este item, e a sua ação não foi feita. A lista foi atualizada: confira e tente de novo.",
};

/** Executa uma chamada da API trocando a recusa conhecida pela mensagem do diretório. */
export async function explain<T>(entity: DirectoryEntity, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    const field = fieldError(err.reason, entity);
    const message = err.reason ? MESSAGES[err.reason] : undefined;
    if (!field && !message) throw err;
    throw new ApiError({
      status: err.status,
      code: err.code,
      reason: err.reason,
      ref: err.ref,
      message: field?.[1] ?? message ?? err.message,
      fields: field ? { [field[0]]: field[1] } : undefined,
    });
  }
}

/** Primeira mensagem de cada campo de uma validação local. */
export function issuesByField(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? "");
    out[key] ??= i.message;
  }
  return out;
}
