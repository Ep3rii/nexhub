import type { Doc } from "@nexhub/shared/site/doc";
import type { NodeType } from "@nexhub/shared/site/nodes/index";
import { insert, move, type TreeTarget } from "@nexhub/shared/site/tree";
import { createNode } from "../model/nodes.ts";
import { type Orientation, type Point, type Rect, sideOf } from "./collision.ts";

/**
 * Tradução do fim do arrasto para o modelo do editor (research R22): o adaptador lê a zona e a
 * posição finais e produz **um único** comando `move` ou `insert` (um passo de desfazer). Sem
 * `@dnd-kit` aqui: só tipos nossos e funções puras, testadas sem DOM.
 */

/** O que está sendo arrastado: um nó do documento ou um tipo da paleta. */
export type DragSource =
  | { kind: "node"; id: string; nodeType: NodeType; label: string }
  | { kind: "palette"; nodeType: NodeType; label: string };

/** Comando emitido na soltura (subconjunto de `EditorCommand`, aplicado com `run`). */
export type DropCommand =
  | { type: "move"; id: string; target: TreeTarget }
  | { type: "insert"; node: NodeType; target: TreeTarget };

/** Zona de soltura: a lista de filhos de `parentId` (`null` = raiz do documento). */
export type DropZone = {
  parentId: string | null;
  /** Quantidade atual de filhos (contando o bloco arrastado, se ele estiver nesta lista). */
  count: number;
  orientation: Orientation;
};

/** Alvo final da operação, já lido das áreas de soltura. */
export type DropTarget =
  | { kind: "zone"; zone: DropZone }
  | {
      kind: "node";
      zone: DropZone;
      /** Posição do nó de referência na lista da zona. */
      index: number;
      rect: Rect;
    };

/** Chave da área de soltura de uma zona (id único entre as áreas do dnd-kit). */
export function zoneKey(parentId: string | null): string {
  return `zona:${parentId ?? "raiz"}`;
}

/** Chave da área de soltura e da alça de um nó. */
export function nodeKey(id: string): string {
  return `no:${id}`;
}

/** Chave do item arrastável da paleta. */
export function paletteKey(type: NodeType): string {
  return `paleta:${type}`;
}

/**
 * Comando da soltura, ou `null` quando nada muda (sem alvo, ou o bloco voltou ao mesmo lugar).
 * `from` é a posição atual do nó arrastado (para o ajuste de índice na mesma lista: o `move` de
 * tree.ts recebe a posição final, já sem o nó na origem).
 */
export function resolveDrop(
  source: DragSource,
  target: DropTarget | null,
  pointer: Point | null,
  from: { parentId: string | null; index: number } | null = null,
): DropCommand | null {
  if (!target) return null;
  const { zone } = target;
  let index: number;
  if (target.kind === "zone" || !pointer) {
    index = target.kind === "node" ? target.index + 1 : zone.count;
  } else {
    index = sideOf(pointer, target.rect, zone.orientation) === "before" ? target.index : target.index + 1;
  }
  const parentId = zone.parentId;
  if (source.kind === "palette")
    return { type: "insert", node: source.nodeType, target: { parentId, index } };
  if (from && from.parentId === parentId && from.index < index) index -= 1;
  if (from && from.parentId === parentId && from.index === index) return null;
  return { type: "move", id: source.id, target: { parentId, index } };
}

/**
 * Regra de soltura no documento: a zona aceita o bloco quando a operação daria certo no fim da
 * lista (regra de lugar, níveis, 200 nós e o "dentro dele mesmo"). Executa a operação pura sem
 * aplicar; o `DndRoot` guarda a resposta durante o arrasto, então roda uma vez por zona.
 */
export function canDropInDoc(doc: Doc): (source: DragSource, parentId: string | null) => boolean {
  return (source, parentId) => {
    const target = { parentId, index: 0 };
    if (source.kind === "node") return move(doc, source.id, target).ok;
    return insert(doc, createNode(source.nodeType), target).ok;
  };
}
