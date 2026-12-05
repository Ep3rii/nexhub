import { type MarkType, type NodeType, Schema } from "prosemirror-model";

/**
 * Esquema do ProseMirror do campo de texto formatado: espelho exato da AST `TextDoc`
 * (packages/shared/src/site/richtext.ts; contrato em packages/shared/src/site/richtext-convert.ts;
 * research R6). Só o que existe aqui sobrevive à digitação e ao colar (o `DOMParser` do esquema
 * descarta o resto); o servidor revalida a AST.
 *
 * - nós: `doc` (block+), `paragraph`, `heading` (2–4), `bullet_list`/`ordered_list` (list_item+),
 *   `list_item` (um `paragraph`, sem aninhamento, P6), `text` e `hard_break`;
 * - marcas: `strong`, `em` e `link` (`attrs.link` = `Link` tipado, R8; nunca `href`).
 */
export const richTextSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 2 } },
      defining: true,
      // sem h1 (o título da página é o h1): h1 colado vira título 2; h5/h6 viram título 4
      parseDOM: [
        { tag: "h1", attrs: { level: 2 } },
        { tag: "h2", attrs: { level: 2 } },
        { tag: "h3", attrs: { level: 3 } },
        { tag: "h4", attrs: { level: 4 } },
        { tag: "h5", attrs: { level: 4 } },
        { tag: "h6", attrs: { level: 4 } },
      ],
      toDOM: (node) => [`h${node.attrs.level as number}`, 0],
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", 0],
    },
    ordered_list: {
      group: "block",
      content: "list_item+",
      parseDOM: [{ tag: "ol" }],
      toDOM: () => ["ol", 0],
    },
    // sem aninhamento (P6): um item tem só um parágrafo
    list_item: {
      content: "paragraph",
      defining: true,
      parseDOM: [{ tag: "li" }],
      toDOM: () => ["li", 0],
    },
    text: { group: "inline" },
    hard_break: {
      group: "inline",
      inline: true,
      selectable: false,
      parseDOM: [{ tag: "br" }],
      toDOM: () => ["br"],
    },
  },
  marks: {
    strong: {
      parseDOM: [{ tag: "strong" }, { tag: "b" }],
      toDOM: () => ["strong", 0],
    },
    em: {
      parseDOM: [{ tag: "em" }, { tag: "i" }],
      toDOM: () => ["em", 0],
    },
    // o destino é um `Link` tipado (R8), nunca `href`: sem parseDOM, colar não cria links; no
    // campo o link é só sublinhado (nada de `<a>` clicável dentro do editor)
    link: {
      attrs: { link: {} },
      inclusive: false,
      toDOM: () => ["span", { class: "underline decoration-2", "data-link": "" }, 0],
    },
  },
});

export const nodes = richTextSchema.nodes as {
  doc: NodeType;
  paragraph: NodeType;
  heading: NodeType;
  bullet_list: NodeType;
  ordered_list: NodeType;
  list_item: NodeType;
  text: NodeType;
  hard_break: NodeType;
};

export const marks = richTextSchema.marks as { strong: MarkType; em: MarkType; link: MarkType };
