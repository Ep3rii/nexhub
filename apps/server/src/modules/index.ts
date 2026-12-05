import type { ServerModule } from "../core/modules/types.ts";
import { createAccessModule } from "./access/index.ts";
import type { UsersServiceOptions } from "./access/users.service.ts";
import { auditModule } from "./audit/index.ts";
import { type AuthModuleOptions, createAuthModule } from "./auth/index.ts";
import { type BackupModuleOptions, createBackupModule } from "./backup/index.ts";
import { createDirectoryModule } from "./directory/index.ts";
import { createSiteModule } from "./site/index.ts";
import { createSystemModule, type SystemModuleOptions } from "./system/index.ts";

export interface ModuleOptions {
  access?: UsersServiceOptions;
  system?: SystemModuleOptions;
  auth?: AuthModuleOptions;
  backup?: BackupModuleOptions;
}

/**
 * Módulos do produto, na ordem de boot. Único ponto que conhece todos os módulos; o núcleo
 * recebe a lista pronta (Constituição III). Novos módulos (backup, histórias futuras) entram aqui.
 */
export function productModules(opts: ModuleOptions = {}): ServerModule[] {
  return [
    createSystemModule(opts.system),
    auditModule,
    createAccessModule(opts.access),
    createAuthModule(opts.auth),
    createBackupModule(opts.backup),
    createSiteModule(),
    createDirectoryModule(),
  ];
}
