import { IMAGE_SIZES } from "@nexhub/shared/site/nodes/image";
import { Image } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

const SIZE_LABELS: Record<(typeof IMAGE_SIZES)[number], string> = {
  sm: "Pequena",
  md: "Média",
  lg: "Grande",
  full: "Largura total",
};

/** Imagem (T088; contracts/blocks.md, "Image"; FR-015): texto alternativo ou decorativa. */
export const imageBlock = defineEditorBlock("Image", {
  icon: Image,
  description: "Foto ou ilustração da biblioteca de imagens.",
  fields: [
    { kind: "image", key: "imageId", label: "Imagem", altKey: "alt" },
    {
      kind: "toggle",
      key: "decorative",
      label: "Imagem decorativa (não transmite informação)",
      hint: "Leitores de tela ignoram imagens decorativas.",
      // decorativa não tem texto alternativo: apaga no mesmo passo
      effects: (value) => (value === true ? { alt: "" } : {}),
    },
    {
      kind: "textarea",
      key: "alt",
      label: "Texto alternativo",
      hint: "Descreva o que a imagem mostra para quem não a vê.",
      max: 300,
      rows: 2,
      visible: (props) => props.decorative !== true,
    },
    { kind: "text", key: "caption", label: "Legenda (opcional)", max: 300, optional: true },
    {
      kind: "select",
      key: "size",
      label: "Tamanho",
      options: IMAGE_SIZES.map((s) => ({ value: s, label: SIZE_LABELS[s] })),
    },
    { kind: "link", key: "link", label: "Link da imagem (opcional)", optional: true },
  ],
});
