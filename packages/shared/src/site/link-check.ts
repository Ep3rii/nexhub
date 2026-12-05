/**
 * Montagem e conferência de links (FR-009, FR-047; contracts/blocks.md, "Link"; research R8).
 *
 * Módulo puro e sem Zod, usado pelo casco público (renderizador), pelo editor e, por dentro do
 * `linkSchema` (link.ts), pelo servidor. O `href` final só é montado aqui; qualquer falha devolve
 * `null` e o renderizador mostra só o texto.
 */

import { isSlugFormat } from "./slug.ts";

// O pacote compartilhado compila só com a lib ES (sem DOM nem tipos do Node); o `URL` existe nos
// dois ambientes (navegador e Node), então declaramos só o que usamos dele.
declare const URL: new (
  input: string,
) => {
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly hostname: string;
};

/** Link como é gravado no documento. */
export type Link =
  | { kind: "url"; href: string }
  | { kind: "email"; address: string }
  | { kind: "tel"; number: string }
  | { kind: "page"; pageId: number };

/**
 * Link como sai nas respostas públicas e na pré-visualização: `page` resolvido com o `slug`
 * atual (e `home: true` quando o destino é a página inicial, exibida em `#/`) ou `unavailable`.
 */
export type ResolvedLink =
  | Exclude<Link, { kind: "page" }>
  | { kind: "page"; pageId: number; slug: string; home?: boolean }
  | { kind: "unavailable" };

export const URL_MAX_LENGTH = 2048;
export const EMAIL_MAX_LENGTH = 254;
export const TEL_MIN_LENGTH = 3;
export const TEL_MAX_LENGTH = 30;

// Espaços, controles, separadores de linha e marcas invisíveis de direção.
// biome-ignore lint/suspicious/noControlCharactersInRegex: recusar caracteres de controle é o objetivo
const UNSAFE_CHARS = /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/;
// Entidades HTML (`&#106;`, `&#x6a;`, `&colon;`): nunca aparecem num link digitado.
const HTML_ENTITY = /&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

/**
 * URL externa segura: começa exatamente por `http://` ou `https://` (sem espaços nem maiúsculas no
 * esquema), passa no `new URL()`, tem host, não tem usuário nem senha e tem até 2.048 caracteres.
 */
export function isSafeHttpUrl(href: unknown): href is string {
  if (typeof href !== "string" || href.length === 0 || href.length > URL_MAX_LENGTH) return false;
  if (UNSAFE_CHARS.test(href) || href.includes("\\") || HTML_ENTITY.test(href)) return false;
  if (!href.startsWith("http://") && !href.startsWith("https://")) return false;
  let url: InstanceType<typeof URL>;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  if (url.hostname === "") return false;
  return true;
}

const EMAIL =
  /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** E-mail simples (sem nome de exibição, comentários nem caracteres que mudem o `mailto:`). */
export function isEmail(address: unknown): address is string {
  return (
    typeof address === "string" &&
    address.length <= EMAIL_MAX_LENGTH &&
    EMAIL.test(address) &&
    !address.startsWith(".") &&
    !address.includes("..")
  );
}

const TEL = /^[+0-9 ()-]+$/;

/** Telefone como digitado: `[+0-9 ()-]`, 3–30 caracteres, ao menos um dígito, `+` só no início. */
export function isTel(number: unknown): number is string {
  if (typeof number !== "string") return false;
  if (number.length < TEL_MIN_LENGTH || number.length > TEL_MAX_LENGTH || !TEL.test(number)) return false;
  return /^\+?[0-9]+$/.test(telDigits(number));
}

/** Só os dígitos e o `+` inicial, para o `tel:`. */
export function telDigits(number: string): string {
  return number.replace(/[^0-9+]/g, "");
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Monta o `href` de um link (gravado ou resolvido) ou devolve `null` quando não dá para montar
 * com segurança. Recebe `unknown` porque o renderizador não confia no que chegou da rede.
 *
 * - `url` → o próprio endereço, se passar em `isSafeHttpUrl`;
 * - `email` → `mailto:<endereço>`;
 * - `tel` → `tel:<dígitos e +>`;
 * - `page` resolvido → `#/` (página inicial) ou `#/p/<slug>`; sem `slug` → `null`;
 * - `unavailable` ou qualquer outra forma → `null`.
 */
export function hrefFor(link: unknown): string | null {
  if (!isObject(link)) return null;
  let href: string | null = null;
  switch (link.kind) {
    case "url":
      href = isSafeHttpUrl(link.href) ? link.href : null;
      break;
    case "email":
      href = isEmail(link.address) ? `mailto:${link.address}` : null;
      break;
    case "tel":
      href = isTel(link.number) ? `tel:${telDigits(link.number)}` : null;
      break;
    case "page":
      if (link.home === true) href = "#/";
      else if (isSlugFormat(link.slug)) href = `#/p/${link.slug}`;
      break;
    default:
      href = null;
  }
  return href !== null && hasSafeScheme(href) ? href : null;
}

/** Defesa em profundidade: o `href` montado só pode ter um destes começos. */
export function hasSafeScheme(href: string): boolean {
  return (
    href.startsWith("https://") ||
    href.startsWith("http://") ||
    href.startsWith("mailto:") ||
    href.startsWith("tel:") ||
    href === "#/" ||
    href.startsWith("#/p/")
  );
}

/** Link externo (abre em nova aba com `rel="noopener noreferrer"`); `mailto:` e `tel:` não abrem aba. */
export function isExternalLink(link: unknown): boolean {
  return isObject(link) && link.kind === "url";
}
