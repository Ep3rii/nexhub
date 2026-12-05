import { z } from "zod";
import {
  EMAIL_MAX_LENGTH,
  isEmail,
  isSafeHttpUrl,
  isTel,
  type Link,
  TEL_MAX_LENGTH,
  URL_MAX_LENGTH,
} from "./link-check.ts";

export type { Link, ResolvedLink } from "./link-check.ts";

/**
 * `linkSchema` (FR-009; contracts/blocks.md, "Link"; research R8): a forma gravada dos links do
 * texto, da tabela, do botão, da barra de links, do menu e do rodapé. Só servidor e editor (Zod);
 * as conferências vêm de `link-check.ts`, as mesmas do casco público.
 */

const urlLink = z
  .object({
    kind: z.literal("url"),
    href: z
      .string()
      .max(URL_MAX_LENGTH, `Use no máximo ${URL_MAX_LENGTH} caracteres.`)
      .refine(isSafeHttpUrl, "Informe um endereço completo começando por http:// ou https://."),
  })
  .strict();

const emailLink = z
  .object({
    kind: z.literal("email"),
    address: z
      .string()
      .max(EMAIL_MAX_LENGTH, `Use no máximo ${EMAIL_MAX_LENGTH} caracteres.`)
      .refine(isEmail, "E-mail inválido."),
  })
  .strict();

const telLink = z
  .object({
    kind: z.literal("tel"),
    number: z
      .string()
      .max(TEL_MAX_LENGTH, `Use no máximo ${TEL_MAX_LENGTH} caracteres.`)
      .refine(isTel, "Telefone inválido: use números, espaços, parênteses, hífen e + no início."),
  })
  .strict();

const pageLink = z
  .object({
    kind: z.literal("page"),
    pageId: z.number().int().positive("Escolha uma página."),
  })
  .strict();

export const linkSchema: z.ZodType<Link> = z.discriminatedUnion("kind", [
  urlLink,
  emailLink,
  telLink,
  pageLink,
]);

/** Só página interna ou link externo (itens do menu, contracts/blocks.md, "Menu"). */
export const navLinkSchema: z.ZodType<Extract<Link, { kind: "page" | "url" }>> = z.discriminatedUnion(
  "kind",
  [urlLink, pageLink],
);

export const LINK_KINDS = ["url", "email", "tel", "page"] as const;
