import type { DirectoryCollection } from "@nexhub/shared";
import { transaction } from "../../core/db/connection.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { DirectoryActor } from "./actor.ts";
import { DIRECTORY_NOT_FOUND, directoryKeyTakenError, directoryVersionMismatchError } from "./errors.ts";
import type { DirectoryRepo, KeyRow, Values, VisibilityRow } from "./repo.ts";
import { foldUniqueKey } from "./text-folding.ts";

type AuditResource = "directory.entries" | "directory.settings";

export function requireDirectoryRow<Row>(collection: DirectoryCollection, row: Row | undefined): Row {
  if (!row) throw new AppError("not_found", { message: DIRECTORY_NOT_FOUND[collection] });
  return row;
}

/** Item atual, na `version` que a pessoa tem; outra → `409 version_mismatch`. */
export function requireDirectoryVersion<Row extends { version: number }>(
  collection: DirectoryCollection,
  row: Row | undefined,
  version: number,
): Row {
  const currentRow = requireDirectoryRow(collection, row);
  if (currentRow.version !== version) throw directoryVersionMismatchError();
  return currentRow;
}

export function requireFreeKey(
  collection: DirectoryCollection,
  usedKeys: KeyRow[],
  wantedKey: string,
  exceptId?: number,
): void {
  const folded = foldUniqueKey(wantedKey);
  const isTaken = usedKeys.some((used) => used.id !== exceptId && foldUniqueKey(used.key) === folded);
  if (isTaken) throw directoryKeyTakenError(collection);
}

/** Última barreira: a violação do UNIQUE vira a mesma recusa da conferência, nunca `500`. */
function translateUniqueViolation<T>(collection: DirectoryCollection, write: () => T): T {
  try {
    return write();
  } catch (error) {
    if (String(error).includes("UNIQUE")) throw directoryKeyTakenError(collection);
    throw error;
  }
}

/** Escrita do diretório: transação, relógio, `version` otimista dos itens e auditoria. */
export function createDirectoryItemStore(
  ctx: Pick<CoreContext, "db" | "clock" | "audit">,
  repo: DirectoryRepo,
) {
  const now = (): string => ctx.clock().toISOString();

  return {
    inTransaction<T>(write: () => T): T {
      return transaction(ctx.db.get(), write);
    },

    insert<C extends DirectoryCollection>(collection: C, values: Values<C>): number {
      return translateUniqueViolation(collection, () => repo.insert(collection, values, now()));
    },

    update<C extends DirectoryCollection>(
      collection: C,
      id: number,
      values: Values<C>,
      version: number,
    ): void {
      const updated = translateUniqueViolation(collection, () =>
        repo.update(collection, id, values, version, now()),
      );
      if (!updated) throw directoryVersionMismatchError();
    },

    remove(collection: DirectoryCollection, id: number, version: number): void {
      if (!repo.delete(collection, id, version)) throw directoryVersionMismatchError();
    },

    writeOrder(collection: DirectoryCollection, ids: number[]): void {
      repo.writeOrder(collection, ids, now());
    },

    writeVisibility(actor: DirectoryActor, row: VisibilityRow): void {
      repo.updateVisibility(row, actor.user.id, now());
    },

    audit(
      actor: DirectoryActor,
      action: string,
      itemId: number | null,
      summary: Record<string, unknown>,
      resource: AuditResource = "directory.entries",
    ): void {
      ctx.audit.record({
        userId: actor.user.id,
        username: actor.user.username,
        action: `directory.${action}`,
        resource,
        ...(itemId !== null ? { itemId: String(itemId) } : {}),
        outcome: "success",
        summary,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    },
  };
}

export type DirectoryItemStore = ReturnType<typeof createDirectoryItemStore>;
