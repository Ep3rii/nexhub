import { createContext, use } from "react";
import type { CanvasWidth } from "./widths.ts";

/**
 * Contexto do canvas para as molduras e as zonas: a largura atual da prévia (selo "Oculto no
 * celular") e `focusNode`, que põe o foco no rótulo da moldura de um nó depois de um comando (o
 * nó pode ter sido recriado em outro contêiner).
 */
export type CanvasContextValue = {
  width: CanvasWidth;
  focusNode: (id: string) => void;
};

export const CanvasContext = createContext<CanvasContextValue | null>(null);

export function useCanvas(): CanvasContextValue {
  const ctx = use(CanvasContext);
  if (!ctx) throw new Error("Moldura do canvas fora do Canvas.");
  return ctx;
}
