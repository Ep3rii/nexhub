// Adaptador de arrastar e soltar (research R2, R22): a única porta do editor para o @dnd-kit.
export { pickDrop } from "./collision.ts";
export {
  type CanDrop,
  DndRoot,
  type DndRootProps,
  prefersReducedMotion,
  useReducedMotion,
} from "./DndRoot.tsx";
export {
  canDropInDoc,
  type DragSource,
  type DropCommand,
  type DropTarget,
  type DropZone,
  resolveDrop,
} from "./drop.ts";
export { type NodeDragInput, type SlotDropInput, useNodeDrag, usePaletteDrag, useSlotDrop } from "./hooks.ts";
