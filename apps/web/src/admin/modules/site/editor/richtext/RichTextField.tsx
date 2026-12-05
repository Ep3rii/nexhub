import "prosemirror-view/style/prosemirror.css";
import type { PmNode } from "@nexhub/shared/site/richtext-convert";
import { baseKeymap, toggleMark } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { type MarkType, Node as PmDocNode, Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../../../../../ui/cn.ts";

/**
 * Campo de texto formatado do editor sobre o ProseMirror direto (research R6, R28). É a **única**
 * pasta que importa `prosemirror-*` (Biome).
 *
 * O esquema espelha a AST do texto (`packages/shared/src/site/richtext-convert.ts`): o valor
 * entra e sai como JSON do ProseMirror e as conversões `astToPm`/`pmToAst` ficam no `shared`.
 * Colar de outros programas passa pelo `DOMParser` deste esquema, que descarta o resto.
 *
 * CSP (R3): o ProseMirror não cria `<style>`; o CSS dele é o arquivo importado acima (servido
 * por `'self'`) e os ajustes em execução usam `element.style` (CSSOM).
 *
 * Versão mínima do spike (T065): barra com negrito e itálico; títulos, listas e o diálogo de
 * link entram com o bloco Texto.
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
      parseDOM: [
        { tag: "h2", attrs: { level: 2 } },
        { tag: "h3", attrs: { level: 3 } },
        { tag: "h4", attrs: { level: 4 } },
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
    // o destino é um `Link` tipado (R8), nunca `href`: sem parseDOM, colar não cria links
    link: {
      attrs: { link: {} },
      inclusive: false,
      toDOM: () => ["span", { class: "underline" }, 0],
    },
  },
});

const { strong, em } = richTextSchema.marks as { strong: MarkType; em: MarkType };

function isMarkActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

function docFrom(value: PmNode | undefined): PmDocNode | undefined {
  if (!value) return undefined;
  try {
    return PmDocNode.fromJSON(richTextSchema, value);
  } catch {
    return undefined;
  }
}

export interface RichTextFieldProps {
  label: string;
  /** Valor inicial (JSON do ProseMirror); trocar depois de montado não recria o campo. */
  defaultValue?: PmNode;
  onChange?: (value: PmNode) => void;
  className?: string;
}

export function RichTextField({ label, defaultValue, onChange, className }: RichTextFieldProps) {
  const labelId = useId();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  const initial = useRef(defaultValue);
  const [active, setActive] = useState({ strong: false, em: false });

  useEffect(() => {
    const mount = host.current;
    if (!mount) return;
    const state = EditorState.create({
      schema: richTextSchema,
      doc: docFrom(initial.current),
      plugins: [
        history(),
        keymap({
          "Mod-b": toggleMark(strong),
          "Mod-i": toggleMark(em),
          "Mod-z": undo,
          "Mod-Shift-z": redo,
          "Mod-y": redo,
        }),
        keymap(baseKeymap),
      ],
    });
    const v = new EditorView(mount, {
      state,
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
        class: "min-h-24 rounded-md border border-ink-400 bg-white px-3 py-2 focus:outline-2",
      },
      dispatchTransaction(tr) {
        const next = v.state.apply(tr);
        v.updateState(next);
        setActive({ strong: isMarkActive(next, strong), em: isMarkActive(next, em) });
        if (tr.docChanged) changed.current?.(next.doc.toJSON() as PmNode);
      },
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, [labelId]);

  const run = (type: MarkType) => {
    const v = view.current;
    if (!v) return;
    toggleMark(type)(v.state, v.dispatch);
    v.focus();
  };

  const toolButton = (name: string, shortcut: string, type: MarkType, pressed: boolean) => (
    <button
      type="button"
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut}
      title={`${name} (${shortcut.replace("Control", "Ctrl")})`}
      // o foco fica no texto: clicar na barra não tira a seleção do campo
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => run(type)}
      className={cn(
        "min-h-10 min-w-10 rounded-md border border-ink-400 px-3 text-sm",
        pressed ? "bg-brand-100 text-brand-950" : "bg-white text-ink-900 hover:bg-ink-100",
      )}
    >
      {name}
    </button>
  );

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <span id={labelId} className="text-sm font-medium text-ink-900">
        {label}
      </span>
      <fieldset className="flex gap-2">
        <legend className="sr-only">Formatação de {label}</legend>
        {toolButton("Negrito", "Control+B", strong, active.strong)}
        {toolButton("Itálico", "Control+I", em, active.em)}
      </fieldset>
      <div ref={host} />
    </div>
  );
}
