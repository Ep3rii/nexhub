import type { ServerModule } from "../core/modules/types.ts";
import { createAccessModule } from "./access/index.ts";
import type { UsersServiceOptions } from "./access/users.service.ts";
import { auditModule } from "./audit/index.ts";
import { authModule } from "./auth/index.ts";
import { systemModule } from "./system/index.ts";

export interface ModuleOptions {
  access?: UsersServiceOptions;
}

/**
 * Módulos do produto, na ordem de boot. Único ponto que conhece todos os módulos; o núcleo
 * recebe a lista pronta (Constituição III). Novos módulos (backup, histórias futuras) entram aqui.
 */
export function productModules(opts: ModuleOptions = {}): ServerModule[] {
  return [systemModule, auditModule, createAccessModule(opts.access), authModule];
}
