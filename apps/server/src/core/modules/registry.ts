import type { ResourceDefinition } from "@nexhub/shared";
import { createAuthz } from "../authz/index.ts";
import type { Config } from "../config/index.ts";
import type { DbHandle } from "../db/connection.ts";
import { migrate } from "../db/migrator.ts";
import { validatePublicFiles } from "../http/public-files.ts";
import type { Logger } from "../log/index.ts";
import { createMaintenance } from "../maintenance/index.ts";
import {
  type CoreContext,
  type CoreProviders,
  type HttpMethod,
  type JobDefinition,
  type RegisteredPublicFiles,
  type ResourceRegistry,
  type RouteDefinition,
  type RouteHandler,
  type RouteOptions,
  type Router,
  SESSION_CHANNELS,
  type ServerModule,
} from "./types.ts";

export interface Core {
  ctx: CoreContext;
  modules: ServerModule[];
  routes: RouteDefinition[];
  jobs: JobDefinition[];
  /** União dos `backup.paths` declarados (diretórios relativos a data/). */
  backupPaths: string[];
  /** Fase 002: arquivos servidos fora de /api, montados por `buildApp`. */
  publicFiles: RegisteredPublicFiles[];
  /** Liga o agendador de jobs à plataforma (pausa durante a restauração). */
  bindScheduler(s: { pause(): void; resume(): void; reschedule(): void }): void;
}

export interface BootOptions {
  modules: ServerModule[];
  db: DbHandle;
  config: Config;
  logger: Logger;
  clock?: () => Date;
}

const MODULE_NAME = /^[a-z][a-z0-9]*$/;
const CHANNELS = new Set<string>(SESSION_CHANNELS);

function buildResourceRegistry(modules: ServerModule[]): ResourceRegistry {
  const map = new Map<string, ResourceDefinition>();
  for (const m of modules) {
    for (const r of m.resources ?? []) {
      if (!r.id.startsWith(`${m.name}.`)) {
        throw new Error(`Recurso "${r.id}" deve começar com o nome do módulo "${m.name}."`);
      }
      if (map.has(r.id)) throw new Error(`Recurso duplicado: ${r.id}`);
      if (r.actions.length === 0) throw new Error(`Recurso "${r.id}" sem ações`);
      map.set(r.id, Object.freeze({ ...r, actions: [...r.actions] }));
    }
  }
  return { get: (id) => map.get(id), all: () => [...map.values()] };
}

function accessKinds(opts: RouteOptions): number {
  const a = opts.access as Record<string, unknown>;
  return ["public", "authenticated", "adminOnly", "resource"].filter((k) => a[k] !== undefined).length;
}

const REQUIRED_PROVIDERS = ["sessionResolver", "permissionProvider", "auditSink", "ipAllowlist"] as const;

/**
 * Registra os módulos na ordem dada (ordem de boot): migrações → serviços → providers →
 * onBoot → rotas → jobs. O núcleo conhece apenas o contrato, nunca um módulo específico.
 */
