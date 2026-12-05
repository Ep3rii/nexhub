import { LayoutGrid } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/** Grade (T088; contracts/blocks.md, "Grid"): colunas por tamanho de tela e espaço entre os itens. */
export const gridBlock = defineEditorBlock("Grid", {
  icon: LayoutGrid,
  description: "Itens lado a lado, em quantas colunas couberem em cada tela.",
  fields: [
    {
      kind: "object",
      key: "columns",
      label: "Colunas por tamanho de tela",
      fields: [
        { kind: "number", key: "desktop", label: "No computador", min: 1, max: 4 },
        { kind: "number", key: "tablet", label: "No tablet", min: 1, max: 3 },
        { kind: "number", key: "mobile", label: "No celular", min: 1, max: 2 },
      ],
    },
    { kind: "spacing", key: "gap", label: "Espaço entre os itens" },
    {
      kind: "text",
      key: "label",
      label: "Nome da região (opcional)",
      hint: 'Lido por leitores de tela, ex.: "Serviços".',
      max: 80,
      optional: true,
    },
  ],
});
