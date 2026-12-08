import type { AuthUser } from "../../core/modules/types.ts";

/** Quem faz a escrita, para a auditoria. */
export interface DirectoryActor {
  user: AuthUser;
  ip?: string | undefined;
}
