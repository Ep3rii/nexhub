import type {
  DepartmentCreate,
  DepartmentDto,
  DepartmentPage,
  DepartmentPatch,
  DirectoryListQuery,
  DirectorySaved,
} from "@nexhub/shared";
import { auditDiff } from "../../core/audit-diff.ts";
import type { DirectoryActor } from "./actor.ts";
import { departmentAuditFields } from "./audit-fields.ts";
import { toDepartmentDto } from "./dto.ts";
import {
  type DirectoryItemStore,
  requireDirectoryRow,
  requireDirectoryVersion,
  requireFreeKey,
} from "./item-store.ts";
import type { DirectoryLinkChecks } from "./link-checks.ts";
import { selectDirectoryPage } from "./list-page.ts";
import type { DepartmentRow, DirectoryRepo } from "./repo.ts";

function departmentSearchTexts(row: DepartmentRow): Array<string | null> {
  return [row.name, row.acronym, row.phone, row.extension, row.email, row.manager];
}

export function createDirectoryDepartmentsService(
  repo: DirectoryRepo,
  store: DirectoryItemStore,
  links: DirectoryLinkChecks,
) {
  return {
    listDepartments(query: DirectoryListQuery): DepartmentPage {
      const { rows, ...page } = selectDirectoryPage(repo.departments(), query, departmentSearchTexts);
      return { items: rows.map(toDepartmentDto), ...page };
    },

    getDepartment(id: number): DepartmentDto {
      return toDepartmentDto(requireDirectoryRow("departments", repo.department(id)));
    },

    createDepartment(actor: DirectoryActor, input: DepartmentCreate): DirectorySaved {
      return store.inTransaction(() => {
        requireFreeKey("departments", repo.acronyms(), input.acronym);
        links.requireDepartment("parentId", input.parentId);
        links.requireCategoryOfKind("department", input.categoryId);
        links.requireActiveArea(input.areaId);
        const id = store.insert("departments", input);
        store.audit(actor, "department.create", id, { sigla: input.acronym });
        return { id, version: 1 };
      });
    },

    updateDepartment(actor: DirectoryActor, id: number, patch: DepartmentPatch): DirectorySaved {
      const { version, ...changes } = patch;
      return store.inTransaction(() => {
        const before = requireDirectoryVersion("departments", repo.department(id), version);
        if (changes.acronym !== undefined) {
          requireFreeKey("departments", repo.acronyms(), changes.acronym, id);
        }
        links.requireDepartment("parentId", changes.parentId);
        links.refuseDepartmentCycle(id, changes.parentId);
        links.requireCategoryOfKind("department", changes.categoryId);
        links.requireActiveArea(changes.areaId, before.area_id);
        store.update("departments", id, changes, version);
        const after = requireDirectoryRow("departments", repo.department(id));
        store.audit(actor, "department.update", id, {
          sigla: after.acronym,
          alteracoes: auditDiff(departmentAuditFields(before), departmentAuditFields(after)),
        });
        return { id, version: after.version };
      });
    },

    /** Os filhos e os sistemas vinculados ficam sem vínculo (`ON DELETE SET NULL`). */
    deleteDepartment(actor: DirectoryActor, id: number, version: number): void {
      store.inTransaction(() => {
        const row = requireDirectoryVersion("departments", repo.department(id), version);
        store.remove("departments", id, version);
        store.audit(actor, "department.delete", id, { sigla: row.acronym });
      });
    },
  };
}
