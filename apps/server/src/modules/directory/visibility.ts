import { DIRECTORY_VISIBILITY_FIELDS, type DirectoryKind, type DirectoryVisibility } from "@nexhub/shared";
import type { DirectoryField, PublicDirectory } from "@nexhub/shared/site/directory-public";
import type { SessionInfo } from "../../core/modules/types.ts";
import type { DirectoryRepo } from "./repo.ts";

/**
 * Visibilidade dos campos do diretório por quem vê (T129; FR-030, FR-047; research R17). A leitura e a
 * alteração pelo Administrador ficam em `visibility.service.ts`.
 *
 * Um campo que quem vê não pode ver não sai do servidor por nenhum caminho: nem no item, nem na
 * sigla de um departamento vinculado, nem na ordem, nem no resultado do filtro por categoria.
 */

export type Viewer = "anonymous" | "login";

/** Sessão válida de qualquer canal e sem troca de senha pendente (a mesma regra das páginas). */
export function viewerOf(session: SessionInfo | null): Viewer {
  return session && !session.user.mustChangePassword ? "login" : "anonymous";
}

/** Campos visíveis para quem vê. Linha ausente ou valor desconhecido = oculto. */
export function visibleFieldsFor(repo: DirectoryRepo, viewer: Viewer): PublicDirectory["visibility"] {
  const stored = new Map<string, DirectoryVisibility>(
    repo.visibility().map((row) => [`${row.entity}.${row.field}`, row.visibility]),
  );

  function visibleFieldsOf<Kind extends DirectoryKind>(
    kind: Kind,
  ): Partial<Record<DirectoryField<Kind>, "public" | "login">> {
    const visible: Partial<Record<DirectoryField<Kind>, "public" | "login">> = {};
    for (const field of DIRECTORY_VISIBILITY_FIELDS[kind] as readonly DirectoryField<Kind>[]) {
      const visibility = stored.get(`${kind}.${field}`);
      if (visibility === "public") visible[field] = visibility;
      if (visibility === "login" && viewer === "login") visible[field] = visibility;
    }
    return visible;
  }

  return { department: visibleFieldsOf("department"), system: visibleFieldsOf("system") };
}
