import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Config } from "../config/index.ts";
import { safeEqual } from "../crypto/tokens.ts";
import {
  type AppEnv,
  type CoreContext,
  type RouteDefinition,
  type RouteOptions,
  SESSION_CHANNELS,
  type SessionChannel,
} from "../modules/types.ts";
import { AppError } from "./errors.ts";
import { verifyPreSessionCsrf } from "./precsrf.ts";

// Contrato: contracts/api.md (Autenticação, CSRF) — FR-014/015/018.

/** Nome do cookie de sessão; com HTTPS vai com o prefixo `__Host-`. */
export const SESSION_COOKIE = "nexhub_session";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Grava o cookie de sessão conforme o modo (Secure + __Host- quando a requisição é segura). */
export function setSessionCookie(c: Context, config: Config, token: string, maxAgeSeconds: number): void {
  if (config.secure) {
    setCookie(c, SESSION_COOKIE, token, {
      prefix: "host",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      path: "/",
      maxAge: maxAgeSeconds,
    });
  } else {
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: maxAgeSeconds,
    });
  }
}

export function clearSessionCookie(c: Context, config: Config): void {
  if (config.secure) deleteCookie(c, SESSION_COOKIE, { prefix: "host", path: "/", secure: true });
  else deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function readSessionToken(c: Context, config: Config): string | undefined {
  const value = config.secure ? getCookie(c, SESSION_COOKIE, "host") : getCookie(c, SESSION_COOKIE);
  return value && /^[A-Za-z0-9_-]{20,100}$/.test(value) ? value : undefined;
}

/**
 * Verifica a origem de requisições que alteram estado: `Origin` igual a `NEXHUB_PUBLIC_ORIGIN`
 * ou, sem `Origin`, `Sec-Fetch-Site: same-origin`. Nunca compara com a URL interna.
 */
export function originAllowed(c: Context, config: Config): boolean {
  const origin = c.req.header("origin");
  if (origin !== undefined) return origin === config.publicOrigin;
  return c.req.header("sec-fetch-site") === "same-origin";
}

/** Recusa única de token CSRF, pré-sessão ou da sessão (contracts/api.md, "Formato único da recusa"). */
function csrfError(): AppError {
  return new AppError("forbidden", {
    reason: "csrf",
    message: "Token de segurança inválido. Recarregue a página.",
    audited: true,
  });
}

/** Grava a recusa `denied` na auditoria (com a sessão, quando houver). */
function auditDenied(
  ctx: CoreContext,
  c: Context<AppEnv>,
  action: string,
  resource: string,
  summary?: Record<string, unknown>,
): void {
  const user = c.get("session")?.user;
  ctx.audit.record({
    userId: user?.id ?? null,
    username: user?.username ?? "anônimo",
    action,
    resource,
    outcome: "denied",
    ip: c.get("ip"),
    ...(summary ? { summary } : {}),
  });
}

/** Resolve a sessão (se houver) e barra requisições de outra origem em métodos não seguros. */
export function sessionMiddleware(ctx: CoreContext, apiPrefix = ""): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set("session", null);
    if (!SAFE_METHODS.has(c.req.method) && !originAllowed(c, ctx.config)) {
      // antes de ler a sessão: o pedido de outra origem não deve renovar nem tocar na sessão
      auditDenied(ctx, c, "auth.origin", c.req.path.slice(apiPrefix.length), {
        metodo: c.req.method,
        origem: (c.req.header("origin") ?? c.req.header("sec-fetch-site") ?? "").slice(0, 200),
      });
      throw new AppError("forbidden", { message: "Requisição de origem não permitida.", audited: true });
    }
    const token = readSessionToken(c, ctx.config);
    if (token) {
      const session = await ctx.providers.sessionResolver.resolve(token, ctx.clock());
      if (session) c.set("session", session);
      else clearSessionCookie(c, ctx.config);
    }
    await next();
  };
}

/** Canais aceitos pela rota: os declarados, ou `["panel"]` (`["panel", "site"]` nas públicas). */
export function acceptedChannels(route: RouteOptions): readonly SessionChannel[] {
  return route.sessionChannels ?? ("public" in route.access ? SESSION_CHANNELS : PANEL_ONLY);
}
const PANEL_ONLY: readonly SessionChannel[] = ["panel"];

/** Guarda por rota: canal da sessão, autenticação, troca de senha obrigatória, token CSRF e permissão. */
export function routeGuard(route: RouteDefinition, ctx: CoreContext): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set("route", route);
    // canal da sessão (fase 002): sessão de canal não aceito pela rota conta como ausente
    const current = c.get("session");
    if (current && !acceptedChannels(route).includes(current.channel)) c.set("session", null);
    // token pré-sessão dos logins (R15a): antes do handler, sem contar tentativa de senha
    if (route.preSessionCsrf && !SAFE_METHODS.has(c.req.method) && !verifyPreSessionCsrf(c, ctx)) {
      ctx.audit.record({
        userId: null,
        username: "anônimo",
        action: "auth.csrf",
        resource: route.path,
        outcome: "denied",
        ip: c.get("ip"),
        summary: { metodo: c.req.method },
      });
      throw csrfError();
    }
    if ("public" in route.access) return next();
    const session = c.get("session");
    if (!session) throw new AppError("unauthenticated");
    if (session.user.mustChangePassword && !route.allowDuringPasswordChange) {
      auditDenied(ctx, c, "auth.must_change_password", route.path, { metodo: c.req.method });
      throw new AppError("forbidden", {
        reason: "must_change_password",
        message: "Troque sua senha para continuar.",
        audited: true,
      });
    }
    if (!SAFE_METHODS.has(c.req.method) && !route.preSessionCsrf) {
      const sent = c.req.header("x-csrf-token") ?? "";
      if (!safeEqual(sent, session.csrfToken)) {
        auditDenied(ctx, c, "auth.csrf", route.path, { metodo: c.req.method });
        throw csrfError();
      }
    }
    if ("adminOnly" in route.access) {
      if (!session.user.role.isSystem) {
        ctx.audit.record({
          userId: session.user.id,
          username: session.user.username,
          action: `${route.module}.${route.method.toLowerCase()}`,
          resource: route.path,
          outcome: "denied",
          ip: c.get("ip"),
        });
        throw new AppError("forbidden", { audited: true });
      }
    } else if ("resource" in route.access) {
      await ctx.authz.check(session, route.access.resource, route.access.action, c.get("ip"));
    }
    await next();
  };
}
