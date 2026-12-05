import { Columns2 } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/**
 * Coluna (T088; contracts/blocks.md, "Column"): sem props. Não vai para a paleta; nasce e some
 * com o `layout` da seção. Aceita aparência e opções por tamanho de tela.
 */
export const columnBlock = defineEditorBlock("Column", {
  icon: Columns2,
  description: "Coluna de uma seção.",
  insertable: false,
  fields: [],
});
