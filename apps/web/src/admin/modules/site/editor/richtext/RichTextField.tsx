import "prosemirror-view/style/prosemirror.css";
import type { Link } from "@nexhub/shared/site/link";
import { TEXT_LIMITS, type TextDoc, textDocLength } from "@nexhub/shared/site/richtext";
import { normalizeTextDoc } from "@nexhub/shared/site/richtext-convert";
import { Bold, Italic, Link2, List, ListOrdered } from "lucide-react";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { splitListItem } from "prosemirror-schema-list";
import { type Command, EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { type FocusEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { cn } from "../../../../../ui/cn.ts";
import {
  activeList,
  astFromDoc,
  BLOCK_KINDS,
  type BlockKind,
  canLink,
  currentBlockKind,
  docFromAst,
  insertHardBreak,
  isMarkActive,
  type LinkRange,
  linkAt,
  removeLink,
  setBlockKind,
  setLink,
  toggleEm,
  toggleList,
  toggleStrong,
} from "./commands.ts";
import { LinkDialog, type LoadPages } from "./LinkDialog.tsx";
import { marks, nodes, richTextSchema } from "./schema.ts";

/**
 * Campo de texto formatado do editor sobre o ProseMirror direto (FR-008; research R6, R22, R28).
 * Esta pasta é a **única** que importa `prosemirror-*` (Biome).
 *
 * - O valor entra e sai como AST `TextDoc`; o esquema (schema.ts) espelha a AST e as conversões
 *   são as de `packages/shared/src/site/richtext-convert.ts`.
 * - Desfazer: o histórico do ProseMirror cuida do desfazer **dentro** do campo; ao sair do campo
 *   (foco fora dele, ou o campo desmontado), a alteração inteira chega por `onCommit` uma única
 *   vez — um passo do histórico do editor. `onInput` acompanha cada tecla sem gravar nada.
 * - Barra própria em pt-BR (`aria-pressed`, Ctrl+B, Ctrl+I, Ctrl+K), diálogo de link com o
 *   `linkSchema`, `role="textbox"`, `aria-multiline="true"` e rótulo associado.
 * - CSP (R3): o ProseMirror não cria `<style>`; o CSS dele é o arquivo importado acima (servido
 *   por `'self'`) e os ajustes em execução usam `element.style` (CSSOM).
 */

const BLOCK_LABELS: Record<BlockKind, string> = {
  paragraph: "Parágrafo",
  h2: "Título 2",
  h3: "Título 3",
  h4: "Título 4",
};

type ToolState = {
  strong: boolean;
  em: boolean;
  block: BlockKind | null;
  list: "bullet_list" | "ordered_list" | null;
  link: boolean;
  canLink: boolean;
};

function toolState(state: EditorState): ToolState {
  return {
    strong: isMarkActive(state, marks.strong),
    em: isMarkActive(state, marks.em),
    block: currentBlockKind(state),
    list: activeList(state),
    link: linkAt(state) !== null,
    canLink: canLink(state),
  };
}

const keyOf = (doc: TextDoc) => JSON.stringify(doc);
const BOX = "min-h-24 rounded-md border bg-white px-3 py-2 focus:outline-2";

type LinkEdit = { range: LinkRange | { link: null; from: number; to: number }; text: string };

export interface RichTextFieldProps {
  label: string;
  /** Valor atual (AST). Mudanças vindas de fora (desfazer do editor) só entram com o campo sem foco. */
  value: TextDoc;
  /** Ao sair do campo, se o texto mudou: um passo do histórico do editor (research R22). */
  onCommit: (doc: TextDoc) => void;
  /** A cada alteração dentro do campo (contadores, sonda); não grava no histórico. */
  onInput?: ((doc: TextDoc) => void) | undefined;
  /** Busca de páginas para links internos (`siteApi.pageOptions`); sem ela, só links externos. */
  loadPages?: LoadPages | undefined;
  /** Perfil sem `site.pages: view`: o diálogo explica em vez de buscar páginas. */
  pagesDenied?: boolean | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  className?: string | undefined;
}

export function RichTextField({
  label,
  value,
  onCommit,
  onInput,
  loadPages,
  pagesDenied,
  hint,
  error,
  className,
}: RichTextFieldProps) {
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const hintId = hint ? `${baseId}-hint` : undefined;
  const errorId = error ? `${baseId}-error` : undefined;
  const limitId = `${baseId}-limit`;
  const wrapper = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef({ onCommit, onInput });
  callbacks.current = { onCommit, onInput };
  // AST canônica do último valor confirmado: recebido de fora ou entregue por `onCommit`
  const committed = useRef(keyOf(normalizeTextDoc(value)));
  const initial = useRef(value);
  const dialogOpen = useRef(false);
  const openLinkRef = useRef<() => void>(() => {});
  const [tools, setTools] = useState<ToolState>({
    strong: false,
    em: false,
    block: "paragraph",
    list: null,
    link: false,
    canLink: false,
  });
  const [length, setLength] = useState(() => textDocLength(value));
  const [linkEdit, setLinkEdit] = useState<LinkEdit | null>(null);

  /** Entrega a alteração do campo como um passo, se houver alteração. */
  const commit = useCallback(() => {
    const v = view.current;
    if (!v) return;
    const doc = astFromDoc(v.state.doc);
    const key = keyOf(doc);
    if (key === committed.current) return;
    committed.current = key;
    callbacks.current.onCommit(doc);
  }, []);

  const createState = useCallback(
    (doc: TextDoc) =>
      EditorState.create({
        schema: richTextSchema,
        doc: docFromAst(doc),
        plugins: [
          history(),
          keymap({
            "Mod-b": toggleStrong,
            "Mod-i": toggleEm,
            "Mod-k": () => {
              openLinkRef.current();
              return true;
            },
            "Mod-z": undo,
            "Mod-Shift-z": redo,
            "Mod-y": redo,
            "Shift-Enter": insertHardBreak,
            Enter: splitListItem(nodes.list_item),
          }),
          keymap(baseKeymap),
        ],
      }),
    [],
  );

  useEffect(() => {
    const mount = host.current;
    if (!mount) return;
    const v = new EditorView(mount, {
      state: createState(initial.current),
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
        class: cn(BOX, "border-ink-500"),
      },
      dispatchTransaction(tr) {
        const next = v.state.apply(tr);
        v.updateState(next);
        setTools(toolState(next));
        if (tr.docChanged) {
          const doc = astFromDoc(next.doc);
          setLength(textDocLength(doc));
          callbacks.current.onInput?.(doc);
        }
      },
    });
    view.current = v;
    setTools(toolState(v.state));
    return () => {
      // desmontar com alteração pendente (ex.: outro nó selecionado sem tirar o foco) também
      // fecha o passo, para nada se perder
      commit();
      v.destroy();
      view.current = null;
    };
  }, [labelId, createState, commit]);

  // valor trocado de fora (desfazer/refazer do editor, restauração): recria o campo
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const key = keyOf(normalizeTextDoc(value));
    if (key === committed.current || v.hasFocus()) return;
    committed.current = key;
    v.updateState(createState(value));
    setTools(toolState(v.state));
    setLength(textDocLength(value));
  }, [value, createState]);

  // atributos de acessibilidade que dependem das props e do limite
  const over = length > TEXT_LIMITS.chars;
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const invalid = Boolean(error) || over;
    const described = [hintId, errorId, over ? limitId : undefined].filter(Boolean).join(" ");
    v.setProps({
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
        ...(described ? { "aria-describedby": described } : {}),
        ...(invalid ? { "aria-invalid": "true" } : {}),
        class: cn(BOX, invalid ? "border-red-700" : "border-ink-500"),
      },
    });
  }, [labelId, hintId, errorId, limitId, error, over]);

  const onBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (dialogOpen.current) return;
    const next = e.relatedTarget;
    if (next instanceof Node && wrapper.current?.contains(next)) return; // foco na própria barra
    commit();
  };

  const run = (cmd: Command) => {
    const v = view.current;
    if (!v) return;
    cmd(v.state, v.dispatch);
    v.focus();
  };

  const openLink = () => {
    const v = view.current;
    if (!v || !canLink(v.state)) return;
    const found = linkAt(v.state);
    const { from, to } = v.state.selection;
    const range = found ?? { link: null, from, to };
    dialogOpen.current = true;
    setLinkEdit({ range, text: v.state.doc.textBetween(range.from, range.to, " ") });
  };
  openLinkRef.current = openLink;

  const closeLink = () => {
    setLinkEdit(null);
    // o foco volta ao texto; só então "sair do campo" volta a valer
    setTimeout(() => {
      dialogOpen.current = false;
      view.current?.focus();
    }, 0);
  };

  const applyLink = (link: Link) => {
    const v = view.current;
    if (v && linkEdit) setLink(link, linkEdit.range.from, linkEdit.range.to)(v.state, v.dispatch);
    closeLink();
  };

  const dropLink = () => {
    const v = view.current;
    if (v && linkEdit) removeLink(linkEdit.range.from, linkEdit.range.to)(v.state, v.dispatch);
    closeLink();
  };

  const toolButton = (opts: {
    name: string;
    icon: ReactNode;
    pressed: boolean;
    shortcut?: string;
    disabled?: boolean;
    onClick: () => void;
  }) => (
    <button
      type="button"
      aria-label={opts.name}
      aria-pressed={opts.pressed}
      aria-keyshortcuts={opts.shortcut}
      aria-disabled={opts.disabled || undefined}
      title={opts.shortcut ? `${opts.name} (${opts.shortcut.replace("Control", "Ctrl")})` : opts.name}
      // o foco fica no texto: clicar na barra não tira a seleção do campo
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!opts.disabled) opts.onClick();
      }}
      className={cn(
        "inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border border-ink-400 px-2 text-sm",
        opts.pressed ? "bg-brand-100 text-brand-950" : "bg-white text-ink-900 hover:bg-ink-100",
        opts.disabled && "cursor-not-allowed text-ink-500 hover:bg-white",
      )}
    >
      {opts.icon}
    </button>
  );

  const icon = "size-4";

  return (
    <div ref={wrapper} onBlurCapture={onBlurCapture} className={cn("flex flex-col gap-2", className)}>
      <span id={labelId} className="text-sm font-medium text-ink-900">
        {label}
      </span>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-700">
          {hint}
        </p>
      ) : null}
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">Formatação de {label}</legend>
        <select
          aria-label="Estilo do parágrafo"
          value={tools.block ?? ""}
          onChange={(e) => {
            if (e.target.value) run(setBlockKind(e.target.value as BlockKind));
          }}
          className="min-h-10 rounded-md border border-ink-400 bg-white px-2 text-sm text-ink-900"
        >
          {tools.block === null ? <option value="">Vários estilos</option> : null}
          {BLOCK_KINDS.map((k) => (
            <option key={k} value={k}>
              {BLOCK_LABELS[k]}
            </option>
          ))}
        </select>
        {toolButton({
          name: "Negrito",
          icon: <Bold aria-hidden="true" className={icon} />,
          pressed: tools.strong,
          shortcut: "Control+B",
          onClick: () => run(toggleStrong),
        })}
        {toolButton({
          name: "Itálico",
          icon: <Italic aria-hidden="true" className={icon} />,
          pressed: tools.em,
          shortcut: "Control+I",
          onClick: () => run(toggleEm),
        })}
        {toolButton({
          name: "Lista com marcadores",
          icon: <List aria-hidden="true" className={icon} />,
          pressed: tools.list === "bullet_list",
          onClick: () => run(toggleList("bullet_list")),
        })}
        {toolButton({
          name: "Lista numerada",
          icon: <ListOrdered aria-hidden="true" className={icon} />,
          pressed: tools.list === "ordered_list",
          onClick: () => run(toggleList("ordered_list")),
        })}
        {toolButton({
          name: tools.link ? "Editar link" : "Inserir link",
          icon: <Link2 aria-hidden="true" className={icon} />,
          pressed: tools.link,
          shortcut: "Control+K",
          disabled: !tools.canLink,
          onClick: openLink,
        })}
      </fieldset>
      <div ref={host} />
      {error ? (
        <p id={errorId} className="text-sm font-medium text-red-800">
          {error}
        </p>
      ) : null}
      <p id={limitId} aria-live="polite" className="text-sm font-medium text-red-800 empty:hidden">
        {over
          ? `O texto tem ${length.toLocaleString("pt-BR")} caracteres; o máximo é ${TEXT_LIMITS.chars.toLocaleString("pt-BR")}.`
          : ""}
      </p>
      {linkEdit ? (
        <LinkDialog
          open
          initial={linkEdit.range.link}
          text={linkEdit.text}
          loadPages={loadPages}
          pagesDenied={pagesDenied}
          onApply={applyLink}
          onRemove={linkEdit.range.link ? dropLink : undefined}
          onClose={closeLink}
        />
      ) : null}
    </div>
  );
}
