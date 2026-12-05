import type { Link } from "@nexhub/shared/site/link";
import type { TextDoc } from "@nexhub/shared/site/richtext";
import { astToPm, type PmNode, pmToAst } from "@nexhub/shared/site/richtext-convert";
import { setBlockType, toggleMark } from "prosemirror-commands";
import { type MarkType, type NodeType, Node as PmDocNode } from "prosemirror-model";
import { liftListItem, wrapInList } from "prosemirror-schema-list";
import { type Command, type EditorState, Selection, type Transaction } from "prosemirror-state";
import { marks, nodes, richTextSchema } from "./schema.ts";

/**
 * Comandos e leituras do campo de texto formatado sobre o `EditorState` do ProseMirror (puros:
 * sem DOM, testáveis no Vitest). A barra de ferramentas e os atalhos usam só o que está aqui.
 */

// ------------------------------------------------------------------ conversão

/** Documento do ProseMirror a partir da AST; AST que o esquema recusa vira documento vazio. */
export function docFromAst(value: TextDoc): PmDocNode {
  try {
    const doc = PmDocNode.fromJSON(richTextSchema, astToPm(value));
    doc.check();
    return doc;
  } catch {
    return PmDocNode.fromJSON(richTextSchema, astToPm({ v: 1, blocks: [] }));
  }
}

/** AST canônica (richtext-convert) do documento do campo. */
export function astFromDoc(doc: PmDocNode): TextDoc {
  return pmToAst(doc.toJSON() as PmNode);
}

// ------------------------------------------------------------------ composição

/**
 * Executa comandos em sequência, cada um sobre o resultado do anterior, e despacha **uma**
 * transação com todos os passos (um único passo no desfazer do campo). Falha se algum falhar.
 */
export function sequence(...cmds: Command[]): Command {
  return (state, dispatch) => {
    const tr = state.tr;
    let current = state;
    for (const cmd of cmds) {
      const out: Transaction[] = [];
      if (!cmd(current, (t) => out.push(t))) return false;
      const step = out[0];
      if (!step) continue;
      for (const s of step.steps) tr.step(s);
      tr.setSelection(Selection.fromJSON(tr.doc, step.selection.toJSON()));
      current = current.apply(step);
    }
    if (dispatch) dispatch(tr.scrollIntoView());
    return true;
  };
}

// ------------------------------------------------------------------ marcas

export function isMarkActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

export const toggleStrong: Command = toggleMark(marks.strong);
export const toggleEm: Command = toggleMark(marks.em);

/** Quebra de linha dentro do parágrafo (Shift+Enter). */
export const insertHardBreak: Command = (state, dispatch) => {
  if (dispatch) dispatch(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
  return true;
};

// ------------------------------------------------------------------ estilo do parágrafo

export type BlockKind = "paragraph" | "h2" | "h3" | "h4";
export const BLOCK_KINDS: readonly BlockKind[] = ["paragraph", "h2", "h3", "h4"];

function kindOf(node: PmDocNode): BlockKind | null {
  if (node.type === nodes.paragraph) return "paragraph";
  if (node.type === nodes.heading) return `h${node.attrs.level as 2 | 3 | 4}`;
  return null;
}

/** Estilo dos blocos de texto da seleção; `null` se a seleção mistura estilos. */
export function currentBlockKind(state: EditorState): BlockKind | null {
  const { from, to } = state.selection;
  let kind: BlockKind | null | undefined;
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isTextblock) return true;
    const k = kindOf(node);
    if (kind === undefined) kind = k;
    else if (kind !== k) kind = null;
    return false;
  });
  return kind ?? null;
}

/** Lista que contém o início da seleção, se houver. */
export function activeList(state: EditorState): "bullet_list" | "ordered_list" | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const type = $from.node(d).type;
    if (type === nodes.bullet_list) return "bullet_list";
    if (type === nodes.ordered_list) return "ordered_list";
  }
  return null;
}

