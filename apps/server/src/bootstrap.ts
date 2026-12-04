import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Config } from "./core/config/index.ts";
import { assertBackupPassword, generateKeyring } from "./core/crypto/backup-keyring.ts";
import { DbHandle } from "./core/db/connection.ts";
import { journalPath } from "./core/db/restore-journal.ts";
import { AppError } from "./core/http/errors.ts";
import type { Logger } from "./core/log/index.ts";
import { bootCore } from "./core/modules/registry.ts";
import type { ServerModule } from "./core/modules/types.ts";
import { productModules } from "./modules/index.ts";
import type { AccessService, SettingsService } from "./modules/service-contracts.ts";

/**
 * Modo `--bootstrap` do servidor empacotado (T048, contracts/cli.md): chamado pelo `setup.mjs`
 * com os dados em JSON pela entrada padrão (senhas nunca em argumentos). Idempotente: aplica as
 * migrações sempre; cria o administrador, o nome do site e o keyring de backup só se ainda não
 * existirem (FR-005).
 */

export const DB_FILE = join("db", "app.sqlite");

/** Campos opcionais: numa reexecução com tudo criado, nenhuma senha é necessária. */
export const bootstrapInputSchema = z.object({
  siteName: z.string().trim().min(1).max(120).optional(),
  admin: z
    .object({
      username: z.string(),
      displayName: z.string(),
      password: z.string(),
    })
    .optional(),
  backupPassword: z.string().optional(),
});
export type BootstrapInput = z.infer<typeof bootstrapInputSchema>;

export interface BootstrapResult {
  migrated: boolean;
  adminCreated: boolean;
  siteNameSet: boolean;
  keyringCreated: boolean;
}

export class BootstrapError extends Error {
  readonly fields: Record<string, string>;
  constructor(message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "BootstrapError";
    this.fields = fields;
  }
}

export interface BootstrapOptions {
  config: Config;
  logger: Logger;
  input: BootstrapInput;
  modules?: ServerModule[];
}

export async function runBootstrap({
  config,
  logger,
  input,
  modules,
}: BootstrapOptions): Promise<BootstrapResult> {
  if (existsSync(journalPath(config.dataDir))) {
    throw new BootstrapError(
      "Há uma restauração pendente (data/restore.journal). Inicie o serviço uma vez para concluí-la ou desfazê-la.",
    );
  }
  mkdirSync(join(config.dataDir, "db"), { recursive: true });
  const db = new DbHandle({ path: join(config.dataDir, DB_FILE) });
  try {
    const core = await bootCore({ modules: modules ?? productModules(), db, config, logger });
    const access = core.ctx.service<AccessService>("access");
    const settings = core.ctx.service<SettingsService>("system");
    const result: BootstrapResult = {
      migrated: true,
      adminCreated: false,
      siteNameSet: false,
      keyringCreated: false,
    };

    const needsAdmin = access.countActiveAdmins() === 0;
    const needsKeyring = settings.tryGet("backup.keyring") === undefined;

    // valida tudo antes de gravar qualquer coisa
    const missing: Record<string, string> = {};
    if (needsAdmin && !input.admin) missing.admin = "Informe usuário, nome e senha do administrador.";
    if (needsAdmin && !input.siteName) missing.siteName = "Informe o nome do site.";
    if (needsKeyring && input.backupPassword === undefined)
      missing.backupPassword = "Informe a senha de backup.";
    if (Object.keys(missing).length > 0) throw new BootstrapError("Dados do bootstrap incompletos.", missing);

    if (needsKeyring) {
      try {
        assertBackupPassword(input.backupPassword as string);
      } catch (err) {
        if (err instanceof AppError) {
          throw new BootstrapError(err.message, { backupPassword: err.message });
        }
        throw err;
      }
    }

    if (needsAdmin && input.admin) {
      try {
        await access.createUser({
          username: input.admin.username,
          displayName: input.admin.displayName,
          password: input.admin.password,
          roleId: access.adminRoleId(),
        });
      } catch (err) {
        if (err instanceof AppError) {
          throw new BootstrapError(
            err.message,
            Object.fromEntries(Object.entries(err.fields ?? {}).map(([k, v]) => [`admin.${k}`, v])),
          );
        }
        throw err;
      }
      result.adminCreated = true;
      // o nome do site só é definido na primeira instalação; depois muda pelo painel
      settings.set("site.name", input.siteName as string);
      result.siteNameSet = true;
    }

    if (needsKeyring) {
      settings.set("backup.keyring", await generateKeyring(input.backupPassword as string));
      result.keyringCreated = true;
    }

    core.ctx.audit.record({
      userId: null,
      username: "instalador",
      action: "system.bootstrap",
      resource: "system",
      outcome: "success",
      summary: { ...result },
    });
    logger.info("bootstrap concluído", { ...result });
    return result;
  } finally {
    db.close();
  }
}

/** Lê toda a entrada padrão (JSON do setup.mjs). */
export async function readStdinJson(): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) throw new BootstrapError("Entrada vazia: o bootstrap espera um JSON pela entrada padrão.");
  try {
    return JSON.parse(text);
  } catch {
    throw new BootstrapError("Entrada inválida: o bootstrap espera um JSON pela entrada padrão.");
  }
}

/**
 * Quando executado como root no Linux, troca para a conta do serviço antes de abrir `data/`
 * (contracts/cli.md), para que nenhum arquivo fique com outro dono.
 */
export function dropToServiceUser(user = "modelo-intranet"): void {
  if (process.platform === "win32" || typeof process.getuid !== "function") return;
  if (process.getuid() !== 0) return;
  if (typeof process.setgid !== "function" || typeof process.setuid !== "function") return;
  try {
    // grupos suplementares primeiro: sem isso o processo manteria os do root (gid 0 e outros)
    const posix = process as NodeJS.Process & { initgroups?: (user: string, group: string) => void };
    if (typeof posix.initgroups === "function") posix.initgroups(user, user);
    else if (typeof process.setgroups === "function") process.setgroups([]);
    process.setgid(user);
    process.setuid(user);
  } catch {
    throw new BootstrapError(
      `Não foi possível trocar para a conta do serviço "${user}". Rode "node setup.mjs install" para criá-la.`,
    );
  }
}
