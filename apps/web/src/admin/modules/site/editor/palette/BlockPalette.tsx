import type { DocScope } from "@nexhub/shared/site/doc";
import { allowedIn, type NodeType } from "@nexhub/shared/site/nodes/index";
import { GripVertical } from "lucide-react";
import { useMemo } from "react";
import { cn } from "../../../../../ui/cn.ts";
import { type EditorBlockDef, insertableBlocks } from "../blocks/index.ts";
import { usePaletteDrag } from "../dnd/hooks.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { allowedTypes, paletteTarget, targetPhrase, useInsertCommand } from "./insert.ts";

/**
 * Paleta de blocos do editor (research R9, R22; FR-006): cada tipo inserível do `editorBlocks`
 * (sem `Column`) aparece como um **botão que insere** (depois do nó selecionado; com uma coluna
 * selecionada, no fim dela; sem seleção, no fim do documento) e como um **item arrastável** pela
 * alça "Arrastar <rótulo>" (a soltura no canvas vira um único `insert`). O botão só fica ativo
 * para os tipos que cabem no lugar selecionado; o arrasto continua valendo para qualquer zona que
 * aceite o tipo. Precisa estar dentro do `DndRoot`, do `EditorModelProvider` e do
 * `EditorAnnouncer` (o resultado da inserção é anunciado na região `aria-live`).
 */

/** No cabeçalho e no rodapé: o que a paleta explica sobre a lista menor de blocos (FR-025). */
const LAYOUT_HINT: Partial<Record<DocScope, string>> = {
  header: "O cabeçalho aceita só os blocos abaixo.",
  footer: "O rodapé aceita só os blocos abaixo.",
};

function PaletteItem({
  block,
  description,
  allowed,
  onInsert,
}: {
  block: EditorBlockDef;
  description: string;
  allowed: boolean;
  onInsert: (type: NodeType) => void;
}) {
  const drag = usePaletteDrag({ type: block.type, label: block.label });
  const Icon = block.icon;
  return (
    <li
      ref={drag.ref}
      data-palette-item={block.type}
      className={cn(
        "flex items-stretch gap-1 rounded-md border border-ink-300 bg-white",
        drag.isDragging && "opacity-60",
      )}
    >
      <button
        type="button"
        disabled={!allowed}
        className="flex min-h-10 min-w-0 flex-1 items-start gap-2 rounded-md p-2 text-left hover:bg-ink-50 disabled:cursor-not-allowed disabled:text-ink-600 disabled:hover:bg-transparent"
        onClick={() => onInsert(block.type)}
      >
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium">{block.label}</span>
          <span className="text-xs text-ink-700">{description}</span>
        </span>
      </button>
      <button
        ref={drag.handleRef}
        type="button"
        aria-label={`Arrastar ${block.label}`}
        aria-roledescription="bloco arrastável"
        className="inline-flex w-7 shrink-0 cursor-grab items-center justify-center rounded-md text-ink-700 hover:bg-ink-100"
      >
        <GripVertical aria-hidden="true" className="size-4" />
      </button>
    </li>
  );
}

export interface BlockPaletteProps {
  className?: string;
  /** Lista só os tipos permitidos no documento (cabeçalho e rodapé), em vez de desativar os outros. */
  onlyPermitted?: boolean;
}

export function BlockPalette({ className, onlyPermitted = false }: BlockPaletteProps) {
  const { state } = useEditor();
  const insert = useInsertCommand();
  const scope = state.doc.scope;
  const hint = onlyPermitted ? LAYOUT_HINT[scope] : undefined;
  const blocks = useMemo(
    () =>
      insertableBlocks().filter(
        (b) => !onlyPermitted || allowedIn(b.type, "root", scope) || allowedIn(b.type, "Column", scope),
      ),
    [scope, onlyPermitted],
  );
  const target = useMemo(() => paletteTarget(state.doc, state.selection), [state.doc, state.selection]);
  const allowed = useMemo(
    () =>
      allowedTypes(
        state.doc,
        blocks.map((b) => b.type),
        target,
      ),
    [state.doc, blocks, target],
  );
  const where = useMemo(() => targetPhrase(state.doc, target), [state.doc, target]);

  return (
    <section aria-label="Blocos" className={className}>
      <h2 className="mb-1 px-1 text-sm font-semibold text-ink-900">Blocos</h2>
      {hint ? <p className="mb-1 px-1 text-xs text-ink-700">{hint}</p> : null}
      <p className="mb-2 px-1 text-xs text-ink-700">{where}</p>
      <ul className="flex flex-col gap-1.5">
        {blocks.map((block) => (
          <PaletteItem
            key={block.type}
            block={block}
            description={hint && block.type === "Section" ? "Faixa dividida em colunas." : block.description}
            allowed={allowed.has(block.type)}
            onInsert={(type) => insert(type, target)}
          />
        ))}
      </ul>
    </section>
  );
}
