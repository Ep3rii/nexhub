import {
  Accessibility,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  Feedback,
  StyleInjector,
} from "@dnd-kit/dom";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { cspNonce } from "../../../../../csp.ts";
import type { NodeDropData, Rect, ZoneDropData } from "./collision.ts";
import { type DragSource, type DropCommand, type DropTarget, type DropZone, resolveDrop } from "./drop.ts";

/**
 * Raiz do arrastar e soltar do editor (research R2, R3, R22). A pasta `dnd/` é o **único** ponto
 * que importa o `@dnd-kit` (Biome): o resto do editor usa `DndRoot`, `useNodeDrag`,
 * `useSlotDrop` e `usePaletteDrag` (hooks.ts).
 *
 * - `StyleInjector` recebe o nonce desta resposta (`cspNonce()`, o mesmo da Radix): as poucas
 *   regras que o dnd-kit injeta durante o arrasto entram num `<style nonce>`, aceito pela CSP
 *   global sem `'unsafe-inline'`. O resto do feedback usa `element.style` (CSSOM).
 * - `Accessibility` troca os textos da biblioteca por versões em pt-BR (R10).
 * - **O modelo só muda no fim do arrasto**: nada é reordenado durante o movimento (os nós não usam
 *   a ordenação otimista do dnd-kit); na soltura, `onCommand` recebe um único `move` ou `insert`
 *   (um passo de desfazer). Cancelar (Esc, ou soltar fora de uma zona) não chama nada.
 * - Com `prefers-reduced-motion: reduce`, a soltura e o arrasto por teclado ficam sem animação
 *   (FR-045); a preferência é relida a cada arrasto.
 */

/** Movimento concluído de um item ordenável (só a tela de teste da CSP, T065, usa). */
export interface DndMove {
  id: string;
  from: { group: string; index: number };
  to: { group: string; index: number };
}

/** Regra de soltura: o bloco arrastado pode entrar na lista de filhos de `parentId`? */
export type CanDrop = (source: DragSource, parentId: string | null) => boolean;

/** Textos pt-BR do leitor de tela (research R10). */
const INSTRUCTIONS =
  "Para pegar um bloco, pressione espaço ou Enter. Use as setas para movê-lo, espaço ou Enter de novo para soltar na nova posição e Esc para cancelar.";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Preferência do sistema por menos animação (falso onde não há `matchMedia`). */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(REDUCED_MOTION).matches
    : false;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** A preferência por menos animação, atualizada quando o sistema muda. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
}

function labelOf(data: unknown, id: unknown): string {
  const label = (data as { label?: unknown } | undefined)?.label;
  return typeof label === "string" ? label : String(id);
}

function isDragSource(data: unknown): data is DragSource {
  const kind = (data as { kind?: unknown } | undefined)?.kind;
  return kind === "node" || kind === "palette";
}

// ------------------------------------------------------------------ contexto dos hooks

type DndContextValue = { canDrop: CanDrop };

const DndContext = createContext<DndContextValue | null>(null);

/** Contexto do adaptador (uso interno dos hooks de hooks.ts). */
export function useDndContext(): DndContextValue {
  const ctx = use(DndContext);
  if (!ctx) throw new Error("Hook de arrastar fora do DndRoot.");
  return ctx;
}

/** Dados completos de uma zona (área de soltura), lidos no fim do arrasto. */
export type ZoneData = ZoneDropData & DropZone;
/** Dados completos de um nó como área de soltura. */
export type NodeData = NodeDropData & { parentId: string | null; index: number };

/** O que o adaptador lê das áreas de soltura do dnd-kit. */
type DropEntity = { data: unknown; shape?: { boundingRectangle: Rect } | undefined };
type DropRegistry = { droppables: { get(id: string | number): DropEntity | undefined } };

function zoneOf(data: ZoneData): DropZone {
  return { parentId: data.parentId, count: data.count, orientation: data.orientation };
}

/** Alvo final da operação traduzido para os nossos tipos (`null` se não for zona nem nó). */
function readTarget(target: DropEntity | null, registry: DropRegistry): DropTarget | null {
  const data = target?.data as ZoneData | NodeData | undefined;
  if (!target || !data) return null;
  if (data.kind === "zone") return { kind: "zone", zone: zoneOf(data) };
  if (data.kind !== "node") return null;
  const zone = registry.droppables.get(data.zoneKey)?.data as ZoneData | undefined;
  const box = target.shape?.boundingRectangle;
  if (zone?.kind !== "zone" || !box) return null;
  return {
    kind: "node",
    zone: zoneOf(zone),
    index: data.index,
    rect: { left: box.left, top: box.top, width: box.width, height: box.height },
  };
}

