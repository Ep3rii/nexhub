import {
  DIRECTORY_POSITION_MAX,
  type DirectoryCategoryCreate,
  type DirectoryCategoryDto,
  type DirectoryCategoryPatch,
  type DirectoryKind,
  type DirectorySaved,
} from "@nexhub/shared";
import { auditDiff } from "../../core/audit-diff.ts";
import { AppError } from "../../core/http/errors.ts";
import type { DirectoryActor } from "./actor.ts";
import { byCategoryOrder } from "./display-order.ts";
import { toCategoryDto } from "./dto.ts";
import { type DirectoryItemStore, requireDirectoryVersion, requireFreeKey } from "./item-store.ts";
import type { DirectoryRepo } from "./repo.ts";

function categoryInUseError(itemCount: number): AppError {
  const items = itemCount === 1 ? "1 item" : `${itemCount} itens`;
  return new AppError("conflict", {
    reason: "category_in_use",
    message: `A categoria tem ${items}. Troque a categoria antes de excluir.`,
  });
}

export function createDirectoryCategoriesService(repo: DirectoryRepo, store: DirectoryItemStore) {
  function nextPosition(kind: DirectoryKind): number {
    const lastPosition = repo
      .categories()
      .filter((row) => row.kind === kind)
      .reduce((highest, row) => Math.max(highest, row.position), -1);
    return Math.min(lastPosition + 1, DIRECTORY_POSITION_MAX);
  }

  return {
    listCategories(kind?: DirectoryKind): { items: DirectoryCategoryDto[] } {
      const rows = repo.categories().filter((row) => kind === undefined || row.kind === kind);
      return { items: rows.sort(byCategoryOrder).map(toCategoryDto) };
    },

    /** Entra no fim da ordem do tipo. */
    createCategory(actor: DirectoryActor, input: DirectoryCategoryCreate): DirectorySaved {
      return store.inTransaction(() => {
        requireFreeKey("categories", repo.categoryNames(input.kind), input.name);
        const id = store.insert("categories", { ...input, position: nextPosition(input.kind) });
        store.audit(actor, "category.create", id, { tipo: input.kind, nome: input.name });
        return { id, version: 1 };
      });
    },

    updateCategory(actor: DirectoryActor, id: number, patch: DirectoryCategoryPatch): DirectorySaved {
      return store.inTransaction(() => {
        const before = requireDirectoryVersion("categories", repo.category(id), patch.version);
        requireFreeKey("categories", repo.categoryNames(before.kind), patch.name, id);
        store.update("categories", id, { name: patch.name }, patch.version);
        store.audit(actor, "category.update", id, {
          tipo: before.kind,
          alteracoes: auditDiff({ nome: before.name }, { nome: patch.name }),
        });
        return { id, version: patch.version + 1 };
      });
    },

    deleteCategory(actor: DirectoryActor, id: number, version: number): void {
      store.inTransaction(() => {
        const row = requireDirectoryVersion("categories", repo.category(id), version);
        if (row.item_count > 0) throw categoryInUseError(row.item_count);
        store.remove("categories", id, version);
        store.audit(actor, "category.delete", id, { tipo: row.kind, nome: row.name });
      });
    },
  };
}
