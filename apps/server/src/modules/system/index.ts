import type { ServerModule } from "../../core/modules/types.ts";
import { createIpAllowlist } from "./ip-allowlist.ts";
import { m001 } from "./migrations/001.ts";
import { systemOnRestore } from "./restore-hook.ts";
import { type DiskProbe, statfsProbe, systemRoutes } from "./routes.ts";
import { createSettingsService } from "./service.ts";
import { settingsRoutes } from "./settings.routes.ts";

export interface SystemModuleOptions {
  /** Medição de disco do health; injetável nos testes (`disk: low` simulado). */
  diskProbe?: DiskProbe;
}

/**
 * Módulo `system`: configurações tipadas e health. As histórias acrescentam rotas
 * (configurações T069a/T106, site público T105).
 */
export function createSystemModule(opts: SystemModuleOptions = {}): ServerModule {
  return {
    name: "system",
    migrations: [m001],
    resources: [
      {
        id: "system.settings",
        label: "Configurações do sistema",
        actions: ["view", "edit"],
        ownable: false,
        areaScoped: false,
        adminOnly: true,
      },
    ],
    services: (ctx) => createSettingsService(ctx),
    backup: { onRestore: systemOnRestore },
    providers: (ctx) => ({ ipAllowlist: createIpAllowlist(ctx) }),
    routes: (r, ctx) => {
      systemRoutes(r, ctx, opts.diskProbe ?? statfsProbe);
      settingsRoutes(r, ctx);
    },
  };
}

export const systemModule: ServerModule = createSystemModule();
