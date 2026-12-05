import {
  Accessibility,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  StyleInjector,
} from "@dnd-kit/dom";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import type { ReactNode } from "react";
import { cspNonce } from "../../../../../csp.ts";

/**
 * Raiz do arrastar e soltar do editor (research R2, R3). É o **único** ponto que importa o
 * `@dnd-kit` (Biome): concentra o nonce da CSP, os textos em pt-BR e, nas próximas tarefas, o
 * detector de colisão próprio (R22).
 *
 * - `StyleInjector` recebe o nonce desta resposta (`cspNonce()`, o mesmo da Radix): as poucas
 *   regras que o dnd-kit injeta durante o arrasto entram num `<style nonce>`, aceito pela CSP
 *   global sem `'unsafe-inline'`. O resto do feedback usa `element.style` (CSSOM).
 * - `Accessibility` troca os quatro textos da biblioteca por versões em pt-BR (R10).
 *
 * Versão mínima do spike (T065); o adaptador completo vem com o canvas e a Estrutura.
 */

/** Movimento concluído, já traduzido para o modelo do editor (grupo e posição). */
export interface DndMove {
  id: string;
  from: { group: string; index: number };
  to: { group: string; index: number };
}

/** Textos pt-BR do leitor de tela (research R10). */
const INSTRUCTIONS =
  "Para pegar um bloco, pressione espaço ou Enter. Use as setas para movê-lo, espaço ou Enter de novo para soltar na nova posição e Esc para cancelar.";

function labelOf(data: unknown, id: unknown): string {
  const label = (data as { label?: unknown } | undefined)?.label;
  return typeof label === "string" ? label : String(id);
}

const announcements = {
  dragstart({ operation: { source } }: DragStartEvent) {
    if (!source) return undefined;
    return `Bloco ${labelOf(source.data, source.id)} pego.`;
  },
  dragover({ operation: { source, target } }: DragOverEvent) {
    if (!source || !target || source.id === target.id) return undefined;
    return `Bloco ${labelOf(source.data, source.id)} sobre ${labelOf(target.data, target.id)}.`;
  },
  dragend({ operation: { source }, canceled }: DragEndEvent) {
    if (!source) return undefined;
    const label = labelOf(source.data, source.id);
    return canceled ? `Movimento de ${label} cancelado.` : `Bloco ${label} solto.`;
  },
};

export interface DndRootProps {
  children: ReactNode;
  /** Chamado quando um item ordenável muda de posição (não chamado ao cancelar). */
  onMove?: (move: DndMove) => void;
}

export function DndRoot({ children, onMove }: DndRootProps) {
  const nonce = cspNonce();
  return (
    <DragDropProvider
      plugins={(defaults) => [
        ...defaults,
        StyleInjector.configure({ nonce }),
        Accessibility.configure({ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }),
      ]}
      onDragEnd={(event) => {
        const { source } = event.operation;
        if (event.canceled || !source || !isSortable(source)) return;
        const from = { group: String(source.initialGroup ?? ""), index: source.initialIndex };
        const to = { group: String(source.group ?? ""), index: source.index };
        if (from.group === to.group && from.index === to.index) return;
        onMove?.({ id: String(source.id), from, to });
      }}
    >
      {children}
    </DragDropProvider>
  );
}

/** Item ordenável do editor; o rótulo vai para os anúncios em pt-BR. */
export function useSortableItem(input: { id: string; index: number; group: string; label: string }) {
  const { ref, handleRef, isDragging } = useSortable({
    id: input.id,
    index: input.index,
    group: input.group,
    type: "item",
    accept: "item",
    data: { label: input.label },
  });
  return { ref, handleRef, isDragging };
}
