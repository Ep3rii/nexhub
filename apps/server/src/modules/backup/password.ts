import { rotate } from "../../core/crypto/backup-keyring.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";

/**
 * Troca da senha de backup (T092, FR-042b): exige a senha atual, gera um novo par de chaves e
 * recifra o cofre com todas as chaves sob a senha nova. A senha nunca é guardada.
 * Senha atual errada → `400 validation/bad_backup_password` (a rota audita).
 */
export async function changeBackupPassword(
  ctx: Pick<CoreContext, "service" | "clock">,
  currentPassword: string,
  newPassword: string,
  updatedBy: number,
): Promise<void> {
  const settings = ctx.service<SettingsService>("system");
  const { value: keyring, version } = settings.get("backup.keyring");
  if (currentPassword === newPassword) {
    throw new AppError("validation", {
      message: "A senha nova deve ser diferente da atual.",
      fields: { newPassword: "A senha nova deve ser diferente da atual." },
    });
  }
  const rotated = await rotate(keyring, currentPassword, newPassword, ctx.clock());
  // controle otimista: duas trocas simultâneas → a segunda recebe 409
  settings.set("backup.keyring", rotated, { expectedVersion: version, updatedBy });
}
