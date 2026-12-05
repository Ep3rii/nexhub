import { useCallback, useMemo } from "react";
import { type CanDrop, canDropInDoc, type DropCommand } from "../dnd/index.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { useInsertCommand } from "../palette/insert.ts";
import { useMoveAnnouncer } from "../structure/useMoveCommand.ts";

/**
 * Ligação do `DndRoot` ao modelo (research R22; FR-043): `canDrop` é a regra de soltura do
 * documento atual e `onCommand` aplica o único comando da soltura (`move` ou `insert`, um passo de
 * desfazer) e anuncia o resultado, ou o motivo da recusa, na região `aria-live` do editor, a partir
 * do documento depois do comando. Uso: `<DndRoot {...useEditorDnd()}>` em volta do canvas e da
 * paleta (dentro do `EditorModelProvider` e do `EditorAnnouncer`).
 */
export function useEditorDnd(): { canDrop: CanDrop; onCommand: (command: DropCommand) => void } {
  const { state, run } = useEditor();
  const reportMove = useMoveAnnouncer();
  const insert = useInsertCommand();
  const canDrop = useMemo(() => canDropInDoc(state.doc), [state.doc]);
  const onCommand = useCallback(
    (command: DropCommand) => {
      if (command.type === "insert") {
        insert(command.node, command.target);
        return;
      }
      reportMove(run(command), command.id);
    },
    [insert, reportMove, run],
  );
  return { canDrop, onCommand };
}