export interface DndRootProps {
  children: ReactNode;
  /**
   * Soltura de um nó ou de um item da paleta: um único comando para o modelo (`run`). O editor
   * anuncia o resultado na região `aria-live` dele, a partir do modelo depois do comando.
   */
  onCommand?: (command: DropCommand) => void;
  /** Regra de soltura (use `canDropInDoc(doc)`); sem ela, toda zona aceita. */
  canDrop?: CanDrop;
  /** Chamado quando um item ordenável muda de posição (só a tela de teste da CSP). */
  onMove?: (move: DndMove) => void;
}

export function DndRoot({ children, onCommand, canDrop, onMove }: DndRootProps) {
  const nonce = cspNonce();
  const reduced = useReducedMotion();
  const canDropRef = useRef(canDrop);
  canDropRef.current = canDrop;
  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  // Respostas da regra durante um arrasto: cada zona consulta o documento uma vez só.
  const cache = useRef(new Map<string, boolean>());

  const cachedCanDrop = useCallback<CanDrop>((source, parentId) => {
    const rule = canDropRef.current;
    if (!rule) return true;
    const key = `${source.kind === "node" ? source.id : `+${source.nodeType}`}|${parentId ?? ""}`;
    let ok = cache.current.get(key);
    if (ok === undefined) {
      ok = rule(source, parentId);
      cache.current.set(key, ok);
    }
    return ok;
  }, []);

  const ctx = useMemo(() => ({ canDrop: cachedCanDrop }), [cachedCanDrop]);

  const plugins = useMemo(() => {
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
        if (canceled) return `Movimento de ${label} cancelado.`;
        // Soltura no editor: o anúncio sai do modelo depois do comando (região do editor).
        return isDragSource(source.data) ? undefined : `Bloco ${label} solto.`;
      },
    };
    return <T,>(defaults: T[]) => [
      ...defaults,
      StyleInjector.configure({ nonce }),
      Accessibility.configure({ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }),
      Feedback.configure(reduced ? { dropAnimation: null, keyboardTransition: null } : {}),
    ];
  }, [nonce, reduced]);

  return (
    <DndContext value={ctx}>
      <DragDropProvider
        plugins={plugins}
        onDragStart={(_event, manager) => {
          cache.current.clear();
          // Relida a cada arrasto: com a preferência ligada, a soltura não anima (FR-045).
          const feedback = manager.registry.plugins.get(Feedback) as Feedback | undefined;
          if (feedback) feedback.dropAnimation = prefersReducedMotion() ? null : undefined;
        }}
        onDragEnd={(event, manager) => {
          cache.current.clear();
          const { source, target, position } = event.operation;
          if (event.canceled || !source) return;
          if (isSortable(source)) {
            const from = { group: String(source.initialGroup ?? ""), index: source.initialIndex };
            const to = { group: String(source.group ?? ""), index: source.index };
            if (from.group !== to.group || from.index !== to.index)
              onMoveRef.current?.({ id: String(source.id), from, to });
            return;
          }
          if (!isDragSource(source.data)) return;
          const registry = manager.registry as unknown as DropRegistry;
          let from: { parentId: string | null; index: number } | null = null;
          if (source.data.kind === "node") {
            // A área de soltura do próprio nó tem a mesma chave da alça.
            const own = registry.droppables.get(source.id)?.data as NodeData | undefined;
            if (own?.kind === "node") from = { parentId: own.parentId, index: own.index };
          }
          const drop = readTarget(target as DropEntity | null, registry);
          const command = resolveDrop(source.data, drop, position.current ?? null, from);
          if (command) onCommandRef.current?.(command);
        }}
      >
        {children}
      </DragDropProvider>
    </DndContext>
  );
}

/** Item ordenável da tela de teste da CSP (T065); o rótulo vai para os anúncios em pt-BR. */
export function useSortableItem(input: { id: string; index: number; group: string; label: string }) {
  const reduced = useReducedMotion();
  const { ref, handleRef, isDragging } = useSortable({
    id: input.id,
    index: input.index,
    group: input.group,
    type: "item",
    accept: "item",
    data: { label: input.label },
    ...(reduced ? { transition: null } : {}),
  });
  return { ref, handleRef, isDragging };
}
