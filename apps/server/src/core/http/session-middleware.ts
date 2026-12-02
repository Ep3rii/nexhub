import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Config } from "../config/index.ts";
import { safeEqual } from "../crypto/tokens.ts";
import type { AppEnv, CoreContext, RouteDefinition } from "../modules/types.ts";
import { AppError } from "./errors.ts";

// Contrato: contracts/api.md (Autenticação, CSRF) — FR-014/015/018.

export const SECURE_COOKIE = "__Host-mi_session";
export const PLAIN_COOKIE = "mi_session";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function sessionCookieName(config: Config): string {
  return config.secure ? SECURE_COOKIE : PLAIN_COOKIE;
}

/** Grava o cookie de sessão conforme o modo (Secure + __Host- quando a requisição é segura). */
export function setSessionCookie(c: Context, config: Config, token: string, maxAgeSeconds: number): void {
  if (config.secure) {
    setCookie(c, "mi_session", token, {
      prefix: "host",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      path: "/",
      maxAge: maxAgeSeconds,
    });
  } else {
    setCookie(c, PLAIN_COOKIE, token, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: maxAgeSeconds,
    });
  }
}

export function clearSessionCookie(c: Context, config: Config): void {
  if (config.secure) deleteCookie(c, "mi_session", { prefix: "host", path: "/", secure: true });
  else deleteCookie(c, PLAIN_COOKIE, { path: "/" });
}

export function readSessionToken(c: Context, config: Config): string | undefined {
  const value = config.secure ? getCookie(c, "mi_session", "host") : getCookie(c, PLAIN_COOKIE);
  return value && /^[A-Za-z0-9_-]{20,100}$/.test(value) ? value : undefined;
}

/**
 * Verifica a origem de requisições que alteram estado: `Origin` igual a `MI_PUBLIC_ORIGIN`
 * ou, sem `Origin`, `Sec-Fetch-Site: same-origin`. Nunca compara com a URL interna.
 */
export function originAllowed(c: Context, config: Config): boolean {
  const origin = c.req.header("origin");
  if (origin !== undefined) return origin === config.publicOrigin;
  return c.req.header("sec-fetch-site") === "same-origin";
}

/** Resolve a sessão (se houver) e barra requisições de outra origem em métodos não seguros. */
export function sessionMiddleware(ctx: CoreContext): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set("session", null);
    if (!SAFE_METHODS.has(c.req.method) && !originAllowed(c, ctx.config)) {
      throw new AppError("forbidden", { message: "Requisição de origem não permitida." });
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

/** Guarda por rota: autenticação, troca de senha obrigatória, token CSRF e permissão. */
export function routeGuard(route: RouteDefinition, ctx: CoreContext): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if ("public" in route.access) return next();
    const session = c.get("session");
    if (!session) throw new AppError("unauthenticated");
    if (session.user.mustChangePassword && !route.allowDuringPasswordChange) {
      throw new AppError("forbidden", {
        reason: "must_change_password",
        message: "Troque sua senha para continuar.",
      });
    }
    if (!SAFE_METHODS.has(c.req.method) && !route.csrfTokenExempt) {
      const sent = c.req.header("x-csrf-token") ?? "";
      if (!safeEqual(sent, session.csrfToken)) {
        throw new AppError("forbidden", { message: "Token de segurança inválido. Recarregue a página." });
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
        throw new AppError("forbidden");
      }
    } else if ("resource" in route.access) {
      await ctx.authz.check(session, route.access.resource, route.access.action, c.get("ip"));
    }
    await next();
  };
}
