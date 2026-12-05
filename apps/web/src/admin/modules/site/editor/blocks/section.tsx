import {
  isSectionLayout,
  layoutColumns,
  SECTION_LAYOUTS,
  type SectionLayout,
} from "@nexhub/shared/site/style/tokens";
import { Rows3 } from "lucide-react";
import { defineEditorBlock } from "./define.ts";

/** Nomes pt-BR das proporções de colunas (FR-007; o `2-1` é "Conteúdo + barra lateral"). */
export const SECTION_LAYOUT_LABELS: Record<SectionLayout, string> = {
  "1": "Uma coluna",
  "1-1": "Duas colunas iguais",
  "1-2": "Duas colunas (estreita + larga)",
  "2-1": "Conteúdo + barra lateral",
  "1-3": "Duas colunas (1/4 + 3/4)",
  "3-1": "Duas colunas (3/4 + 1/4)",
  "1-1-1": "Três colunas iguais",
  "1-2-1": "Três colunas (central mais larga)",
  "1-1-1-1": "Quatro colunas iguais",
};

/** Seção (T088; contracts/blocks.md, "Section"). Empilhar e ordem das colunas ficam na aba "Tamanho de tela". */
export const sectionBlock = defineEditorBlock("Section", {
  icon: Rows3,
  description: "Faixa da página dividida em colunas.",
  fields: [
    {
      kind: "select",
      key: "layout",
      label: "Colunas",
      hint: "Com menos colunas, o conteúdo das colunas retiradas vai para a última coluna mantida.",
      options: SECTION_LAYOUTS.map((l) => ({ value: l, label: SECTION_LAYOUT_LABELS[l] })),
      // "nunca empilhar" só vale até 2 colunas: ao passar para 3 ou 4, volta ao padrão no mesmo passo
      effects: (value, props) =>
        isSectionLayout(value) && layoutColumns(value) > 2 && props.stackOn === "never"
          ? { stackOn: "mobile" }
          : {},
    },
    {
      kind: "select",
      key: "width",
      label: "Largura",
      options: [
        { value: "contained", label: "Largura de leitura (centralizada)" },
        { value: "full", label: "Largura total" },
      ],
    },
    { kind: "spacing", key: "gap", label: "Espaço entre as colunas" },
    {
      kind: "text",
      key: "label",
      label: "Nome da região (opcional)",
      hint: 'Lido por leitores de tela, ex.: "Destaques".',
      max: 80,
      optional: true,
    },
  ],
});
