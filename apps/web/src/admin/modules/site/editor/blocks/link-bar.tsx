import { LINK_BAR_MAX_ITEMS } from "@nexhub/shared/site/nodes/link-bar";
import { Link2 } from "lucide-react";
import { defineEditorBlock, textOf } from "./define.ts";

/** Barra de links (T088; contracts/blocks.md, "LinkBar"). */
export const linkBarBlock = defineEditorBlock("LinkBar", {
  icon: Link2,
  description: "Lista de links lado a lado, como um menu de atalhos.",
  fields: [
    { kind: "text", key: "title", label: "Título (opcional)", max: 80, optional: true },
    {
      kind: "list",
      key: "items",
      label: "Links",
      max: LINK_BAR_MAX_ITEMS,
      itemLabel: "link",
      newItem: () => ({ label: "" }),
      describe: (item) => textOf(item.label),
      itemFields: [
        { kind: "text", key: "label", label: "Texto do link", max: 80 },
        { kind: "link", key: "link", label: "Destino" },
      ],
    },
  ],
});
