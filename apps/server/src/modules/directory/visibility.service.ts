import {
  DIRECTORY_VISIBILITY_FIELDS,
  type DirectoryKind,
  type DirectoryVisibilitySettings,
  type DirectoryVisibilityUpdate,
} from "@nexhub/shared";
import type { DirectoryActor } from "./actor.ts";
import { directoryFieldError, directoryVersionMismatchError } from "./errors.ts";
import type { DirectoryItemStore } from "./item-store.ts";
import type { DirectoryRepo, VisibilityRow } from "./repo.ts";
import { DIRECTORY_FIELD_LABELS } from "./visibility-labels.ts";

type VisibilityUpdateItem = DirectoryVisibilityUpdate["items"][number];

const fieldKey = ({ entity, field }: Pick<VisibilityRow, "entity" | "field">): string => `${entity}.${field}`;

/** Duas escolhas para o mesmo campo: não há como saber qual vale. */
function requireDistinctFields(items: VisibilityUpdateItem[]): void {
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    const key = fieldKey(item);
    if (seen.has(key)) {
      throw directoryFieldError(
        `items.${index}.field`,
        `Campo repetido: ${key}. Envie cada campo uma vez só.`,
      );
    }
    seen.add(key);
  }
}

/** Quem vê cada campo do diretório no site (T129; FR-030). */
export function createDirectoryVisibilityService(repo: DirectoryRepo, store: DirectoryItemStore) {
  function storedRows(): Map<string, VisibilityRow> {
    return new Map(repo.visibility().map((row) => [fieldKey(row), row]));
  }

  /** A migração preenche a lista fechada: linha ausente é banco adulterado, não um estado a mostrar. */
  function requireRow(rows: Map<string, VisibilityRow>, key: string): VisibilityRow {
    const row = rows.get(key);
    if (!row) throw new Error(`directory_field_visibility sem a linha ${key}, esperada da migração 001`);
    return row;
  }

  function visibilitySettings(): DirectoryVisibilitySettings {
    const rows = storedRows();
    const settingsOf = (entity: DirectoryKind): DirectoryVisibilitySettings[DirectoryKind] => {
      const labels: Record<string, string> = DIRECTORY_FIELD_LABELS[entity];
      return DIRECTORY_VISIBILITY_FIELDS[entity].map((field) => {
        const { visibility, version } = requireRow(rows, fieldKey({ entity, field }));
        return { field, label: labels[field] ?? field, visibility, version };
      });
    };
    return { department: settingsOf("department"), system: settingsOf("system") };
  }

  return {
    visibilitySettings,

    /** Tudo ou nada. A `version` é conferida em todas as linhas; só as que mudam são gravadas. */
    updateVisibility(
      actor: DirectoryActor,
      { items }: DirectoryVisibilityUpdate,
    ): DirectoryVisibilitySettings {
      requireDistinctFields(items);
      return store.inTransaction(() => {
        const rows = storedRows();
        const compared = items.map((item) => ({ item, before: requireRow(rows, fieldKey(item)) }));
        if (compared.some(({ item, before }) => item.version !== before.version)) {
          throw directoryVersionMismatchError();
        }
        const changes = compared.filter(({ item, before }) => item.visibility !== before.visibility);
        if (changes.length === 0) return visibilitySettings();

        for (const { item } of changes) store.writeVisibility(actor, item);
        const alterados = changes.map(({ item, before }) => ({
          entidade: item.entity,
          campo: item.field,
          de: before.visibility,
          para: item.visibility,
        }));
        store.audit(actor, "visibility.update", null, { alterados }, "directory.settings");
        return visibilitySettings();
      });
    },
  };
}
