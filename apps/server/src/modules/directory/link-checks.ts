import type { DirectoryAreaOptions, DirectoryKind } from "@nexhub/shared";
import { DIRECTORY_NOT_FOUND, directoryFieldError } from "./errors.ts";
import type { DirectoryRepo } from "./repo.ts";

type OptionalId = number | null | undefined;
export type ListActiveAreas = () => DirectoryAreaOptions["items"];

/** Conferência dos vínculos de um item: categoria, departamento e área. Sem vínculo, nada a conferir. */
export function createDirectoryLinkChecks(repo: DirectoryRepo, listActiveAreas: ListActiveAreas) {
  return {
    requireCategoryOfKind(kind: DirectoryKind, categoryId: OptionalId): void {
      if (categoryId === null || categoryId === undefined) return;
      const category = repo.category(categoryId);
      if (!category) throw directoryFieldError("categoryId", DIRECTORY_NOT_FOUND.categories);
      if (category.kind === kind) return;
      throw directoryFieldError("categoryId", "Essa categoria é de outro tipo de item.", "category_kind");
    },

    requireDepartment(field: "parentId" | "departmentId", departmentId: OptionalId): void {
      if (departmentId === null || departmentId === undefined) return;
      if (!repo.department(departmentId)) throw directoryFieldError(field, DIRECTORY_NOT_FOUND.departments);
    },

    /** Sobe a partir do novo superior; se chega ao próprio departamento, é ciclo. */
    refuseDepartmentCycle(departmentId: number, newParentId: OptionalId): void {
      const visited = new Set<number>();
      let ancestorId = newParentId ?? null;
      while (ancestorId !== null && !visited.has(ancestorId)) {
        if (ancestorId === departmentId) {
          throw directoryFieldError(
            "parentId",
            "O departamento superior não pode ser ele mesmo nem um subordinado dele.",
            "department_cycle",
          );
        }
        visited.add(ancestorId);
        ancestorId = repo.parentOf(ancestorId);
      }
    },

    /** Vínculo novo só com área ativa; o vínculo atual com uma área desativada depois pode ficar. */
    requireActiveArea(areaId: OptionalId, currentAreaId: number | null = null): void {
      if (areaId === null || areaId === undefined || areaId === currentAreaId) return;
      const isActive = listActiveAreas().some((area) => area.id === areaId);
      if (!isActive) throw directoryFieldError("areaId", "Escolha uma área ativa.");
    },
  };
}

export type DirectoryLinkChecks = ReturnType<typeof createDirectoryLinkChecks>;
