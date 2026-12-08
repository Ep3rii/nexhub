import type { DirectoryKind } from "@nexhub/shared/schemas/directory";
import type {
  DirectoryVisibility,
  DirectoryVisibilitySettings,
} from "@nexhub/shared/schemas/directory-visibility";

/** Regras da tela "Visibilidade dos campos" (T135), sem React: o que mudou e o que enviar. */

export const DIRECTORY_KINDS = ["department", "system"] as const satisfies readonly DirectoryKind[];

export const VISIBILITY_LABELS: Record<DirectoryVisibility, string> = {
  public: "Todos",
  login: "Só com login",
  hidden: "Ninguém",
};

export const KIND_LABELS: Record<DirectoryKind, string> = {
  department: "Departamentos",
  system: "Sistemas",
};

export interface VisibilityRow {
  /** Chave da linha e id do controle: `department-extension`. */
  id: string;
  entity: DirectoryKind;
  field: string;
  label: string;
  visibility: DirectoryVisibility;
  version: number;
}

/** Escolhas ainda não salvas, por id da linha. Nunca guarda uma escolha igual à gravada. */
export type UnsavedChoices = Readonly<Record<string, DirectoryVisibility>>;

export interface ForeignChange {
  row: VisibilityRow;
  previous: DirectoryVisibility;
}

export function visibilityRows(settings: DirectoryVisibilitySettings): VisibilityRow[] {
  return DIRECTORY_KINDS.flatMap((entity) =>
    settings[entity].map((setting) => ({ ...setting, entity, id: `${entity}-${setting.field}` })),
  );
}

/**
 * Retira as escolhas iguais às gravadas. Se ficassem, uma mudança posterior de outra pessoa faria
 * delas uma alteração que ninguém pediu.
 */
export function keepUnsaved(rows: readonly VisibilityRow[], choices: UnsavedChoices): UnsavedChoices {
  const unsaved = rows.flatMap((row) => {
    const choice = choices[row.id];
    return choice !== undefined && choice !== row.visibility ? [[row.id, choice] as const] : [];
  });
  return Object.fromEntries(unsaved);
}

/** Itens do `PUT /directory/visibility`: só as linhas alteradas, com a versão lida. */
export function changedItems(
  rows: readonly VisibilityRow[],
  choices: UnsavedChoices,
): Pick<VisibilityRow, "entity" | "field" | "visibility" | "version">[] {
  return rows.flatMap(({ id, entity, field, version }) => {
    const visibility = choices[id];
    return visibility === undefined ? [] : [{ entity, field, visibility, version }];
  });
}

/** O que outra pessoa mudou entre duas leituras. */
export function foreignChanges(
  before: readonly VisibilityRow[],
  latest: readonly VisibilityRow[],
): ForeignChange[] {
  const previousById = new Map(before.map((row) => [row.id, row.visibility]));
  return latest.flatMap((row) => {
    const previous = previousById.get(row.id);
    return previous === undefined || previous === row.visibility ? [] : [{ row, previous }];
  });
}
