import type {
  DirectoryListQuery,
  DirectorySaved,
  SystemCreate,
  SystemDto,
  SystemPage,
  SystemPatch,
} from "@nexhub/shared";
import { auditDiff } from "../../core/audit-diff.ts";
import type { DirectoryActor } from "./actor.ts";
import { systemAuditFields } from "./audit-fields.ts";
import { toSystemDto } from "./dto.ts";
import {
  type DirectoryItemStore,
  requireDirectoryRow,
  requireDirectoryVersion,
  requireFreeKey,
} from "./item-store.ts";
import type { DirectoryLinkChecks } from "./link-checks.ts";
import { selectDirectoryPage } from "./list-page.ts";
import type { DirectoryRepo, SystemRow } from "./repo.ts";

function systemSearchTexts(row: SystemRow): Array<string | null> {
  return [row.name, row.url, row.description];
}

export function createDirectorySystemsService(
  repo: DirectoryRepo,
  store: DirectoryItemStore,
  links: DirectoryLinkChecks,
) {
  return {
    listSystems(query: DirectoryListQuery): SystemPage {
      const { rows, ...page } = selectDirectoryPage(repo.systems(), query, systemSearchTexts);
      return { items: rows.map(toSystemDto), ...page };
    },

    getSystem(id: number): SystemDto {
      return toSystemDto(requireDirectoryRow("systems", repo.system(id)));
    },

    createSystem(actor: DirectoryActor, input: SystemCreate): DirectorySaved {
      return store.inTransaction(() => {
        requireFreeKey("systems", repo.systemNames(), input.name);
        links.requireCategoryOfKind("system", input.categoryId);
        links.requireDepartment("departmentId", input.departmentId);
        const id = store.insert("systems", input);
        store.audit(actor, "system.create", id, { nome: input.name });
        return { id, version: 1 };
      });
    },

    updateSystem(actor: DirectoryActor, id: number, patch: SystemPatch): DirectorySaved {
      const { version, ...changes } = patch;
      return store.inTransaction(() => {
        const before = requireDirectoryVersion("systems", repo.system(id), version);
        if (changes.name !== undefined) requireFreeKey("systems", repo.systemNames(), changes.name, id);
        links.requireCategoryOfKind("system", changes.categoryId);
        links.requireDepartment("departmentId", changes.departmentId);
        store.update("systems", id, changes, version);
        const after = requireDirectoryRow("systems", repo.system(id));
        store.audit(actor, "system.update", id, {
          nome: after.name,
          alteracoes: auditDiff(systemAuditFields(before), systemAuditFields(after)),
        });
        return { id, version: after.version };
      });
    },

    deleteSystem(actor: DirectoryActor, id: number, version: number): void {
      store.inTransaction(() => {
        const row = requireDirectoryVersion("systems", repo.system(id), version);
        store.remove("systems", id, version);
        store.audit(actor, "system.delete", id, { nome: row.name });
      });
    },
  };
}
