/**
 * Paleta de blocos (T082; research R9, R22; FR-006): botões que inserem depois do nó selecionado
 * (no fim da coluna selecionada; sem seleção, no fim do documento), só ativos para os tipos que
 * cabem nesse lugar, e itens arrastáveis pela alça "Arrastar <rótulo>".
 */
import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import type { NodeType } from "@nexhub/shared/site/nodes/index";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { insertableBlocks } from "../blocks/index.ts";
import { DndRoot } from "../dnd/DndRoot.tsx";
import { type EditorModel, EditorModelProvider, useEditorModel } from "../model/EditorModel.tsx";
import { EditorAnnouncer } from "../structure/Announcer.tsx";
import { BlockPalette } from "./BlockPalette.tsx";
import { allowedTypes, insertAnnouncement, paletteTarget, targetPhrase } from "./insert.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const palette = themePalette(THEME_SEED);

const text = (id: string): DocNode => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "Olá" }] }] } },
});
const column = (id: string, children: DocNode[] = []): DocNode => ({
  id,
  type: "Column",
  props: {},
  children,
});
const section = (id: string, columns: DocNode[]): DocNode => ({
  id,
  type: "Section",
  props: { layout: columns.length === 2 ? "1-1" : "1", width: "contained", gap: "4", stackOn: "mobile" },
  children: columns,
});
const docOf = (nodes: DocNode[], scope: Doc["scope"] = "page"): Doc => ({
  format: 1,
  scope,
  types: {},
  nodes,
});

const sample = () =>
  docOf([section("sec00001", [column("col00001", [text("txt00001")]), column("col00002")])]);

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

function Harness({ doc, onModel }: { doc: Doc; onModel: (m: EditorModel) => void }) {
  const model = useEditorModel(doc, { palette, now: () => 0 });
  onModel(model);
  return (
    <EditorModelProvider model={model}>
      <EditorAnnouncer>
        <DndRoot>
          <BlockPalette />
        </DndRoot>
      </EditorAnnouncer>
    </EditorModelProvider>
  );
}

function mount(doc: Doc) {
  let current: EditorModel | null = null;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(
      <Harness
        doc={doc}
        onModel={(m) => {
          current = m;
        }}
      />,
    ),
  );
  const model = () => current as unknown as EditorModel;
  const item = (type: NodeType) => host.querySelector<HTMLElement>(`[data-palette-item="${type}"]`);
  const insertButton = (type: NodeType) => item(type)?.querySelector<HTMLButtonElement>("button") ?? null;
  const announced = () => host.querySelector("[data-editor-announcer]")?.textContent?.trim() ?? "";
  return { host, model, item, insertButton, announced };
}

