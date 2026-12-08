import type { ReactNode } from "react";
import { cn } from "../../../../../ui/cn.ts";
import { useSlotDrop } from "../dnd/hooks.ts";
import { useEditor } from "../model/EditorModel.tsx";
import type { TreeIndex } from "../model/tree-index.ts";

/**
 * Zona de filhos do canvas (research R22), posta pelo gancho `renderSlot` do `renderDoc` na raiz
 * do documento e dentro de cada `Column` e `Grid`: é a área de soltura da lista de filhos. A zona
 * vazia mostra "Solte um bloco aqui" com altura mínima e ocupa a área inteira do contêiner (o
 * defeito do protótipo era soltar numa coluna vazia e cair na vizinha).
 *
 * O layout do site continua valendo: na coluna, a zona é a pilha vertical que cresce até o fim
 * da coluna; na grade, a zona ocupa todas as trilhas e usa as da própria grade (`subgrid`, com o
 * mesmo espaçamento), então as molduras dos filhos continuam sendo os itens da grade.
 */

export const EMPTY_SLOT_TEXT = "Solte um bloco aqui";
const EMPTY_READ_ONLY_TEXT = "Sem blocos";

/** Profundidade da zona: 0 na raiz; cada contêiner acima (inclusive o dono) soma 1. */
export function zoneDepth(index: TreeIndex, parentId: string | null): number {
  let depth = 0;
  let id = parentId;
  // O documento tem no máximo 4 níveis de contêiner; o teto evita laço com índice corrompido.
  while (id !== null && depth < 64) {
    depth += 1;
    id = index.get(id)?.parentId ?? null;
  }
  return depth;
}

export function SlotZone({ parentId, children }: { parentId: string | null; children: ReactNode[] }) {
  const { index, readOnly } = useEditor();
  const ownerType = parentId === null ? null : index.get(parentId)?.type;
  const isGrid = ownerType === "Grid";
  const count = children.length;
  const drop = useSlotDrop({
    parentId,
    depth: zoneDepth(index, parentId),
    count,
    orientation: isGrid ? "horizontal" : "vertical",
  });
  return (
    <div
      ref={drop.ref}
      data-slot-zone={parentId ?? "raiz"}
      className={cn(
        "nx-ed-zone relative min-w-0",
        parentId === null && "flow-root",
        ownerType === "Column" && "flex grow flex-col",
        isGrid && "col-span-full grid grid-cols-subgrid gap-[inherit]",
        count === 0 && (parentId === null ? "min-h-40" : "min-h-16"),
        drop.isDropTarget && "outline-2 outline-brand-700 outline-dashed outline-offset-2",
      )}
    >
      {count === 0 ? (
        <p
          className={cn(
            "nx-ed-chrome m-1 flex grow items-center justify-center rounded-md border-2 border-ink-400 border-dashed bg-white p-3 font-sans text-sm text-ink-700",
            parentId === null && "min-h-38",
            isGrid && "col-span-full",
          )}
        >
          {readOnly ? EMPTY_READ_ONLY_TEXT : EMPTY_SLOT_TEXT}
        </p>
      ) : (
        children
      )}
    </div>
  );
}
