import type { DocNode } from "@nexhub/shared/site/doc";
import type { NodeType } from "@nexhub/shared/site/nodes/index";
import { EyeOff, GripVertical } from "lucide-react";
import { type MouseEvent, type ReactNode, useCallback, useEffect, useRef } from "react";
import type { RenderedNode } from "../../../../../site/render/renderDoc.tsx";
import { cn } from "../../../../../ui/cn.ts";
import { useNodeDrag } from "../dnd/hooks.ts";
import { useEditor } from "../model/EditorModel.tsx";
import type { IndexEntry } from "../model/tree-index.ts";
import { nodeLabel, nodeSummary } from "../structure/announce.ts";
import { NodeActionsMenu } from "../structure/NodeActionsMenu.tsx";
import { useCanvas } from "./CanvasContext.ts";
import { HIDDEN_BADGE, hiddenAt } from "./widths.ts";

/**
 * Moldura de cada nó do canvas (research R9, R22), posta pelo gancho `wrapNode` do `renderDoc`:
 * contorno de seleção, barra com o rótulo do tipo (botão que seleciona), a alça "Arrastar
 * <rótulo>" e o botão "Ações" (menu mínimo de mover, T084). Clicar no bloco seleciona o nó; o
 * caminho do teclado é o botão do rótulo (a moldura não é `role="button"` e não aninha controles
 * dentro de outro controle). A barra aparece no nó selecionado e quando recebe o foco.
 *
 * - `Column` não é arrastável no canvas (a ordem das colunas muda pela Estrutura ou pelo menu
 *   "Ações"; contracts/blocks.md, "Column"); a moldura dela leva a classe `nx-col` para que a
 *   ordem das colunas empilhadas da folha gerada (`.nx-n-<seção> > .nx-col:nth-child(n)`) valha
 *   também no canvas, onde a moldura é a filha direta da seção.
 * - Nó oculto na largura atual: fica visível, esmaecido (tons de cinza e contorno tracejado, sem
 *   baixar o contraste do texto) e com o selo "Oculto no celular".
 */

/** Rótulo do nó no canvas e nos nomes dos botões ("Texto “Bem-vindo”", "Coluna 2"). */
export function frameLabel(node: Pick<DocNode, "type" | "props">, entry: IndexEntry | undefined): string {
  if (node.type === "Column") return `${nodeLabel("Column")} ${(entry?.index ?? 0) + 1}`;
  const summary = nodeSummary(node as DocNode);
  const base = nodeLabel(node.type);
  return summary ? `${base} “${summary}”` : base;
}

/** Seletor do botão do rótulo de um nó (alvo do foco depois de um comando). */
export function frameSelector(id: string): string {
  return `[data-frame-select="${id}"]`;
}

type FrameViewProps = {
  node: RenderedNode;
  type: NodeType;
  label: string;
  frameRef: (el: HTMLDivElement | null) => void;
  handleRef?: ((el: Element | null) => void) | undefined;
  isDragging?: boolean;
  isDropTarget?: boolean;
  children: ReactNode;
};

