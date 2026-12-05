import { z } from "zod";
import { type Link, linkSchema } from "../link.ts";
import type { ColorToken } from "../style/tokens.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/**
 * Button (v1) (contracts/blocks.md, "Button"). O fundo padrão vem da variante e a cor do texto é
 * a "sobre" desse fundo (`on-<token>`), as mesmas que o componente público usa nas classes fixas.
 */

export const BUTTON_VARIANTS = ["primary", "secondary"] as const;
/** Fundo padrão de cada variante (o componente usa `var(--nx-c-<token>)` e `var(--nx-on-<token>)`). */
export const BUTTON_VARIANT_BG: Record<(typeof BUTTON_VARIANTS)[number], ColorToken> = {
  primary: "primary",
  secondary: "secondary",
};

export const buttonPropsSchema = z
  .object({
    label: safeText({ max: 80 }),
    link: linkSchema.optional(),
    variant: z.enum(BUTTON_VARIANTS),
  })
  .strict();
export type ButtonProps = { label: string; link?: Link; variant: (typeof BUTTON_VARIANTS)[number] };

export const buttonNode = defineNode<ButtonProps>({
  type: "Button",
  label: "Botão",
  version: 1,
  container: false,
  props: buttonPropsSchema as unknown as z.ZodType<ButtonProps>,
  scopes: { page: true, header: false, footer: false },
  root: true,
  nested: true,
  textBearing: () => true,
  incomplete: (p) => {
    const out = [];
    if (p.label.trim() === "") out.push({ field: "props.label", message: "Escreva o rótulo do botão." });
    if (!p.link) out.push({ field: "props.link", message: "Escolha o destino do botão." });
    return out;
  },
  defaultBackground: (p) => BUTTON_VARIANT_BG[p.variant] ?? "primary",
  links: (p) => (p.link ? [p.link] : []),
  defaultProps: () => ({ label: "", variant: "primary" }),
  exampleProps: () => ({ label: "Saiba mais", link: { kind: "page", pageId: 2 }, variant: "primary" }),
});
