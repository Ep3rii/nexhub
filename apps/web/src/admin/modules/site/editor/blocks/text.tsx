import { Type } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/** Texto (T088; contracts/blocks.md, "Text"): texto formatado; o alinhamento fica na "Aparência". */
export const textBlock = defineEditorBlock("Text", {
  icon: Type,
  description: "Parágrafos, títulos, listas e links.",
  fields: [{ kind: "richtext", key: "content", label: "Texto" }],
});
