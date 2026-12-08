import type { CollisionDetector } from "@dnd-kit/collision";

/**
 * Detector de colisão próprio do editor (research R22), para o defeito do protótipo (soltar numa
 * coluna vazia caía na vizinha):
 *
 * 1. escolhe a **zona mais interna** que contém o ponteiro: cada zona tem prioridade crescente
 *    com a profundidade, e a zona vazia ocupa a área inteira da coluna;
 * 2. dentro dela, o **item mais próximo** do ponteiro pelo centro.
 *
 * O dnd-kit chama o detector uma vez por área de soltura e ordena os resultados por prioridade e
 * depois por valor (maior primeiro). Por isso a prioridade intercala zonas e itens: os itens de
 * uma zona de profundidade `d` (`2d + 1`) ganham da própria zona (`2d`) e perdem para qualquer
 * zona mais funda (`2d + 2`) que também contenha o ponteiro. A zona só vence quando não há item
 * candidato nela (zona vazia ou só com o bloco arrastado).
 *
 * A geometria fica em funções puras (testadas sem DOM); os dois detectores no fim só traduzem as
 * formas do dnd-kit para elas.
 */

export type Point = { x: number; y: number };
export type Rect = { left: number; top: number; width: number; height: number };

/** Direção da lista de filhos: coluna (vertical) ou linha que quebra (grade, colunas). */
export type Orientation = "vertical" | "horizontal";

/** Lado do item de referência em que o bloco entra. */
export type Side = "before" | "after";

/** Prioridade-base: fica acima das prioridades padrão do dnd-kit (0 a 4). */
const BASE_PRIORITY = 10;

export function zonePriority(depth: number): number {
  return BASE_PRIORITY + depth * 2;
}

export function itemPriority(zoneDepth: number): number {
  return BASE_PRIORITY + zoneDepth * 2 + 1;
}

export function containsPoint(rect: Rect, p: Point): boolean {
  return (
    p.x >= rect.left && p.x <= rect.left + rect.width && p.y >= rect.top && p.y <= rect.top + rect.height
  );
}

export function centerOf(rect: Rect): Point {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Lado do item em que o ponteiro está. Na vertical, compara com o meio da altura. Na horizontal
 * (linha que pode quebrar), acima da faixa do item é antes, abaixo é depois e, na mesma faixa,
 * compara com o meio da largura.
 */
export function sideOf(pointer: Point, rect: Rect, orientation: Orientation): Side {
  const c = centerOf(rect);
  if (orientation === "vertical") return pointer.y < c.y ? "before" : "after";
  if (pointer.y < rect.top) return "before";
  if (pointer.y > rect.top + rect.height) return "after";
  return pointer.x < c.x ? "before" : "after";
}

export type ZoneShape = { id: string; depth: number; rect: Rect };
export type ItemShape = { id: string; zoneId: string; rect: Rect };

/**
 * Versão pura da escolha completa, com as mesmas regras dos detectores: zona mais interna sob o
 * ponteiro (empate na profundidade: a de menor área) e, nela, o item mais próximo pelo centro.
 * `item` `null` = zona sem item candidato (solta no fim da zona).
 */
export function pickDrop(
  pointer: Point,
  zones: readonly ZoneShape[],
  items: readonly ItemShape[],
): { zoneId: string; itemId: string | null } | null {
  let zone: ZoneShape | null = null;
  for (const z of zones) {
    if (!containsPoint(z.rect, pointer)) continue;
    if (
      !zone ||
      z.depth > zone.depth ||
      (z.depth === zone.depth && z.rect.width * z.rect.height < zone.rect.width * zone.rect.height)
    )
      zone = z;
  }
  if (!zone) return null;
  let best: ItemShape | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (item.zoneId !== zone.id) continue;
    const d = distance(centerOf(item.rect), pointer);
    if (d < bestDist) {
      best = item;
      bestDist = d;
    }
  }
  return { zoneId: zone.id, itemId: best?.id ?? null };
}

// ------------------------------------------------------------------ ponte com o dnd-kit

type Collision = NonNullable<ReturnType<CollisionDetector>>;
type DetectorInput = Parameters<CollisionDetector>[0];

/** `CollisionType.PointerIntersection` do dnd-kit (o enum é de um pacote transitivo). */
const POINTER_INTERSECTION = 2 as Collision["type"];

function rectOf(shape: { boundingRectangle: Rect } | undefined): Rect | null {
  if (!shape) return null;
  const { left, top, width, height } = shape.boundingRectangle;
  return { left, top, width, height };
}

/** Dados que o adaptador grava em cada zona de soltura. */
export type ZoneDropData = { kind: "zone"; depth: number };
/** Dados que o adaptador grava em cada nó como área de soltura. */
export type NodeDropData = { kind: "node"; zoneKey: string };

/** Zona: colide quando contém o ponteiro, com prioridade pela profundidade. */
export const zoneCollision: CollisionDetector = ({ droppable, dragOperation }: DetectorInput) => {
  const pointer = dragOperation.position.current;
  const rect = rectOf(droppable.shape);
  const data = droppable.data as ZoneDropData | undefined;
  if (!pointer || !rect || data?.kind !== "zone" || !containsPoint(rect, pointer)) return null;
  const area = Math.max(1, rect.width * rect.height);
  return {
    id: droppable.id,
    priority: zonePriority(data.depth),
    type: POINTER_INTERSECTION,
    // Zonas irmãs não se sobrepõem; se acontecer, a menor vence.
    value: 1 / area,
  };
};

/**
 * Nó: colide quando a **zona dele** contém o ponteiro (mesmo que o ponteiro esteja no vão entre
 * dois blocos ou abaixo do último), com valor maior quanto mais perto do centro.
 */
export const nodeCollision: CollisionDetector = ({ droppable, dragOperation }: DetectorInput) => {
  const pointer = dragOperation.position.current;
  const rect = rectOf(droppable.shape);
  const data = droppable.data as NodeDropData | undefined;
  if (!pointer || !rect || data?.kind !== "node") return null;
  const zone = droppable.manager?.registry.droppables.get(data.zoneKey);
  const zoneRect = rectOf(zone?.shape);
  const zoneData = zone?.data as ZoneDropData | undefined;
  if (!zone || !zoneRect || zoneData?.kind !== "zone" || !containsPoint(zoneRect, pointer)) return null;
  // A zona precisa aceitar o bloco arrastado (regra de lugar), senão o item também não serve.
  const source = dragOperation.source;
  if (zone.disabled || (source && !zone.accepts(source))) return null;
  return {
    id: droppable.id,
    priority: itemPriority(zoneData.depth),
    type: POINTER_INTERSECTION,
    value: 1 / (1 + distance(centerOf(rect), pointer)),
  };
};
