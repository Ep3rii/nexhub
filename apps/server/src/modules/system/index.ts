import type { ServerModule } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { createSettingsService } from "./service.ts";

/**
 * Módulo `system`: configurações tipadas. As histórias acrescentam rotas
 * (health T044, configurações T069a/T106, site público T105).
 */
export const systemModule: ServerModule = {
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
};
