import type { ServerModule } from "../../core/modules/types.ts";
import type { SessionService, SiteService } from "../service-contracts.ts";
import { directoryBlockValidator } from "./block-validator.ts";
import { directoryCsvRoutes } from "./csv.routes.ts";
import { m001 } from "./migrations/001.ts";
import { publicDirectoryRoutes } from "./public.routes.ts";
import { createDirectoryRepo } from "./repo.ts";
import { directoryRoutes } from "./routes.ts";
import { createDirectoryService } from "./service.ts";

/**
 * Módulo `directory` (fase 002; data-model.md, "Permissões"): departamentos, sistemas,
 * categorias e visibilidade dos campos. Os `defaultGrants` valem só no primeiro registro do
 * recurso; o Editor recebe `delete: all` no diretório (P12, FR-034).
 */
export function createDirectoryModule(): ServerModule {
  return {
    name: "directory",
    migrations: [m001],
    resources: [
      {
        id: "directory.entries",
        label: "Diretório",
        actions: ["view", "create", "edit", "delete"],
        ownable: false,
        areaScoped: false,
        defaultGrants: {
          editor: [
            { action: "view", scope: "all" },
            { action: "create", scope: "all" },
            { action: "edit", scope: "all" },
            { action: "delete", scope: "all" },
          ],
        },
      },
      {
        id: "directory.settings",
        label: "Visibilidade do diretório",
        actions: ["view", "edit"],
        ownable: false,
        areaScoped: false,
        adminOnly: true,
      },
    ],
    // FR-023b da 001: área com departamentos não pode ser excluída.
    providers: (ctx) => ({
      areaUsage: [
        {
          countItemsInArea: async (areaId) => {
            const row = ctx.db
              .prepare("SELECT COUNT(*) AS n FROM directory_departments WHERE area_id = ?")
              .get(areaId) as { n: number } | undefined;
            return Number(row?.n ?? 0);
          },
        },
      ],
    }),
    routes: (r, ctx) => {
      const directory = createDirectoryService(ctx);
      directoryRoutes(r, directory);
      directoryCsvRoutes(r, directory);
      publicDirectoryRoutes(
        r,
        createDirectoryRepo(() => ctx.db.get()),
      );
    },
    onBoot(ctx) {
      // Categorias do bloco `Directory`: o `site` não conhece este módulo (Constituição III).
      const repo = createDirectoryRepo(() => ctx.db.get());
      ctx.service<SiteService>("site").registerBlockValidator("Directory", directoryBlockValidator(repo));
      // Demanda de login no site (research R15): algum campo do diretório visível só com login.
      ctx
        .service<SessionService>("auth")
        .registerPublicLoginDemand(
          () =>
            ctx.db
              .prepare("SELECT 1 AS x FROM directory_field_visibility WHERE visibility = 'login' LIMIT 1")
              .get() !== undefined,
        );
    },
  };
}

export const directoryModule: ServerModule = createDirectoryModule();
