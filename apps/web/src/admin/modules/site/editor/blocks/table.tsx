import { Table } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/** Tabela (T088; contracts/blocks.md, "Table"; FR-008a). */
export const tableBlock = defineEditorBlock("Table", {
  icon: Table,
  description: "Dados em linhas e colunas, com legenda e cabeçalho.",
  fields: [{ kind: "table", key: "table", label: "Tabela" }],
});