describe("BlockPalette", () => {
  it("lista os tipos inseríveis do editorBlocks (sem Column), cada um com botão e alça de arrasto", () => {
    const { host, item } = mount(sample());
    const types = Array.from(host.querySelectorAll("[data-palette-item]")).map((el) =>
      el.getAttribute("data-palette-item"),
    );
    expect(types).toEqual(insertableBlocks().map((b) => b.type));
    expect(types).not.toContain("Column");
    const handle = item("Text")?.querySelector('[aria-label="Arrastar Texto"]');
    expect(handle?.tagName).toBe("BUTTON");
  });

  it("sem seleção: insere no fim do documento, seleciona o novo e anuncia", () => {
    const { model, insertButton, announced, host } = mount(sample());
    expect(host.textContent).toContain("Os blocos entram depois de Seção, na página.");
    act(() => insertButton("Text")?.click());
    const nodes = model().state.doc.nodes;
    expect(nodes).toHaveLength(2);
    expect(nodes[1]?.type).toBe("Text");
    expect(model().state.selection).toBe(nodes[1]?.id);
    expect(model().state.history.past).toHaveLength(1);
    expect(announced()).toBe("Texto inserido na página, posição 2 de 2.");
  });

  it("com um nó selecionado: insere logo depois dele, na mesma lista", () => {
    const { model, insertButton, announced, host } = mount(sample());
    act(() => void model().run({ type: "select", id: "txt00001" }));
    expect(host.textContent).toContain("Os blocos entram depois de Texto, na coluna 1.");
    act(() => insertButton("Button")?.click());
    const col = model().state.doc.nodes[0]?.children?.[0];
    expect(col?.children?.map((n) => n.type)).toEqual(["Text", "Button"]);
    expect(announced()).toBe("Botão inserido na coluna 1, posição 2 de 2.");
  });

  it("com uma coluna selecionada: insere no fim dela", () => {
    const { model, insertButton, host } = mount(sample());
    act(() => void model().run({ type: "select", id: "col00002" }));
    expect(host.textContent).toContain("Os blocos entram na coluna 2.");
    act(() => insertButton("Image")?.click());
    expect(model().state.doc.nodes[0]?.children?.[1]?.children?.[0]?.type).toBe("Image");
  });

  it("só os tipos que cabem no lugar ficam ativos (cabeçalho: sem Imagem, Botão, Tabela, Grade, Diretório)", () => {
    const { insertButton, model } = mount(docOf([section("sec00001", [column("col00001")])], "header"));
    act(() => void model().run({ type: "select", id: "col00001" }));
    for (const t of ["Image", "Button", "Table", "Grid", "FooterContacts", "Directory"] as NodeType[])
      expect(insertButton(t)?.disabled, t).toBe(true);
    for (const t of ["Text", "LinkBar", "SiteLogo", "Section"] as NodeType[])
      expect(insertButton(t)?.disabled, t).toBe(false);
    // O item continua arrastável: a alça não fica desativada.
    expect(
      insertButton("Image")?.parentElement?.querySelector('[aria-label="Arrastar Imagem"]'),
    ).not.toBeNull();
  });
});

describe("funções da inserção", () => {
  it("paletteTarget", () => {
    const doc = sample();
    expect(paletteTarget(doc, null)).toEqual({ parentId: null, index: 1 });
    expect(paletteTarget(doc, "nada0000")).toEqual({ parentId: null, index: 1 });
    expect(paletteTarget(doc, "sec00001")).toEqual({ parentId: null, index: 1 });
    expect(paletteTarget(doc, "txt00001")).toEqual({ parentId: "col00001", index: 1 });
    expect(paletteTarget(doc, "col00001")).toEqual({ parentId: "col00001", index: 1 });
    expect(paletteTarget(doc, "col00002")).toEqual({ parentId: "col00002", index: 0 });
  });

  it("allowedTypes aplica as regras de lugar e de níveis", () => {
    // Quatro seções aninhadas: o conteúdo da coluna da 4ª passaria do nível 4 (FR-012).
    const deep = docOf([
      section("sec00001", [
        column("col00001", [
          section("sec00002", [
            column("col00002", [
              section("sec00003", [column("col00003", [section("sec00004", [column("col00004")])])]),
            ]),
          ]),
        ]),
      ]),
    ]);
    expect(allowedTypes(deep, ["Text"], { parentId: "col00003", index: 1 }).has("Text")).toBe(true);
    expect(allowedTypes(deep, ["Text", "Section"], { parentId: "col00004", index: 0 }).size).toBe(0);
  });

  it("targetPhrase e insertAnnouncement em pt-BR", () => {
    const doc = sample();
    expect(targetPhrase(docOf([]), { parentId: null, index: 0 })).toBe("Os blocos entram na página.");
    expect(targetPhrase(doc, { parentId: "col00001", index: 0 })).toBe(
      "Os blocos entram no início da coluna 1.",
    );
    expect(targetPhrase(docOf([], "header"), { parentId: null, index: 0 })).toBe(
      "Os blocos entram no cabeçalho.",
    );
    expect(insertAnnouncement(doc, "txt00001")).toBe("Texto inserido na coluna 1, posição 1 de 1.");
    expect(insertAnnouncement(doc, "sec00001")).toBe("Seção inserida na página, posição 1 de 1.");
  });
});
