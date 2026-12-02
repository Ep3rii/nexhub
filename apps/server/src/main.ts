import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getConnInfo } from "@hono/node-server/conninfo";
import { type Config, ConfigError, loadConfig } from "./core/config/index.ts";
import { DbHandle } from "./core/db/connection.ts";
import { recoverRestore } from "./core/db/restore-journal.ts";
import { buildApp } from "./core/http/app.ts";
import { type RunningServer, startServer } from "./core/http/server.ts";
import { mountStatic } from "./core/http/static.ts";
import { Scheduler } from "./core/jobs/scheduler.ts";
import { createLogger, type Logger } from "./core/log/index.ts";
import { bootCore, type Core } from "./core/modules/registry.ts";
import type { ServerModule } from "./core/modules/types.ts";
import { productModules } from "./modules/index.ts";
import type { SettingsService } from "./modules/service-contracts.ts";
import { createJobStateStore } from "./modules/system/service.ts";

export const DB_RELATIVE_PATH = join("db", "app.sqlite");

export interface StartOptions {
  config: Config;
  logger: Logger;
  modules?: ServerModule[];
  /** Diretório do build do frontend; ausente ou sem index.html = não serve estáticos. */
  publicDir?: string;
  clock?: () => Date;
}

export interface RunningApp {
  core: Core;
  server: RunningServer;
  scheduler: Scheduler;
  stop(): Promise<void>;
}

/**
 * Sequência de boot (T026): recuperação do journal (só arquivos, antes do banco) → banco →
 * migrações/serviços/providers/rotas (bootCore) → servidor → jobs.
 */
export async function startApp(opts: StartOptions): Promise<RunningApp> {
  const { config, logger } = opts;
  mkdirSync(config.dataDir, { recursive: true });

  const recovery = recoverRestore(config.dataDir, logger);
  if (recovery !== "none") logger.warn("recuperação de restauração no boot", { outcome: recovery });

  mkdirSync(join(config.dataDir, "db"), { recursive: true });
  const db = new DbHandle({ path: join(config.dataDir, DB_RELATIVE_PATH) });
  try {
    const core = await bootCore({
      modules: opts.modules ?? productModules(),
      db,
      config,
      logger,
      ...(opts.clock ? { clock: opts.clock } : {}),
    });
    const app = buildApp(core, {
      remoteAddress: (c) => getConnInfo(c).remote.address,
      ...(opts.publicDir ? { mountStatic: (a) => mountStatic(a, opts.publicDir as string) } : {}),
    });
    const server = await startServer(app, config, logger);

    const scheduler = new Scheduler({
      logger,
      store: createJobStateStore(core.ctx.service<SettingsService>("system")),
      ...(opts.clock ? { clock: opts.clock } : {}),
    });
    for (const job of core.jobs) scheduler.add(job);
    scheduler.start();

    let stopping: Promise<void> | null = null;
    return {
      core,
      server,
      scheduler,
      stop() {
        stopping ??= (async () => {
          scheduler.stop();
          await server.close();
          db.close();
          logger.info("servidor encerrado");
        })();
        return stopping;
      },
    };
  } catch (err) {
    db.close();
    throw err;
  }
}

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

/** Ponto de entrada do processo: `node dist/server.mjs [--env=caminho/.env]`. */
async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  let config: Config;
  try {
    config = loadConfig(resolve(argValue("env") ?? ".env"));
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(78); // EX_CONFIG
    }
    throw err;
  }
  const logger = createLogger({ level: config.logLevel, dir: join(config.dataDir, "logs"), stdout: true });
  process.on("unhandledRejection", (err) => logger.error("promessa rejeitada sem tratamento", { err }));

  let running: RunningApp;
  try {
    running = await startApp({ config, logger, publicDir: join(here, "public") });
  } catch (err) {
    logger.error("falha no boot", { err });
    process.exit(1);
  }

  const shutdown = (signal: string) => {
    logger.info("desligando", { signal });
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    running.stop().then(
      () => process.exit(0),
      (err) => {
        logger.error("erro ao desligar", { err });
        process.exit(1);
      },
    );
  };
  for (const s of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) process.once(s, () => shutdown(s));
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  await main();
}
