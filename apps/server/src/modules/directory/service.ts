import type { DirectoryAreaOptions } from "@nexhub/shared";
import type { CoreContext } from "../../core/modules/types.ts";
import type { AccessService } from "../service-contracts.ts";
import { createDirectoryCategoriesService } from "./categories.service.ts";
import { createDirectoryCsvExportService } from "./csv-export.service.ts";
import { createDirectoryCsvImportService } from "./csv-import.service.ts";
import { createDirectoryDepartmentsService } from "./departments.service.ts";
import { createDirectoryItemStore } from "./item-store.ts";
import { createDirectoryLinkChecks, type ListActiveAreas } from "./link-checks.ts";
import { createDirectoryOrderService } from "./order.service.ts";
import { createDirectoryRepo } from "./repo.ts";
import { createDirectorySystemsService } from "./systems.service.ts";
import { createDirectoryVisibilityService } from "./visibility.service.ts";

/**
 * Serviço do diretório (T128; FR-027, FR-035): categorias, departamentos, sistemas, ordem,
 * visibilidade dos campos, exportação e importação em CSV. Cada escrita confere as regras, grava e
 * audita na mesma transação, com `version` otimista. A área do departamento é só um vínculo:
 * `directory.entries` não tem restrição por área (data-model.md, "Permissões"), então a permissão é
 * conferida pela guarda da rota. Só a importação confere também no serviço, conforme o plano.
 */
export function createDirectoryService(
  ctx: Pick<CoreContext, "db" | "clock" | "audit" | "service" | "authz">,
) {
  const listActiveAreas: ListActiveAreas = () => ctx.service<AccessService>("access").listActiveAreas();
  const repo = createDirectoryRepo(() => ctx.db.get());
  const store = createDirectoryItemStore(ctx, repo);
  const links = createDirectoryLinkChecks(repo, listActiveAreas);

  return {
    areaOptions(): DirectoryAreaOptions {
      return { items: listActiveAreas() };
    },
    ...createDirectoryCategoriesService(repo, store),
    ...createDirectoryDepartmentsService(repo, store, links),
    ...createDirectorySystemsService(repo, store, links),
    ...createDirectoryOrderService(repo, store),
    ...createDirectoryVisibilityService(repo, store),
    ...createDirectoryCsvExportService(repo, store, ctx.clock),
    ...createDirectoryCsvImportService(repo, store, ctx.authz),
  };
}

export type DirectoryService = ReturnType<typeof createDirectoryService>;