export async function bootCore(opts: BootOptions): Promise<Core> {
  const { modules, db, config, logger } = opts;
  const clock = opts.clock ?? (() => new Date());

  const names = new Set<string>();
  for (const m of modules) {
    if (!MODULE_NAME.test(m.name)) throw new Error(`Nome de módulo inválido: ${m.name}`);
    if (names.has(m.name)) throw new Error(`Módulo duplicado: ${m.name}`);
    names.add(m.name);
  }

  const resources = buildResourceRegistry(modules);
  const services = new Map<string, unknown>();
  let providers: CoreProviders | null = null;
  const maintenance = createMaintenance(logger);
  let scheduler: { pause(): void; resume(): void; reschedule(): void } | null = null;
  const backupPaths = [...new Set(modules.flatMap((m) => m.backup?.paths ?? []))];
  for (const p of backupPaths) {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(p)) throw new Error(`Caminho de backup inválido: ${p}`);
  }

  const ctx: CoreContext = {
    db,
    config,
    logger,
    clock,
    get providers(): CoreProviders {
      if (!providers) throw new Error("Providers ainda não resolvidos (boot em andamento)");
      return providers;
    },
    audit: {
      record(event) {
        if (!providers) {
          logger.warn("evento de auditoria antes do boot descartado", { action: event.action });
          return;
        }
        providers.auditSink.record(event);
      },
    },
    resources,
    authz: undefined as unknown as CoreContext["authz"],
    service<T>(module: string): T {
      if (!services.has(module)) throw new Error(`Serviço do módulo "${module}" indisponível`);
      return services.get(module) as T;
    },
    maintenance,
    platform: {
      modules: () => modules,
      backupPaths: () => backupPaths,
      pauseJobs: () => scheduler?.pause(),
      resumeJobs: () => scheduler?.resume(),
      rescheduleJobs: () => scheduler?.reschedule(),
      async quiesce(reason, drainMs) {
        maintenance.enter(reason);
        scheduler?.pause();
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          maintenance.leave();
          scheduler?.resume();
        };
        return { idle: await maintenance.waitIdle(drainMs), release };
      },
    },
  };
  ctx.authz = createAuthz(ctx);

  migrate(
    db.get(),
    modules.map((m) => ({ module: m.name, migrations: m.migrations })),
    clock,
  );

  for (const m of modules) {
    if (m.services) services.set(m.name, m.services(ctx));
  }

  const merged: Partial<CoreProviders> = { areaUsage: [] };
  for (const m of modules) {
    const p = m.providers?.(ctx);
    if (!p) continue;
    for (const key of REQUIRED_PROVIDERS) {
      if (p[key]) {
        if (merged[key]) throw new Error(`Provider "${key}" fornecido por mais de um módulo`);
        (merged as Record<string, unknown>)[key] = p[key];
      }
    }
    if (p.areaUsage) merged.areaUsage!.push(...p.areaUsage);
  }
  const missing = REQUIRED_PROVIDERS.filter((k) => !merged[k]);
  if (missing.length) throw new Error(`Providers obrigatórios ausentes: ${missing.join(", ")}`);
  providers = merged as CoreProviders;

  for (const m of modules) await m.onBoot?.(ctx);

  const publicFiles: RegisteredPublicFiles[] = modules.flatMap((m) => {
    const list = typeof m.publicFiles === "function" ? m.publicFiles(ctx) : (m.publicFiles ?? []);
    return list.map((pf) => ({ ...pf, module: m.name }));
  });
  validatePublicFiles(publicFiles);

  const routes: RouteDefinition[] = [];
  const seen = new Set<string>();
  for (const m of modules) {
    if (!m.routes) continue;
    const add =
      (method: HttpMethod) =>
      (path: string, o: RouteOptions, handler: RouteHandler): void => {
        if (!path.startsWith("/")) throw new Error(`Rota deve começar com "/": ${path}`);
        if (accessKinds(o) !== 1) {
          throw new Error(`Rota ${method} ${path} deve declarar exatamente um tipo de acesso`);
        }
        if ("resource" in o.access) {
          const res = resources.get(o.access.resource);
          if (!res) throw new Error(`Rota ${method} ${path}: recurso desconhecido ${o.access.resource}`);
          if (!res.actions.includes(o.access.action)) {
            throw new Error(`Rota ${method} ${path}: ação ${o.access.action} não existe em ${res.id}`);
          }
        }
        if (o.bodyLimitBytes !== undefined) {
          if (!Number.isSafeInteger(o.bodyLimitBytes) || o.bodyLimitBytes < 1) {
            throw new Error(`Rota ${method} ${path}: bodyLimitBytes inválido`);
          }
          if (o.streamingBody) throw new Error(`Rota ${method} ${path}: bodyLimitBytes com streamingBody`);
        }
        if (o.sessionChannels !== undefined) {
          if (o.sessionChannels.length === 0 || o.sessionChannels.some((ch) => !CHANNELS.has(ch))) {
            throw new Error(`Rota ${method} ${path}: sessionChannels inválido`);
          }
        }
        const key = `${method} ${path}`;
        if (seen.has(key)) throw new Error(`Rota duplicada: ${key}`);
        seen.add(key);
        routes.push({ ...o, module: m.name, method, path, handler });
      };
    const router: Router = {
      get: add("GET"),
      post: add("POST"),
      put: add("PUT"),
      patch: add("PATCH"),
      delete: add("DELETE"),
    };
    m.routes(router, ctx);
  }

  const jobs: JobDefinition[] = [];
  for (const m of modules) jobs.push(...(m.jobs?.(ctx) ?? []));

  return {
    ctx,
    modules,
    routes,
    jobs,
    backupPaths,
    publicFiles,
    bindScheduler(s) {
      scheduler = s;
    },
  };
}
