import { Feedback } from "@dnd-kit/dom";
import { useDraggable, useDroppable } from "@dnd-kit/react";
import type { NodeType } from "@nexhub/shared/site/nodes/index";
import { useCallback, useMemo } from "react";
import { nodeCollision, type Orientation, zoneCollision } from "./collision.ts";
import { type NodeData, useDndContext, type ZoneData } from "./DndRoot.tsx";
import { type DragSource, nodeKey, paletteKey, zoneKey } from "./drop.ts";

/**
 * Ganchos do adaptador de arrastar (research R22). O canvas e a paleta falam só com eles; o
 * `@dnd-kit` fica nesta pasta.
 *
 * - `useNodeDrag`: o nó é arrastável pela alça e serve de referência de posição na zona dele.
 * - `useSlotDrop`: a lista de filhos de um contêiner (ou a raiz) é uma zona de soltura; a zona
 *   vazia ocupa a área inteira do contêiner.
 * - `usePaletteDrag`: um tipo da paleta arrastável (a soltura vira `insert`).
 *
 * As zonas e os nós só aceitam o bloco arrastado quando a regra do `DndRoot` (`canDrop`) permite;
 * o próprio bloco e o que está dentro dele nunca são alvo.
 */

type DraggableEntity = { data: unknown };

function sourceOf(draggable: DraggableEntity): DragSource | null {
  const data = draggable.data as DragSource | undefined;
  return data?.kind === "node" || data?.kind === "palette" ? data : null;
}

/** Junta duas refs de callback numa só. */
function useMergedRef(a: (el: Element | null) => void, b: (el: Element | null) => void) {
  return useCallback(
    (el: Element | null) => {
      a(el);
      b(el);
    },
    [a, b],
  );
}

export interface NodeDragInput {
  id: string;
  type: NodeType;
  /** Rótulo para os anúncios ("Texto", "Imagem 'Logo'"). */
  label: string;
  /** Pai direto (`null` na raiz) e posição na lista de filhos. */
  parentId: string | null;
  index: number;
  disabled?: boolean;
}

export function useNodeDrag(input: NodeDragInput) {
  const { canDrop } = useDndContext();
  const { id, type, label, parentId, index, disabled } = input;
  const key = nodeKey(id);
  const source = useMemo<DragSource>(() => ({ kind: "node", id, nodeType: type, label }), [id, type, label]);
  const data = useMemo<NodeData>(
    () => ({ kind: "node", zoneKey: zoneKey(parentId), parentId, index }),
    [parentId, index],
  );
  const accept = useCallback(
    (draggable: DraggableEntity) => {
      const s = sourceOf(draggable);
      if (!s || (s.kind === "node" && s.id === id)) return false;
      return canDrop(s, parentId);
    },
    [canDrop, id, parentId],
  );
  const drag = useDraggable({ id: key, type: "node", data: source, disabled: disabled === true });
  const drop = useDroppable({ id: key, type: "node", data, accept, collisionDetector: nodeCollision });
  const ref = useMergedRef(drag.ref, drop.ref);
  return {
    /** Elemento do nó (área de soltura e o que se move no arrasto). */
    ref,
    /** Alça "Arrastar <rótulo>" (`button`): o arrasto só começa por ela. */
    handleRef: drag.handleRef,
    isDragging: drag.isDragging,
    isDropTarget: drop.isDropTarget,
  };
}

export interface SlotDropInput {
  /** Dono da lista de filhos (`null` = raiz do documento). */
  parentId: string | null;
  /** Profundidade da zona (0 = raiz; cada contêiner acima soma 1): a mais funda vence. */
  depth: number;
  /** Quantidade atual de filhos. */
  count: number;
  /** Direção dos filhos (padrão: vertical; grade e colunas: horizontal). */
  orientation?: Orientation;
  disabled?: boolean;
}

export function useSlotDrop(input: SlotDropInput) {
  const { canDrop } = useDndContext();
  const { parentId, depth, count, orientation = "vertical", disabled } = input;
  const data = useMemo<ZoneData>(
    () => ({ kind: "zone", depth, parentId, count, orientation }),
    [depth, parentId, count, orientation],
  );
  const accept = useCallback(
    (draggable: DraggableEntity) => {
      const s = sourceOf(draggable);
      return s !== null && canDrop(s, parentId);
    },
    [canDrop, parentId],
  );
  const drop = useDroppable({
    id: zoneKey(parentId),
    type: "zone",
    data,
    accept,
    collisionDetector: zoneCollision,
    disabled: disabled === true,
  });
  return { ref: drop.ref, isDropTarget: drop.isDropTarget };
}

/** O item da paleta fica no lugar: o que se move é uma cópia. */
const PALETTE_FEEDBACK = [Feedback.configure({ feedback: "clone" })];

export function usePaletteDrag(input: { type: NodeType; label: string; disabled?: boolean }) {
  const { type, label, disabled } = input;
  const data = useMemo<DragSource>(() => ({ kind: "palette", nodeType: type, label }), [type, label]);
  const drag = useDraggable({
    id: paletteKey(type),
    type: "palette",
    data,
    disabled: disabled === true,
    plugins: PALETTE_FEEDBACK,
  });
  return { ref: drag.ref, handleRef: drag.handleRef, isDragging: drag.isDragging };
}
