import { MousePointerClick } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/** Botão (T088; contracts/blocks.md, "Button"): rótulo, destino e variante de cor. */
export const buttonBlock = defineEditorBlock("Button", {
  icon: MousePointerClick,
  description: "Chamada para uma página, endereço, e-mail ou telefone.",
  fields: [
    { kind: "text", key: "label", label: "Rótulo do botão", max: 80 },
    { kind: "link", key: "link", label: "Destino" },
    {
      kind: "select",
      key: "variant",
      label: "Estilo",
      options: [
        { value: "primary", label: "Principal" },
        { value: "secondary", label: "Secundário" },
      ],
    },
  ],
});
