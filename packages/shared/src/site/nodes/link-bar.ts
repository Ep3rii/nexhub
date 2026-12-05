import { z } from "zod";
import { type Link, linkSchema } from "../link.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/** LinkBar (v1): lista de links num `<nav aria-label>` (contracts/blocks.md, "LinkBar"). */

export const LINK_BAR_MAX_ITEMS = 20;

export const linkBarPropsSchema = z
  .object({
    title: safeText({ max: 80 }).optional(),
    items: z
      .array(z.object({ label: safeText({ max: 80 }), link: linkSchema.optional() }).strict())
      .max(LINK_BAR_MAX_ITEMS, `Use no máximo ${LINK_BAR_MAX_ITEMS} links.`),
  })
  .strict();
export type LinkBarItem = { label: string; link?: Link };
export type LinkBarProps = { title?: string; items: LinkBarItem[] };

export const linkBarNode = defineNode<LinkBarProps>({
  type: "LinkBar",
  label: "Barra de links",
  version: 1,
  container: false,
  props: linkBarPropsSchema as unknown as z.ZodType<LinkBarProps>,
  scopes: { page: true, header: true, footer: true },
  root: true,
  nested: true,
  textBearing: (p) => (p.title ?? "").trim() !== "" || p.items.some((i) => i.label.trim() !== ""),
  incomplete: (p) => {
    if (p.items.length === 0) return [{ field: "props.items", message: "Inclua ao menos um link." }];
    const out = [];
    for (const [i, item] of p.items.entries()) {
      if (item.label.trim() === "")
        out.push({ field: `props.items[${i}].label`, message: "Escreva o rótulo do link." });
      if (!item.link) out.push({ field: `props.items[${i}].link`, message: "Escolha o destino do link." });
    }
    return out;
  },
  links: (p) => p.items.flatMap((i) => (i.link ? [i.link] : [])),
  defaultProps: () => ({ items: [] }),
  exampleProps: () => ({
    title: "Acesso rápido",
    items: [
      { label: "RH", link: { kind: "page", pageId: 3 } },
      { label: "Portal", link: { kind: "url", href: "https://exemplo.gov.br" } },
    ],
  }),
});