function FrameView({
  node,
  type,
  label,
  frameRef,
  handleRef,
  isDragging,
  isDropTarget,
  children,
}: FrameViewProps) {
  const { state, run, readOnly } = useEditor();
  const { width, focusNode } = useCanvas();
  const selected = state.selection === node.id;
  const hidden = hiddenAt(node.responsive, width);
  const own = useRef<HTMLDivElement | null>(null);

  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      own.current = el;
      frameRef(el);
    },
    [frameRef],
  );

  // Seleção vinda da Estrutura: o nó selecionado aparece na área visível do canvas.
  useEffect(() => {
    if (selected) own.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);

  const select = useCallback(
    (event: MouseEvent) => {
      // O clique vale só para o nó mais interno (as molduras de fora não mudam a seleção).
      event.stopPropagation();
      if (state.selection !== node.id) run({ type: "select", id: node.id });
    },
    [run, state.selection, node.id],
  );

  const typeLabel = type === "Column" ? label : nodeLabel(type);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: o clique no bloco é atalho do mouse; o teclado seleciona pelo botão do rótulo
    // biome-ignore lint/a11y/useKeyWithClickEvents: o teclado seleciona pelo botão do rótulo
    <div
      ref={setRef}
      data-node-frame={node.id}
      data-node-type={type}
      data-selected={selected ? "" : undefined}
      data-hidden={hidden ? "" : undefined}
      className={cn(
        "nx-ed-frame relative min-w-0 outline-offset-2",
        type === "Column" && "nx-col flex flex-col [&>.nx-col]:grow",
        selected
          ? "outline-2 outline-brand-700 outline-solid"
          : "hover:outline-1 hover:outline-ink-400 hover:outline-dashed",
        hidden && "grayscale outline-1 outline-ink-500 outline-dashed",
        isDropTarget && "outline-2 outline-brand-700 outline-dashed",
        isDragging && "opacity-50",
      )}
      onClick={select}
    >
      {children}
      <div
        className={cn(
          "nx-ed-chrome absolute top-1 right-1 z-10 flex items-center gap-0.5 rounded-md border border-ink-300 bg-white p-0.5 font-sans text-ink-900 shadow-sm",
          !selected &&
            "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
        )}
      >
        <button
          type="button"
          data-frame-select={node.id}
          aria-label={label}
          aria-pressed={selected}
          className="inline-flex min-h-7 items-center rounded px-2 text-xs font-medium text-ink-900 hover:bg-ink-100"
          onClick={(e) => {
            e.stopPropagation();
            run({ type: "select", id: node.id });
          }}
        >
          {typeLabel}
        </button>
        {handleRef && !readOnly && (
          <button
            ref={handleRef}
            type="button"
            aria-label={`Arrastar ${label}`}
            aria-roledescription="bloco arrastável"
            className="inline-flex size-7 cursor-grab items-center justify-center rounded text-ink-700 hover:bg-ink-100"
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical aria-hidden="true" className="size-4" />
          </button>
        )}
        {readOnly ? null : <NodeActionsMenu nodeId={node.id} nodeLabel={label} focusNode={focusNode} />}
      </div>
      {hidden && (
        <span className="nx-ed-chrome pointer-events-none absolute bottom-1 left-1 z-10 inline-flex items-center gap-1 rounded bg-ink-900 px-1.5 py-0.5 font-sans text-xs font-medium text-white">
          <EyeOff aria-hidden="true" className="size-3.5" />
          {HIDDEN_BADGE[width]}
        </span>
      )}
    </div>
  );
}

/** Moldura de um nó arrastável (todos menos `Column`). */
function DraggableFrame({
  node,
  type,
  entry,
  label,
  children,
}: {
  node: RenderedNode;
  type: NodeType;
  entry: IndexEntry | undefined;
  label: string;
  children: ReactNode;
}) {
  const { readOnly } = useEditor();
  const drag = useNodeDrag({
    id: node.id,
    type,
    label,
    parentId: entry?.parentId ?? null,
    index: entry?.index ?? 0,
    disabled: entry === undefined || readOnly,
  });
  return (
    <FrameView
      node={node}
      type={type}
      label={label}
      frameRef={drag.ref}
      handleRef={drag.handleRef}
      isDragging={drag.isDragging}
      isDropTarget={drag.isDropTarget}
    >
      {children}
    </FrameView>
  );
}

const noRef = () => {};

export function NodeFrame({ node, children }: { node: RenderedNode; children: ReactNode }) {
  const { index } = useEditor();
  const type = node.type as NodeType;
  const entry = index.get(node.id);
  const label = frameLabel({ type, props: node.props }, entry);
  if (type === "Column")
    return (
      <FrameView node={node} type={type} label={label} frameRef={noRef}>
        {children}
      </FrameView>
    );
  return (
    <DraggableFrame node={node} type={type} entry={entry} label={label}>
      {children}
    </DraggableFrame>
  );
}
