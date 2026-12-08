import { useCallback, useMemo } from "react";
import { type CanDrop, canDropInDoc, type DropCommand } from "../dnd/index.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { useInsertCommand } from "../palette/insert.ts";
import { useMoveAnnouncer } from "../structure/useMoveCommand.ts";
import { frameSelector } from "./NodeFrame.tsx";

/**
 * Ligação do `DndRoot` ao modelo (research R22; FR-043): `canDrop` é a regra de soltura do
 * documento atual e `onCommand` aplica o único comando da soltura (`move` ou `insert`, um passo de
 * desfazer) e anuncia o resultado, ou o motivo da recusa, na região `aria-live` do editor, a partir
 * do documento depois do comando. Depois de uma soltura aceita, o foco vai para o nó movido ou
 * inserido (o botão do rótulo na moldura), a não ser que já esteja dentro dele (no arrasto por
 * teclado, o dnd-kit devolve o foco à alça). Uso: `<DndRoot {...useEditorDnd()}>` em volta do
 * canvas e da paleta (dentro do `EditorModelProvider` e do `EditorAnnouncer`).
 */

/** Atributos do plugin `Feedback` do dnd-kit enquanto a operação (com a soltura) não termina. */
const DND_BUSY = "[data-dnd-dragging], [data-dnd-dropping], [data-dnd-placeholder]";

/**
 * Põe o foco no nó depois da soltura. Espera o documento novo ser pintado **e** a animação de
 * soltura terminar (até 1 s): até lá o dnd-kit ainda mexe no elemento arrastado e deixa uma cópia
 * dele no lugar de origem (`data-dnd-placeholder`), e o foco posto antes se perderia.
 */
function focusFrameAfterDrop(id: string) {
  if (typeof document === "undefined" || typeof requestAnimationFrame !== "function") return;
  const deadline = performance.now() + 1000;
  const focus = () => {
    if (document.querySelector(DND_BUSY) && performance.now() < deadline) {
      requestAnimationFrame(focus);
      return;
    }
    const frame = document.querySelector(`[data-node-frame="${id}"]`);
    if (frame?.contains(document.activeElement)) return;
    document.querySelector<HTMLElement>(frameSelector(id))?.focus();
  };
  requestAnimationFrame(focus);
}

export function useEditorDnd(): { canDrop: CanDrop; onCommand: (command: DropCommand) => void } {
  const { state, run } = useEditor();
  const reportMove = useMoveAnnouncer();
  const insert = useInsertCommand();
  const canDrop = useMemo(() => canDropInDoc(state.doc), [state.doc]);
  const onCommand = useCallback(
    (command: DropCommand) => {
      if (command.type === "insert") {
        const inserted = insert(command.node, command.target);
        if (inserted.ok && inserted.state.selection) focusFrameAfterDrop(inserted.state.selection);
        return;
      }
      const moved = run(command);
      reportMove(moved, command.id);
      if (moved.ok) focusFrameAfterDrop(command.id);
    },
    [insert, reportMove, run],
  );
  return { canDrop, onCommand };
}
