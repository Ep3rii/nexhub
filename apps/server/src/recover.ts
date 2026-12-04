import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_IP_RANGES, type IpRange } from "@nexhub/shared";
import { BootstrapError, DB_FILE } from "./bootstrap.ts";
import type { Config } from "./core/config/index.ts";
import { DbHandle } from "./core/db/connection.ts";
import { journalPath } from "./core/db/restore-journal.ts";
import type { Logger } from "./core/log/index.ts";
import { bootCore } from "./core/modules/registry.ts";
import type { ServerModule } from "./core/modules/types.ts";
import { productModules } from "./modules/index.ts";
import type { AccessService, SessionService, SettingsService } from "./modules/service-contracts.ts";

/**
 * Modo `--recover <comando>` do servidor empacotado (T069c, FR-010b/FR-018, contracts/cli.md):
 * recuperação local de quem perdeu o acesso ao painel. Só quem tem acesso ao servidor (e ao
 * `.env`) consegue rodar; tudo fica na auditoria como "recuperação local".
 *
 * - `reset-ip-ranges`: volta `access.ipRanges` às faixas privadas padrão.
 * - `reset-admin-password --user=<usuário>`: senha temporária (troca obrigatória no próximo
 *   login) para um administrador ativo; encerra as sessões dele e desfaz o bloqueio de login.
 *
 * O servidor em execução percebe as mudanças sem reiniciar: as faixas são relidas quando a versão
 * da configuração muda e as sessões apagadas deixam de valer na próxima requisição.
 */

export const RECOVER_COMMANDS = ["reset-ip-ranges", "reset-admin-password"] as const;
export type RecoverCommand = (typeof RECOVER_COMMANDS)[number];

export type RecoverResult =
  | { command: "reset-ip-ranges"; ipRanges: IpRange[] }
  | { command: "reset-admin-password"; username: string; temporaryPassword: string; sessionsClosed: number };

export interface RecoverOptions {
  config: Config;
  logger: Logger;
  command: string;
  /** `reset-admin-password`: usuário do administrador. */
  username?: string | undefined;
  modules?: ServerModule[];
}

const ACTOR = "recuperação local";

export async function runRecover({
  config,
  logger,
  command,
  username,
  modules,
}: RecoverOptions): Promise<RecoverResult> {
  if (!(RECOVER_COMMANDS as readonly string[]).includes(command)) {
    throw new BootstrapError(
      `Comando de recuperação desconhecido: ${command}. Use: ${RECOVER_COMMANDS.join(", ")}.`,
    );
  }
  if (existsSync(journalPath(config.dataDir))) {
    throw new BootstrapError(
      "Há uma restauração pendente (data/restore.journal). Inicie o serviço uma vez para concluí-la ou desfazê-la.",
    );
  }
  if (!existsSync(join(config.dataDir, DB_FILE))) {
    throw new BootstrapError(
      `Banco não encontrado em ${config.dataDir}. Rode "node setup.mjs install" primeiro.`,
    );
  }
  if (command === "reset-admin-password" && !username?.trim()) {
    throw new BootstrapError("Informe o administrador com --user=<usuário>.", { user: "Obrigatório." });
  }

  mkdirSync(join(config.dataDir, "db"), { recursive: true });
  const db = new DbHandle({ path: join(config.dataDir, DB_FILE) });
  try {
    const core = await bootCore({ modules: modules ?? productModules(), db, config, logger });
    const { audit } = core.ctx;

    if (command === "reset-ip-ranges") {
      const settings = core.ctx.service<SettingsService>("system");
      const before = settings.get("access.ipRanges").value;
      settings.set("access.ipRanges", DEFAULT_IP_RANGES, { updatedBy: null });
      audit.record({
        userId: null,
        username: ACTOR,
        action: "settings.ip_ranges_reset",
        resource: "settings",
        itemId: "access.ipRanges",
        outcome: "success",
        summary: { antes: before.map((r) => r.cidr), depois: DEFAULT_IP_RANGES.map((r) => r.cidr) },
      });
      logger.warn("faixas de IP restauradas pela recuperação local");
      return { command: "reset-ip-ranges", ipRanges: DEFAULT_IP_RANGES };
    }

    // reset-admin-password
    const access = core.ctx.service<AccessService>("access");
    const sessions = core.ctx.service<SessionService>("auth");
    const name = (username as string).trim();
    const found = access.findForLogin(name);
    const user = found ? access.getAuthUser(found.id) : null;
    if (!found || !user || user.role.id !== access.adminRoleId()) {
      audit.record({
        userId: null,
        username: ACTOR,
        action: "auth.admin_password_reset",
        resource: "user",
        outcome: "denied",
        summary: { usuario: name, motivo: "nao_e_administrador" },
      });
      throw new BootstrapError(`"${name}" não é um administrador ativo.`, {
        user: "Administrador não encontrado.",
      });
    }
    const temporaryPassword = await access.resetTemporaryPassword(found.id);
    const sessionsClosed = sessions.invalidateUser(found.id);
    sessions.unlockUser(found.username);
    audit.record({
      userId: null,
      username: ACTOR,
      action: "auth.admin_password_reset",
      resource: "user",
      itemId: String(found.id),
      outcome: "success",
      summary: { usuario: found.username, sessoesEncerradas: sessionsClosed },
    });
    logger.warn("senha temporária gerada pela recuperação local", { userId: found.id });
    return { command: "reset-admin-password", username: found.username, temporaryPassword, sessionsClosed };
  } finally {
    db.close();
  }
}
