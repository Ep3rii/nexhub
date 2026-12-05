/**
 * Endereço (slug) das páginas do site (FR-002; data-model.md, `site_pages.slug`).
 *
 * Módulo puro e sem Zod: o casco público e o painel usam as mesmas regras do servidor. O formato
 * espelha o CHECK da tabela: 2–60 caracteres, só `a-z`, `0-9` e `-`, sem `-` no início ou no fim
 * e sem `--`. As palavras reservadas são conferidas pelo serviço (`slug_reserved`).
 */

export const SLUG_MIN_LENGTH = 2;
export const SLUG_MAX_LENGTH = 60;

/** Lista canônica de palavras reservadas (data-model.md, "Palavras reservadas"). */
export const RESERVED_SLUGS: readonly string[] = Object.freeze([
  "admin",
  "api",
  "p",
  "entrar",
  "sair",
  "trocar-senha",
  "login",
  "logout",
  "media",
  "site-css",
  "assets",
  "icons",
  "public",
  "health",
  "sw",
  "manifest",
  "index",
  "inicio",
  "home",
  "nao-encontrada",
]);

const RESERVED = new Set(RESERVED_SLUGS);
const FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Formato do endereço (sem conferir palavras reservadas nem unicidade). */
export function isSlugFormat(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= SLUG_MIN_LENGTH &&
    value.length <= SLUG_MAX_LENGTH &&
    FORMAT.test(value)
  );
}

export function isReservedSlug(value: string): boolean {
  return RESERVED.has(value);
}

/** Resultado da conferência local: `ok`, formato inválido ou palavra reservada. */
export type SlugCheck = "ok" | "format" | "slug_reserved";

export function checkSlug(value: unknown): SlugCheck {
  if (!isSlugFormat(value)) return "format";
  if (isReservedSlug(value)) return "slug_reserved";
  return "ok";
}

/** Mensagem em pt-BR para cada resultado da conferência (vazio quando está tudo certo). */
export function slugMessage(check: SlugCheck): string {
  switch (check) {
    case "format":
      return "Use de 2 a 60 caracteres: letras minúsculas sem acento, números e hífen (sem hífen no início, no fim ou repetido).";
    case "slug_reserved":
      return "Este endereço é reservado pelo sistema. Escolha outro.";
    default:
      return "";
  }
}

/**
 * Sugere um endereço a partir do título: "Serviços Gerais" → `servicos-gerais`.
 * Tira acentos (NFD), passa para minúsculas, troca o resto por hífen, junta hífens repetidos e
 * corta em 60 caracteres. Não confere palavras reservadas nem unicidade (quem chama confere).
 */
export function slugify(title: string): string {
  const base = String(title)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ø/g, "o")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base.slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, "");
}
