import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { NONCE, secureHeaders } from "hono/secure-headers";
import { ZodError } from "zod";
import { DbClosedError } from "../db/connection.ts";
import { maintenanceMiddleware } from "../maintenance/index.ts";
import type { Core } from "../modules/registry.ts";
import type { AppEnv, RouteDefinition, SessionInfo } from "../modules/types.ts";
import { CidrList } from "./cidr.ts";
import { resolveClientIp } from "./client-ip.ts";
import { AppError } from "./errors.ts";
import { ipAllowlistMiddleware } from "./ip-allowlist.ts";
import { mountPublicFiles, publicFilesHeaders } from "./public-files.ts";
import { routeGuard, sessionMiddleware } from "./session-middleware.ts";

export const API_PREFIX = "/api/v1";
export const MAX_BODY_BYTES = 1024 * 1024;

export interface BuildAppOptions {
  /** Endereço remoto da conexão (o servidor Node injeta; testes podem simular). */
  remoteAddress?: (c: import("hono").Context) => string | undefined;
  /** Rotas extras fora de /api (ex.: arquivos estáticos), montadas por último. */
  mountStatic?: (app: Hono<AppEnv>) => void;
}

function zodFields(err: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_";
    fields[key] ??= issue.message;
  }
  return fields;
}

/** Monta o app Hono com a cadeia de segurança (FR-051) e as rotas dos módulos. */
export function buildApp(core: Core, opts: BuildAppOptions = {}): Hono<AppEnv> {
  const { ctx } = core;
  const { config } = ctx;
  const trusted = new CidrList(config.trustedProxies);
  const app = new Hono<AppEnv>();

  // 1. id da requisição (antes de tudo, para que todo erro tenha `ref`)
  app.use("*", async (c, next) => {
    const requestId = randomUUID();
    c.set("requestId", requestId);
    c.set("session", null);
    const remote = opts.remoteAddress?.(c);
    c.set("ip", resolveClientIp(remote, c.req.header("x-forwarded-for"), trusted));
    c.set("logger", ctx.logger.child({ ref: requestId }));
    c.header("X-Request-Id", requestId);
    await next();
  });

  // 2. cabeçalhos de segurança (CSP de contracts/api.md; HSTS só em requisição segura).
  //    `style-src` aceita, além de 'self', só o nonce aleatório desta resposta: a Radix injeta
  //    `<style>` com ele (o index.html o recebe em static.ts). Nada de 'unsafe-inline'.
  //    Os `mount` de `publicFiles` ficam de fora e recebem o próprio conjunto fixo (public-files.ts).
  const hsts = config.secure ? "max-age=31536000; includeSubDomains" : false;
  const globalHeaders = secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:"],
      styleSrc: ["'self'", NONCE],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
    },
    xContentTypeOptions: "nosniff",
    referrerPolicy: "same-origin",
    crossOriginOpenerPolicy: "same-origin",
    xFrameOptions: "DENY",
    permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
    strictTransportSecurity: hsts,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: "same-origin",
    originAgentCluster: "?1",
    xDnsPrefetchControl: "off",
    xDownloadOptions: "noopen",
    xPermittedCrossDomainPolicies: "none",
    xXssProtection: "0",
  });
  app.use("*", publicFilesHeaders(core.publicFiles, globalHeaders, { hsts }));

  // opções das rotas que os middlewares globais consultam antes do roteamento
  const flagged = (flag: (r: RouteDefinition) => boolean) =>
    routeMatcher(core.routes.filter(flag), API_PREFIX);

  // 3. manutenção: antes de IP, sessão e auditoria
  app.use(
    "*",
    maintenanceMiddleware(
      ctx.maintenance,
      flagged((r) => r.duringMaintenance === true),
    ),
  );

  app.use(`${API_PREFIX}/*`, async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  // 4. faixas de IP do login e do painel (FR-010a), antes de tocar na sessão
  app.use(
    `${API_PREFIX}/*`,
    ipAllowlistMiddleware(
      ctx,
      API_PREFIX,
      flagged((r) => r.ipRestricted === false),
    ),
  );

  // 5. sessão + verificação de origem (CSRF parte 1)
  app.use(`${API_PREFIX}/*`, sessionMiddleware(ctx, API_PREFIX));

  // 6. rotas dos módulos, cada uma com limite de corpo e guarda própria
  const limitOf = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: () => {
        throw new AppError("payload_too_large");
      },
    });
  const limit = limitOf(MAX_BODY_BYTES);
  for (const route of core.routes) {
    const path = `${API_PREFIX}${route.path}`;
    const handlers = [
      ...(route.streamingBody
        ? []
        : [route.bodyLimitBytes !== undefined ? limitOf(route.bodyLimitBytes) : limit]),
      routeGuard(route, ctx),
      (c: import("hono").Context<AppEnv>) => route.handler(c),
    ];
    app.on(route.method, path, ...(handlers as [typeof limit]));
  }

  app.all(`${API_PREFIX}/*`, () => {
    throw new AppError("not_found");
  });

  // 7. arquivos públicos dos módulos fora de /api (antes do frontend estático)
  mountPublicFiles(app, ctx, core.publicFiles);

  opts.mountStatic?.(app);

  app.onError((err, c) => {
    const ref = c.get("requestId") ?? randomUUID();
    const log = c.get("logger") ?? ctx.logger;
    let appErr: AppError;
    if (err instanceof AppError) appErr = err;
    else if (err instanceof ZodError) appErr = new AppError("validation", { fields: zodFields(err) });
    else if (err instanceof DbClosedError) appErr = new AppError("maintenance");
    else if (err instanceof HTTPException && err.status === 413) appErr = new AppError("payload_too_large");
    else if (err instanceof HTTPException && err.status < 500) {
      appErr = new AppError(err.status === 404 ? "not_found" : "validation");
    } else {
      log.error("erro não tratado", { err, path: c.req.path, method: c.req.method });
      appErr = new AppError("internal");
    }
    if (appErr.code === "internal" && err !== appErr) {
      // já registrado acima
    } else if (appErr.status >= 500 && appErr.code !== "maintenance") {
      log.error("erro interno", { err, path: c.req.path });
    }
    if (appErr.code === "forbidden" && !appErr.audited) auditRefusal(ctx, c, appErr);
    if (appErr.retryAfterSeconds !== undefined) c.header("Retry-After", String(appErr.retryAfterSeconds));
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
    return c.json(appErr.toBody(ref), appErr.status as 400);
  });

  app.notFound((c) => {
    const body = new AppError("not_found").toBody(c.get("requestId") ?? randomUUID());
    return c.json(body, 404);
  });

  return app;
}

