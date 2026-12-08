import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { describe, expect, it } from "vitest";
import type { Rect } from "./collision.ts";
import { canDropInDoc, type DragSource, type DropZone, resolveDrop } from "./drop.ts";

// T080: a soltura vira um único comando `move`/`insert` (research R22); sem alvo, ou de volta ao
// mesmo lugar, nada muda. A regra de soltura vem das operações puras de tree.ts.

const rect = (top: number): Rect => ({ left: 0, top, width: 400, height: 100 });

const texto: DragSource = { kind: "node", id: "texto0002", nodeType: "Text", label: "Texto" };
const paleta: DragSource = { kind: "palette", nodeType: "Image", label: "Imagem" };

const coluna = (count: number): DropZone => ({ parentId: "coluna001", count, orientation: "vertical" });
const raiz = (count: number): DropZone => ({ parentId: null, count, orientation: "vertical" });

describe("resolveDrop", () => {
  it("sem alvo (soltou fora): nada", () => {
    expect(resolveDrop(texto, null, { x: 0, y: 0 })).toBeNull();
  });

  it("zona vazia: entra no fim (posição 0)", () => {
    expect(resolveDrop(texto, { kind: "zone", zone: coluna(0) }, { x: 10, y: 10 })).toEqual({
      type: "move",
      id: "texto0002",
      target: { parentId: "coluna001", index: 0 },
    });
  });

  it("antes ou depois do item de referência, pelo lado do ponteiro", () => {
    const target = { kind: "node" as const, zone: coluna(3), index: 1, rect: rect(100) };
    expect(resolveDrop(texto, target, { x: 10, y: 120 })?.target).toEqual({
      parentId: "coluna001",
      index: 1,
    });
    expect(resolveDrop(texto, target, { x: 10, y: 180 })?.target).toEqual({
      parentId: "coluna001",
      index: 2,
    });
  });

  it("paleta: um único insert com o tipo", () => {
    const target = { kind: "node" as const, zone: coluna(2), index: 0, rect: rect(0) };
    expect(resolveDrop(paleta, target, { x: 10, y: 90 })).toEqual({
      type: "insert",
      node: "Image",
      target: { parentId: "coluna001", index: 1 },
    });
  });

  it("mesma lista: ajusta o índice para a posição final (sem o nó na origem)", () => {
    // raiz [A, B(arrastado), C]; soltou depois de C → posição final 2.
    const target = { kind: "node" as const, zone: raiz(3), index: 2, rect: rect(200) };
    const from = { parentId: null, index: 1 };
    expect(resolveDrop(texto, target, { x: 10, y: 290 }, from)?.target).toEqual({ parentId: null, index: 2 });
    // soltou antes de A → posição 0 (sem ajuste: origem depois do destino).
    const first = { kind: "node" as const, zone: raiz(3), index: 0, rect: rect(0) };
    expect(resolveDrop(texto, first, { x: 10, y: 10 }, from)?.target).toEqual({ parentId: null, index: 0 });
  });

  it("de volta ao mesmo lugar: nada (nenhum passo de desfazer)", () => {
    // depois de A ou antes de C, com o nó na posição 1: continua na posição 1.
    const from = { parentId: null, index: 1 };
    const afterA = { kind: "node" as const, zone: raiz(3), index: 0, rect: rect(0) };
    const beforeC = { kind: "node" as const, zone: raiz(3), index: 2, rect: rect(200) };
    expect(resolveDrop(texto, afterA, { x: 10, y: 90 }, from)).toBeNull();
    expect(resolveDrop(texto, beforeC, { x: 10, y: 210 }, from)).toBeNull();
  });

  it("zona com só o próprio bloco: fica onde está", () => {
    expect(
      resolveDrop(
        texto,
        { kind: "zone", zone: coluna(1) },
        { x: 0, y: 0 },
        { parentId: "coluna001", index: 0 },
      ),
    ).toBeNull();
  });
});

// ------------------------------------------------------------------ regra no documento

function text(id: string): DocNode {
  return {
    id,
    type: "Text",
    props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "Olá" }] }] } },
  };
}

function section(id: string, columns: DocNode[]): DocNode {
  return {
    id,
    type: "Section",
    props: { layout: "1-1", width: "contained", gap: "4", stackOn: "mobile" },
    children: columns,
  };
}

const doc: Doc = {
  format: 1,
  scope: "page",
  types: { Section: 1, Column: 1, Text: 1 },
  nodes: [
    section("secao0001", [
      { id: "coluna001", type: "Column", props: {}, children: [text("texto0001")] },
      { id: "coluna002", type: "Column", props: {}, children: [] },
    ]),
    text("texto0002"),
  ],
};

describe("canDropInDoc", () => {
  const can = canDropInDoc(doc);
  const secao: DragSource = { kind: "node", id: "secao0001", nodeType: "Section", label: "Seção" };

  it("texto entra numa coluna vazia e na raiz", () => {
    expect(can(texto, "coluna002")).toBe(true);
    expect(can(texto, null)).toBe(true);
  });

  it("um bloco não entra dentro dele mesmo", () => {
    expect(can(secao, "coluna001")).toBe(false);
    expect(can(secao, "secao0001")).toBe(false);
  });

  it("regra de lugar: texto não vira filho direto da seção; a paleta segue a mesma regra", () => {
    expect(can(texto, "secao0001")).toBe(false);
    expect(can({ kind: "palette", nodeType: "Column", label: "Coluna" }, "coluna002")).toBe(false);
    expect(can({ kind: "palette", nodeType: "Text", label: "Texto" }, "coluna002")).toBe(true);
  });

  it("não aplica nada no documento", () => {
    const before = JSON.stringify(doc);
    can(texto, "coluna002");
    expect(JSON.stringify(doc)).toBe(before);
  });
});
