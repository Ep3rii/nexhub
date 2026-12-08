import { BookUser } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/** Diretório (T133; contracts/blocks.md, "Directory"; FR-028): o que exibir, título e busca. */
export const directoryBlock = defineEditorBlock("Directory", {
  icon: BookUser,
  description: "Departamentos e sistemas do diretório, com busca.",
  fields: [
    { kind: "text", key: "title", label: "Título (opcional)", max: 80, optional: true },
    { kind: "categories", key: "categoryIds", kindsKey: "kinds", label: "Categorias" },
    {
      kind: "text",
      key: "searchPlaceholder",
      label: "Exemplo dentro da busca (opcional)",
      hint: "Aparece no campo de busca enquanto ele está vazio.",
      max: 80,
      optional: true,
    },
  ],
});