/**
 * Recusa `403` lançada pelo serviço (escopo, delegação, perfil de sistema, administrador) que
 * ainda não foi auditada: grava `denied` com a mesma ação que a guarda usaria para a rota
 * (`<recurso>.<ação>` ou `<módulo>.<método>`). Recusas da guarda e do `authz` já vêm marcadas.
 */
function auditRefusal(ctx: Core["ctx"], c: import("hono").Context<AppEnv>, err: AppError): void {
  const session = c.get("session");
  if (!session) return;
  const route = c.get("route");
  const access = route?.access;
  const byResource = access && "resource" in access ? access : undefined;
  let itemId: string | undefined;
  try {
    itemId = c.req.param("id") || undefined;
  } catch {
    itemId = undefined;
  }
  try {
    ctx.audit.record({
      userId: session.user.id,
      username: session.user.username,
      action: byResource
        ? `${byResource.resource}.${byResource.action}`
        : route
          ? `${route.module}.${route.method.toLowerCase()}`
          : "access.denied",
      resource: byResource?.resource ?? route?.path ?? c.req.path,
      outcome: "denied",
      ip: c.get("ip"),
      summary: { motivo: err.message, ...(err.reason ? { reason: err.reason } : {}) },
      ...(itemId ? { itemId } : {}),
    });
  } catch (auditErr) {
    (c.get("logger") ?? ctx.logger).error("falha ao auditar recusa", { err: auditErr });
  }
}

/** Lê e valida o corpo JSON com um esquema Zod (erros viram `400 validation` com campos). */
export async function readJson<T>(c: import("hono").Context, schema: { parse(v: unknown): T }): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError("validation", { message: "Corpo da requisição não é um JSON válido." });
  }
  return schema.parse(raw);
}

/** Sessão da requisição (rotas autenticadas); sem sessão → `401`. */
export function requireSession(c: import("hono").Context<AppEnv>): SessionInfo {
  const session = c.get("session");
  if (!session) throw new AppError("unauthenticated");
  return session;
}

/** Parâmetro `:id` numérico positivo; qualquer outra coisa → `404` com a mensagem dada. */
export function idParam(c: import("hono").Context, message?: string): number {
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new AppError("not_found", message ? { message } : {});
  }
  return id;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Casa método + caminho com um conjunto de rotas (com `:param`), sem depender do roteador. */
export function routeMatcher(
  routes: RouteDefinition[],
  prefix: string,
): (method: string, path: string) => boolean {
  const patterns = routes.map((r) => ({
    method: r.method,
    re: new RegExp(`^${escapeRe(prefix)}${escapeRe(r.path).replace(/:[A-Za-z0-9_]+/g, "[^/]+")}$`),
  }));
  return (method, path) =>
    patterns.some(
      (p) => (p.method === method || (method === "HEAD" && p.method === "GET")) && p.re.test(path),
    );
}
