import { z } from "zod";
import { type Link, linkSchema } from "./link.ts";
import { safeText } from "./text.ts";

/**
 * Texto formatado sem HTML (FR-008; contracts/blocks.md, "Texto formatado"; research R6): uma AST
 * JSON própria e mínima, versionada (`v: 1`). Parágrafos, títulos 2–4, listas sem aninhamento,
 * negrito, itálico, links e quebra de linha. Só servidor e editor (Zod).
 */

export type TextRun = { t: "text"; text: string; b?: true; i?: true };
export type Inline = TextRun | { t: "link"; link: Link; c: TextRun[] } | { t: "br" };
export type TextBlock =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: 2 | 3 | 4; c: Inline[] }
  | { t: "ul" | "ol"; items: Inline[][] };
export type TextDoc = { v: 1; blocks: TextBlock[] };

export const TEXT_LIMITS = {
  blocks: 200,
  chars: 20_000,
  runChars: 5_000,
  listItems: 100,
} as const;

const runSchema = z
  .object({
    t: z.literal("text"),
    text: safeText({ min: 1, max: TEXT_LIMITS.runChars }),
    b: z.literal(true).optional(),
    i: z.literal(true).optional(),
  })
  .strict();

const inlineSchema = z.discriminatedUnion("t", [
  runSchema,
  z
    .object({
      t: z.literal("link"),
      link: linkSchema,
      c: z.array(runSchema).min(1, "O link precisa de texto."),
    })
    .strict(),
  z.object({ t: z.literal("br") }).strict(),
]);

const inlinesSchema = z.array(inlineSchema);

const blockSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("p"), c: inlinesSchema }).strict(),
  z
    .object({
      t: z.literal("h"),
      level: z.union([z.literal(2), z.literal(3), z.literal(4)]),
      c: inlinesSchema,
    })
    .strict(),
  z
    .object({
      t: z.enum(["ul", "ol"]),
      items: z
        .array(inlinesSchema)
        .min(1, "A lista precisa de ao menos um item.")
        .max(TEXT_LIMITS.listItems, `Use no máximo ${TEXT_LIMITS.listItems} itens na lista.`),
    })
    .strict(),
]);

export const textDocSchema: z.ZodType<TextDoc> = z
  .object({
    v: z.literal(1),
    blocks: z.array(blockSchema).max(TEXT_LIMITS.blocks, `Use no máximo ${TEXT_LIMITS.blocks} parágrafos.`),
  })
  .strict()
  .superRefine((doc, ctx) => {
    const total = textDocLength(doc as TextDoc);
    if (total > TEXT_LIMITS.chars)
      ctx.addIssue({
        code: "custom",
        message: `O texto tem ${total} caracteres; o máximo é ${TEXT_LIMITS.chars}.`,
        path: ["blocks"],
      });
  }) as unknown as z.ZodType<TextDoc>;

function inlinesLength(c: Inline[]): number {
  let n = 0;
  for (const i of c) {
    if (i.t === "text") n += i.text.length;
    else if (i.t === "link") for (const r of i.c) n += r.text.length;
  }
  return n;
}

/** Caracteres de texto somados (sem contar marcas nem quebras). */
export function textDocLength(doc: TextDoc): number {
  let n = 0;
  for (const b of doc.blocks) {
    if ("items" in b) for (const item of b.items) n += inlinesLength(item);
    else n += inlinesLength(b.c);
  }
  return n;
}

/** Ao menos um caractere visível (obrigatório ao publicar o bloco Texto). */
export function textDocHasContent(doc: TextDoc): boolean {
  let found = false;
  const visit = (c: Inline[]) => {
    for (const i of c) {
      if (i.t === "text" && i.text.trim() !== "") found = true;
      else if (i.t === "link" && i.c.some((r) => r.text.trim() !== "")) found = true;
    }
  };
  for (const b of doc.blocks) {
    if ("items" in b) b.items.forEach(visit);
    else visit(b.c);
    if (found) return true;
  }
  return found;
}

/** Todos os links do texto, na ordem (para avisos de link quebrado e referências). */
export function textDocLinks(doc: TextDoc): Link[] {
  const out: Link[] = [];
  const visit = (c: Inline[]) => {
    for (const i of c) if (i.t === "link") out.push(i.link);
  };
  for (const b of doc.blocks) {
    if ("items" in b) b.items.forEach(visit);
    else visit(b.c);
  }
  return out;
}

export function emptyTextDoc(): TextDoc {
  return { v: 1, blocks: [] };
}
