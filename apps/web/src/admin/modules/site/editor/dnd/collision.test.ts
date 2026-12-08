import { describe, expect, it } from "vitest";
import {
  containsPoint,
  itemPriority,
  nodeCollision,
  pickDrop,
  type Rect,
  sideOf,
  zoneCollision,
  zonePriority,
} from "./collision.ts";

// T080: detector de colisão próprio (research R22): zona mais interna sob o ponteiro, depois o
// item mais próximo. Regressão do protótipo: soltar numa coluna vazia caía na vizinha.

const rect = (left: number, top: number, width: number, height: number): Rect => ({
  left,
  top,
  width,
  height,
});

/** Raiz 0..1000 × 0..1000; seção com duas colunas lado a lado (a da direita vazia). */
const zones = [
  { id: "raiz", depth: 0, rect: rect(0, 0, 1000, 1000) },
  { id: "col-esq", depth: 1, rect: rect(0, 0, 500, 400) },
  { id: "col-dir", depth: 1, rect: rect(500, 0, 500, 400) },
];
const items = [
  { id: "secao", zoneId: "raiz", rect: rect(0, 0, 1000, 400) },
  { id: "texto-raiz", zoneId: "raiz", rect: rect(0, 400, 1000, 100) },
  { id: "texto-a", zoneId: "col-esq", rect: rect(0, 0, 500, 100) },
  { id: "texto-b", zoneId: "col-esq", rect: rect(0, 100, 500, 100) },
];

describe("pickDrop", () => {
  it("coluna vazia da direita: escolhe a própria coluna, não a vizinha nem a seção", () => {
    expect(pickDrop({ x: 600, y: 300 }, zones, items)).toEqual({ zoneId: "col-dir", itemId: null });
  });

  it("coluna vazia da esquerda (espelhado)", () => {
    const mirrored = items.map((i) => (i.zoneId === "col-esq" ? { ...i, zoneId: "col-dir" } : i));
    expect(pickDrop({ x: 50, y: 350 }, zones, mirrored)).toEqual({ zoneId: "col-esq", itemId: null });
  });

  it("seção aninhada: a zona mais funda vence", () => {
    const nested = [...zones, { id: "col-interna", depth: 2, rect: rect(520, 20, 200, 100) }];
    expect(pickDrop({ x: 600, y: 50 }, nested, items)).toEqual({ zoneId: "col-interna", itemId: null });
  });

  it("dentro da zona, o item mais próximo pelo centro (mesmo no vão abaixo do último)", () => {
    expect(pickDrop({ x: 250, y: 120 }, zones, items)).toEqual({ zoneId: "col-esq", itemId: "texto-b" });
    expect(pickDrop({ x: 250, y: 380 }, zones, items)).toEqual({ zoneId: "col-esq", itemId: "texto-b" });
    expect(pickDrop({ x: 250, y: 900 }, zones, items)).toEqual({ zoneId: "raiz", itemId: "texto-raiz" });
  });

  it("fora de toda zona: nenhum alvo", () => {
    expect(pickDrop({ x: 1200, y: 50 }, zones, items)).toBeNull();
  });
});

describe("geometria", () => {
  it("prioridades intercalam zona e itens pela profundidade", () => {
    expect(itemPriority(0)).toBeGreaterThan(zonePriority(0));
    expect(zonePriority(1)).toBeGreaterThan(itemPriority(0));
    expect(itemPriority(1)).toBeGreaterThan(zonePriority(1));
  });

  it("containsPoint inclui as bordas", () => {
    expect(containsPoint(rect(0, 0, 10, 10), { x: 10, y: 10 })).toBe(true);
    expect(containsPoint(rect(0, 0, 10, 10), { x: 10.1, y: 5 })).toBe(false);
  });

  it("sideOf: vertical pelo meio da altura; horizontal pela faixa e pelo meio da largura", () => {
    const r = rect(100, 100, 100, 100);
    expect(sideOf({ x: 0, y: 140 }, r, "vertical")).toBe("before");
    expect(sideOf({ x: 0, y: 160 }, r, "vertical")).toBe("after");
    expect(sideOf({ x: 140, y: 150 }, r, "horizontal")).toBe("before");
    expect(sideOf({ x: 160, y: 150 }, r, "horizontal")).toBe("after");
    expect(sideOf({ x: 900, y: 50 }, r, "horizontal")).toBe("before");
    expect(sideOf({ x: 0, y: 250 }, r, "horizontal")).toBe("after");
  });
});

// ------------------------------------------------------------------ detectores (formas falsas)

function shape(r: Rect) {
  return { boundingRectangle: r };
}

type FakeDroppable = {
  id: string;
  data: unknown;
  shape?: { boundingRectangle: Rect };
  disabled?: boolean;
  accepts?: () => boolean;
  manager?: unknown;
};

function run(detector: typeof zoneCollision, droppable: FakeDroppable, pointer: { x: number; y: number }) {
  return detector({
    droppable: droppable as never,
    dragOperation: { position: { current: pointer }, source: { id: "arrastado" } } as never,
  });
}

describe("detectores do dnd-kit", () => {
  const colDir: FakeDroppable = {
    id: "zona:col-dir",
    data: { kind: "zone", depth: 1 },
    shape: shape(rect(500, 0, 500, 400)),
    accepts: () => true,
  };
  const raiz: FakeDroppable = {
    id: "zona:raiz",
    data: { kind: "zone", depth: 0 },
    shape: shape(rect(0, 0, 1000, 1000)),
    accepts: () => true,
  };
  const registry = new Map<string, FakeDroppable>([
    ["zona:col-dir", colDir],
    ["zona:raiz", raiz],
  ]);
  const manager = { registry: { droppables: registry } };
  const secao: FakeDroppable = {
    id: "no:secao",
    data: { kind: "node", zoneKey: "zona:raiz" },
    shape: shape(rect(0, 0, 1000, 400)),
    manager,
  };

  it("zona: colide só com o ponteiro dentro, com prioridade pela profundidade", () => {
    expect(run(zoneCollision, colDir, { x: 600, y: 300 })?.priority).toBe(zonePriority(1));
    expect(run(zoneCollision, colDir, { x: 100, y: 300 })).toBeNull();
  });

  it("coluna vazia ganha do bloco da seção que a contém", () => {
    const zone = run(zoneCollision, colDir, { x: 600, y: 300 });
    const item = run(nodeCollision, secao, { x: 600, y: 300 });
    expect(zone && item && zone.priority > item.priority).toBe(true);
  });

  it("nó: colide quando a zona dele contém o ponteiro, mesmo fora do próprio nó", () => {
    const hit = run(nodeCollision, secao, { x: 500, y: 900 });
    expect(hit?.priority).toBe(itemPriority(0));
    expect(run(nodeCollision, secao, { x: 1500, y: 900 })).toBeNull();
  });

  it("nó: sem colisão quando a zona dele recusa o bloco arrastado", () => {
    registry.set("zona:raiz", { ...raiz, accepts: () => false });
    expect(run(nodeCollision, secao, { x: 500, y: 200 })).toBeNull();
    registry.set("zona:raiz", raiz);
  });
});