const toParagraph: Command = (state, dispatch) =>
  // já é parágrafo em todos os blocos: nada a fazer, mas a sequência continua
  currentBlockKind(state) === "paragraph" ? true : setBlockType(nodes.paragraph)(state, dispatch);

const liftOutOfList: Command = liftListItem(nodes.list_item);

/**
 * Troca o estilo dos blocos da seleção. Título dentro de lista não existe no esquema: o item sai
 * da lista e vira título, num passo só.
 */
export function setBlockKind(kind: BlockKind): Command {
  const target: Command =
    kind === "paragraph"
      ? setBlockType(nodes.paragraph)
      : setBlockType(nodes.heading, { level: Number(kind.slice(1)) });
  return (state, dispatch) => {
    if (currentBlockKind(state) === kind) return false;
    if (kind !== "paragraph" && activeList(state)) return sequence(liftOutOfList, target)(state, dispatch);
    return target(state, dispatch);
  };
}

// ------------------------------------------------------------------ listas

function findListDepth(state: EditorState): number {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const type = $from.node(d).type;
    if (type === nodes.bullet_list || type === nodes.ordered_list) return d;
  }
  return -1;
}

/**
 * Liga ou desliga a lista: na mesma lista, os itens selecionados saem dela; na outra lista, troca
 * o tipo da lista; fora de lista, os blocos (títulos viram parágrafos) entram numa lista nova.
 */
export function toggleList(kind: "bullet_list" | "ordered_list"): Command {
  const type: NodeType = nodes[kind];
  return (state, dispatch) => {
    const current = activeList(state);
    if (current === kind) return liftOutOfList(state, dispatch);
    if (current) {
      const depth = findListDepth(state);
      if (dispatch) dispatch(state.tr.setNodeMarkup(state.selection.$from.before(depth), type));
      return true;
    }
    return sequence(toParagraph, wrapInList(type))(state, dispatch);
  };
}

// ------------------------------------------------------------------ links

export type LinkRange = { link: Link; from: number; to: number };

/**
 * Link sob o início da seleção (ou logo antes do cursor) e o trecho contínuo que ele cobre no
 * parágrafo. Com seleção não vazia, só conta se a seleção estiver inteira dentro do link.
 */
export function linkAt(state: EditorState): LinkRange | null {
  const { $from, from, to, empty } = state.selection;
  const type = marks.link;
  const mark = type.isInSet($from.nodeAfter?.marks ?? []) ?? type.isInSet($from.nodeBefore?.marks ?? []);
  if (!mark) return null;
  const start = $from.start();
  const pos = $from.pos;
  let found: { from: number; to: number } | null = null;
  let segFrom = -1;
  let segTo = -1;
  const close = () => {
    if (!found && segFrom >= 0 && segFrom <= pos && pos <= segTo) found = { from: segFrom, to: segTo };
    segFrom = -1;
  };
  $from.parent.forEach((child, offset) => {
    const cs = start + offset;
    if (mark.isInSet(child.marks)) {
      if (segFrom < 0) segFrom = cs;
      segTo = cs + child.nodeSize;
    } else close();
  });
  close();
  const range = found as { from: number; to: number } | null;
  if (!range) return null;
  if (!empty && (from < range.from || to > range.to)) return null;
  return { link: mark.attrs.link as Link, from: range.from, to: range.to };
}

/** Há onde aplicar link: texto selecionado ou cursor dentro de um link existente. */
export function canLink(state: EditorState): boolean {
  return !state.selection.empty || linkAt(state) !== null;
}

/** Aplica `link` ao trecho (substitui o link anterior, se houver). */
export function setLink(link: Link, from: number, to: number): Command {
  return (state, dispatch) => {
    if (from >= to) return false;
    if (dispatch)
      dispatch(
        state.tr
          .removeMark(from, to, marks.link)
          .addMark(from, to, marks.link.create({ link }))
          .scrollIntoView(),
      );
    return true;
  };
}

export function removeLink(from: number, to: number): Command {
  return (state, dispatch) => {
    if (from >= to) return false;
    if (dispatch) dispatch(state.tr.removeMark(from, to, marks.link));
    return true;
  };
}
