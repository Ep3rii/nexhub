import type { DirectoryCategoryOrder, DirectoryCollection, DirectoryItemOrder } from "@nexhub/shared";
import { AppError } from "../../core/http/errors.ts";
import type { DirectoryActor } from "./actor.ts";
import type { DirectoryItemStore } from "./item-store.ts";
import type { DirectoryRepo } from "./repo.ts";

function isSameIdSet(sentIds: number[], currentIds: number[]): boolean {
  const sent = new Set(sentIds);
  return (
    sent.size === sentIds.length && sent.size === currentIds.length && currentIds.every((id) => sent.has(id))
  );
}

export function createDirectoryOrderService(repo: DirectoryRepo, store: DirectoryItemStore) {
  return {
    /** `ids` tem de ser exatamente o conjunto atual do escopo, sem repetição. */
    reorder(
      actor: DirectoryActor,
      collection: DirectoryCollection,
      scope: DirectoryCategoryOrder["scope"] | DirectoryItemOrder["scope"],
      ids: number[],
    ): void {
      store.inTransaction(() => {
        if (!isSameIdSet(ids, repo.scopeIds(collection, scope))) {
          throw new AppError("conflict", {
            reason: "order_mismatch",
            message: "A lista mudou desde que foi aberta. Recarregue e ordene de novo.",
          });
        }
        store.writeOrder(collection, ids);
        store.audit(actor, "reorder", null, { colecao: collection, quantidade: ids.length });
      });
    },
  };
}
