import { SITE_LOGO_SIZES } from "@nexhub/shared/site/nodes/site-logo";
import { BadgeCheck } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

const SIZE_LABELS: Record<(typeof SITE_LOGO_SIZES)[number], string> = {
  sm: "Pequeno",
  md: "Médio",
  lg: "Grande",
};

/** Logo e nome do site (T088; contracts/blocks.md, "SiteLogo"; FR-026). */
export const siteLogoBlock = defineEditorBlock("SiteLogo", {
  icon: BadgeCheck,
  description: "Logo e nome do site, com link para a página inicial.",
  fields: [
    { kind: "toggle", key: "showName", label: "Mostrar o nome do site" },
    {
      kind: "image",
      key: "imageId",
      label: "Imagem do logo (opcional)",
      hint: "Sem imagem, usa o símbolo da marca. O texto alternativo é sempre o nome do site.",
      optional: true,
    },
    {
      kind: "select",
      key: "size",
      label: "Tamanho",
      options: SITE_LOGO_SIZES.map((s) => ({ value: s, label: SIZE_LABELS[s] })),
    },
    { kind: "toggle", key: "linkHome", label: "Levar à página inicial ao clicar" },
  ],
});
