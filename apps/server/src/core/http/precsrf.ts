import { createHmac, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Config } from "../config/index.ts";
import { safeEqual } from "../crypto/tokens.ts";

/**
 * Token CSRF pré-sessão dos logins (fase 002, T051; research R15a; contracts/api.md, "Token CSRF
 * pré-sessão"). Double-submit assinado, sem estado no servidor: o cookie guarda `issuedAt.nonce`
 * e o token é o HMAC desse valor com `NEXHUB_SESSION_SECRET`. Nada é gravado no banco.
 */

/** Nome do cookie pré-sessão; com HTTPS vai com o prefixo `__Host-`, como o de sessão. */
export const PRE_SESSION_COOKIE = "nexhub_precsrf";
/** Validade do par, conferida no servidor (o Max-Age do cookie é só para o navegador). */
export const PRE_SESSION_MAX_AGE_SECONDS = 7200;

/** `issuedAt` em segundos (até 12 dígitos) e nonce de 32 bytes em base64url (43 caracteres). */
const COOKIE_VALUE = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

/** O que as funções precisam do núcleo (o `CoreContext` serve). */
export interface PreSessionCsrfContext {
  config: Pick<Config, "sessionSecret" | "secure">;
  clock: () => Date;
}

function sign(secret: string, issuedAt: string, nonce: string): string {
  return createHmac("sha256", secret).update(`precsrf:${issuedAt}.${nonce}`).digest("base64url");
}

function readCookie(c: Context, config: PreSessionCsrfContext["config"]): string | undefined {
  return config.secure ? getCookie(c, PRE_SESSION_COOKIE, "host") : getCookie(c, PRE_SESSION_COOKIE);
}

/**
 * Emite um par novo a cada chamada (nunca reaproveita o anterior): grava o cookie e devolve o
 * token que o cliente manda em `X-CSRF-Token` no login.
 */
export function issuePreSessionCsrf(c: Context, ctx: PreSessionCsrfContext): string {
  const issuedAt = String(Math.floor(ctx.clock().getTime() / 1000));
  const nonce = randomBytes(32).toString("base64url");
  const value = `${issuedAt}.${nonce}`;
  const base = {
    httpOnly: true,
    sameSite: "Strict" as const,
    path: "/",
    maxAge: PRE_SESSION_MAX_AGE_SECONDS,
  };
  if (ctx.config.secure) setCookie(c, PRE_SESSION_COOKIE, value, { ...base, prefix: "host", secure: true });
  else setCookie(c, PRE_SESSION_COOKIE, value, base);
  return sign(ctx.config.sessionSecret, issuedAt, nonce);
}

/**
 * Confere o par: cookie presente e bem formado, `issuedAt` com no máximo 7200 s e não no futuro
 * (pelo relógio do servidor) e `X-CSRF-Token` igual ao HMAC recalculado, em tempo constante.
 */
export function verifyPreSessionCsrf(c: Context, ctx: PreSessionCsrfContext): boolean {
  const sent = c.req.header("x-csrf-token") ?? "";
  const match = COOKIE_VALUE.exec(readCookie(c, ctx.config) ?? "");
  // sem par bem formado, compara mesmo assim para manter o custo parecido
  const issuedAt = match?.[1] ?? "0";
  const nonce = match?.[2] ?? "";
  const expected = sign(ctx.config.sessionSecret, issuedAt, nonce);
  const equal = safeEqual(sent, expected);
  if (!match || sent === "") return false;
  const age = Math.floor(ctx.clock().getTime() / 1000) - Number(issuedAt);
  return equal && age >= 0 && age <= PRE_SESSION_MAX_AGE_SECONDS;
}

/** Apaga o cookie pré-sessão (no sucesso do login, quando o token da sessão assume). */
export function clearPreSessionCsrf(c: Context, ctx: Pick<PreSessionCsrfContext, "config">): void {
  if (ctx.config.secure) deleteCookie(c, PRE_SESSION_COOKIE, { prefix: "host", path: "/", secure: true });
  else deleteCookie(c, PRE_SESSION_COOKIE, { path: "/" });
}
