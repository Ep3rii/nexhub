import { z } from "zod";
import { type Link, linkSchema } from "../link.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/** Image (v1): imagem própria com texto alternativo ou decorativa (contracts/blocks.md, "Image"; FR-015). */

export const IMAGE_SIZES = ["sm", "md", "lg", "full"] as const;

export const imagePropsSchema = z
  .object({
    imageId: z.number().int().positive().nullable(),
    alt: safeText({ max: 300 }),
    decorative: z.boolean(),
    caption: safeText({ max: 300 }).optional(),
    size: z.enum(IMAGE_SIZES),
    link: linkSchema.optional(),
  })
  .strict()
  .refine((p) => !(p.decorative && p.alt !== ""), {
    message: "Uma imagem decorativa não tem texto alternativo.",
    path: ["alt"],
  });
export type ImageProps = {
  imageId: number | null;
  alt: string;
  decorative: boolean;
  caption?: string;
  size: (typeof IMAGE_SIZES)[number];
  link?: Link;
};

export const imageNode = defineNode<ImageProps>({
  type: "Image",
  label: "Imagem",
  version: 1,
  container: false,
  props: imagePropsSchema as unknown as z.ZodType<ImageProps>,
  scopes: { page: true, header: false, footer: false },
  root: true,
  nested: true,
  textBearing: (p) => typeof p.caption === "string" && p.caption.trim() !== "",
  incomplete: (p) => {
    const out = [];
    if (p.imageId === null) out.push({ field: "props.imageId", message: "Escolha uma imagem." });
    if (!p.decorative && p.alt.trim() === "")
      out.push({
        field: "props.alt",
        message: "Informe o texto alternativo ou marque a imagem como decorativa.",
      });
    return out;
  },
  imageIds: (p) => (p.imageId === null ? [] : [p.imageId]),
  links: (p) => (p.link ? [p.link] : []),
  defaultProps: () => ({ imageId: null, alt: "", decorative: false, size: "md" }),
  exampleProps: () => ({
    imageId: 1,
    alt: "Fachada do prédio",
    decorative: false,
    caption: "Sede, vista da rua",
    size: "lg",
    link: { kind: "url", href: "https://exemplo.gov.br" },
  }),
});
