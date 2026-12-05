import { useCallback } from "react";
import { useEditor } from "../model/EditorModel.tsx";
import type { MoveDirection } from "../model/move-commands.ts";
import type { CommandResult } from "../model/state.ts";
import { useAnnounce } from "./Announcer.tsx";
import { moveAnnouncement, moveFailureAnnouncement } from "./announce.ts";

/**
 * Anuncia o resultado de um comando que move o nó `id` (FR-043): sucesso → tipo, contêiner e
 * posição a partir do documento novo; recusa → o motivo. Serve à Estrutura, ao menu "Ações" e ao
 * adaptador de arrastar depois de cada soltura com o mouse (mesma região `aria-live`).
 */
export function useMoveAnnouncer(): (result: CommandResult, id: string) => void {
  const announce = useAnnounce();
  return useCallback(
    (result, id) => {
      announce(result.ok ? moveAnnouncement(result.state.doc, id) : moveFailureAnnouncement(result.message));
    },
    [announce],
  );
}

/** Executa um comando de mover da Estrutura no modelo e anuncia o resultado. */
export function useMoveCommand(): (direction: MoveDirection, id: string) => CommandResult {
  const { run } = useEditor();
  const report = useMoveAnnouncer();
  return useCallback(
    (direction, id) => {
      const result = run({ type: direction, id });
      report(result, id);
      return result;
    },
    [run, report],
  );
}
