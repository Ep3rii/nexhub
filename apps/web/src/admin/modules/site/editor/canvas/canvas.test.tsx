/**
 * Canvas do editor (T081; research R3, R4, R22): o `renderDoc` do site com as molduras
 * (`NodeFrame`: seleção, rótulo, alça "Arrastar <rótulo>", botão "Ações") e as zonas
 * (`SlotZone`: "Solte um bloco aqui"), as classes de largura Celular 390 / Tablet 768 /
 * Computador 1280, o nó oculto esmaecido com selo e um único `<style nonce>` com a folha gerada.
 */
import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { generateNodeCss } from "@nexhub/shared/site/style/generate";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { initCspNonce } from "../../../../../csp.ts";
import { DndRoot } from "../dnd/DndRoot.tsx";
import { type EditorModel, EditorModelProvider, useEditorModel } from "../model/EditorModel.tsx";
import { buildIndex } from "../model/tree-index.ts";
import { EditorAnnouncer } from "../structure/Announcer.tsx";
import { Canvas } from "./Canvas.tsx";
import { canvasCss } from "./CanvasStyles.tsx";
import { EMPTY_SLOT_TEXT, zoneDepth } from "./SlotZone.tsx";
import { useEditorDnd } from "./useEditorDnd.ts";
import { type CanvasWidth, hiddenAt, withoutHide } from "./widths.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NONCE = "nonceDeTeste123";
const palette = themePalette(THEME_SEED);

const text = (id: string, words = "Olá"): DocNode => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: words }] }] } },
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

/** Seção com duas colunas: a 1ª com um texto (oculto no celular) e um link; a 2ª vazia. */
function sample(): Doc {
  const hidden: DocNode = { ...text("txt00001", "Bem-vindo"), responsive: { hide: { mobile: true } } };
  const button: DocNode = {
    id: "btn00001",
    type: "Button",
    props: { label: "Saiba mais", link: { kind: "url", href: "https://exemplo.com/" }, variant: "primary" },
  };
  return docOf([section("sec00001", [column("col00001", [hidden, button]), column("col00002")])]);
}

beforeAll(() => {
  const meta = document.createElement("meta");
  meta.setAttribute("property", "csp-nonce");
  meta.setAttribute("nonce", NONCE);
  document.head.append(meta);
  initCspNonce();
});

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

type Ctl = { model: EditorModel | null; dnd: ReturnType<typeof useEditorDnd> | null };

function Inner({ width, ctl }: { width: CanvasWidth; ctl: Ctl }) {
  const dnd = useEditorDnd();
  ctl.dnd = dnd;
  return (
    <DndRoot {...dnd}>
      <Canvas width={width} theme={THEME_SEED} siteName="Intranet" />
    </DndRoot>
  );
}

function Harness({ doc, width, ctl }: { doc: Doc; width: CanvasWidth; ctl: Ctl }) {
  const model = useEditorModel(doc, { palette, now: () => 0 });
  ctl.model = model;
  return (
    <EditorModelProvider model={model}>
      <EditorAnnouncer>
        <Inner width={width} ctl={ctl} />
      </EditorAnnouncer>
    </EditorModelProvider>
  );
}

function mount(doc: Doc, width: CanvasWidth = "desktop") {
  const ctl: Ctl = { model: null, dnd: null };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<Harness doc={doc} width={width} ctl={ctl} />));
  const rerender = (w: CanvasWidth) => act(() => root.render(<Harness doc={doc} width={w} ctl={ctl} />));
  const frame = (id: string) => host.querySelector<HTMLElement>(`[data-node-frame="${id}"]`);
  const announced = () => host.querySelector("[data-editor-announcer]")?.textContent?.trim() ?? "";
  return { host, ctl, frame, rerender, announced, model: () => ctl.model as EditorModel };
}

describe("Canvas", () => {
  it("exibe o documento com o renderDoc do site dentro de um .nx-site com a classe de largura", () => {
    const { host, frame } = mount(sample());
    const canvas = host.querySelector<HTMLElement>("[data-canvas]");
    expect(canvas?.classList.contains("nx-site")).toBe(true);
    expect(canvas?.classList.contains("w-[1280px]")).toBe(true);
    expect(canvas?.querySelector(".nx-s-page")).not.toBeNull();
    for (const id of ["sec00001", "col00001", "col00002", "txt00001", "btn00001"]) {
      expect(frame(id), id).not.toBeNull();
      expect(frame(id)?.querySelector(`.nx-n-${id}`), id).not.toBeNull();
    }
    expect(host.querySelector("section")?.getAttribute("aria-label")).toBe(
      "Área de edição (Computador, 1280 px)",
    );
  });

  it("troca só a classe de largura: Celular 390, Tablet 768, Computador 1280", () => {
    const { host, rerender } = mount(sample(), "mobile");
    const canvas = () => host.querySelector<HTMLElement>("[data-canvas]");
    expect(canvas()?.classList.contains("w-[390px]")).toBe(true);
    rerender("tablet");
    expect(canvas()?.classList.contains("w-[768px]")).toBe(true);
    expect(canvas()?.classList.contains("w-[390px]")).toBe(false);
    rerender("desktop");
    expect(canvas()?.classList.contains("w-[1280px]")).toBe(true);
    expect(host.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("tem um único <style nonce> com a folha do tema e a dos nós", () => {
    const { host } = mount(sample());
    const styles = host.querySelectorAll("style");
    expect(styles).toHaveLength(1);
    const style = styles[0] as HTMLStyleElement;
    expect(style.nonce || style.getAttribute("nonce")).toBe(NONCE);
    expect(style.textContent).toContain(".nx-site{--nx-c-");
    expect(style.textContent).toContain(".nx-n-sec00001");
  });

  it("a zona vazia mostra “Solte um bloco aqui”; a raiz e cada coluna são zonas", () => {
    const { host } = mount(sample());
    const empty = host.querySelector('[data-slot-zone="col00002"]');
    expect(empty?.textContent).toBe(EMPTY_SLOT_TEXT);
    expect(host.querySelector('[data-slot-zone="raiz"]')).not.toBeNull();
    expect(host.querySelector('[data-slot-zone="col00001"]')?.textContent).not.toContain(EMPTY_SLOT_TEXT);
  });

  it("documento vazio: a raiz mostra “Solte um bloco aqui”", () => {
    const { host } = mount(docOf([]));
    expect(host.querySelector('[data-slot-zone="raiz"]')?.textContent).toBe(EMPTY_SLOT_TEXT);
  });

  it("moldura: rótulo, alça “Arrastar <rótulo>” e botão “Ações”; coluna sem alça e com nx-col", () => {
    const { frame } = mount(sample());
    const txt = frame("txt00001") as HTMLElement;
    expect(txt.querySelector('[data-frame-select="txt00001"]')?.getAttribute("aria-label")).toBe(
      "Texto “Bem-vindo”",
    );
    expect(txt.querySelector('[aria-label="Arrastar Texto “Bem-vindo”"]')?.tagName).toBe("BUTTON");
    expect(txt.querySelector('[aria-label="Ações de Texto “Bem-vindo”"]')?.tagName).toBe("BUTTON");

    const col = frame("col00002") as HTMLElement;
    expect(col.classList.contains("nx-col")).toBe(true);
    expect(col.querySelector('[data-frame-select="col00002"]')?.textContent).toBe("Coluna 2");
    expect(col.querySelector('[aria-label^="Arrastar"]')).toBeNull();
    expect(col.querySelector('[aria-label="Ações de Coluna 2"]')).not.toBeNull();
    // A moldura da coluna é a filha direta da seção (ordem das colunas da folha gerada).
    expect(col.parentElement?.classList.contains("nx-n-sec00001")).toBe(true);
  });

  it("clicar no bloco seleciona só o nó mais interno; o rótulo fica pressionado", () => {
    const { frame, model } = mount(sample());
    const content = frame("txt00001")?.querySelector(".nx-n-txt00001") as HTMLElement;
    act(() => content.click());
    expect(model().state.selection).toBe("txt00001");
    expect(frame("txt00001")?.hasAttribute("data-selected")).toBe(true);
    expect(frame("sec00001")?.hasAttribute("data-selected")).toBe(false);
    expect(frame("txt00001")?.querySelector("[data-frame-select]")?.getAttribute("aria-pressed")).toBe(
      "true",
    );

    const label = frame("col00002")?.querySelector<HTMLElement>('[data-frame-select="col00002"]');
    act(() => label?.click());
    expect(model().state.selection).toBe("col00002");
  });

  it("seleção vinda de fora (Estrutura) marca a moldura", () => {
    const { frame, model } = mount(sample());
    act(() => void model().run({ type: "select", id: "btn00001" }));
    expect(frame("btn00001")?.hasAttribute("data-selected")).toBe(true);
  });

  it("clicar num link do conteúdo não navega", () => {
    const { host } = mount(sample());
    const link = host.querySelector<HTMLAnchorElement>(".nx-n-btn00001 a, a.nx-n-btn00001");
    expect(link).not.toBeNull();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => void link?.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  });

  it("nó oculto na largura atual: esmaecido, com selo, e sem display:none na folha do canvas", () => {
    const { host, frame, rerender } = mount(sample(), "mobile");
    const txt = frame("txt00001") as HTMLElement;
    expect(txt.hasAttribute("data-hidden")).toBe(true);
    expect(txt.classList.contains("grayscale")).toBe(true);
    expect(txt.textContent).toContain("Oculto no celular");
    expect(host.querySelector("style")?.textContent).not.toContain("display:none");

    rerender("tablet");
    expect(frame("txt00001")?.hasAttribute("data-hidden")).toBe(false);
    expect(frame("txt00001")?.textContent).not.toContain("Oculto");
  });

  it("menu “Ações” do canvas move o nó e anuncia o resultado", () => {
    const { frame, model, announced } = mount(sample());
    const trigger = frame("btn00001")?.querySelector<HTMLButtonElement>('[aria-label^="Ações de Botão"]');
    act(() => trigger?.click());
    const up = Array.from(frame("btn00001")?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []).find(
      (b) => b.textContent?.includes("Mover para cima"),
    );
    act(() => up?.click());
    const col = model().state.doc.nodes[0]?.children?.[0];
    expect(col?.children?.map((n) => n.id)).toEqual(["btn00001", "txt00001"]);
    expect(announced()).toBe("Botão movido para a coluna 1, posição 1 de 2.");
  });
});

describe("useEditorDnd (soltura → um único comando)", () => {
  it("move: aplica e anuncia a posição a partir do documento novo", () => {
    const { ctl, model, announced } = mount(sample());
    act(() =>
      ctl.dnd?.onCommand({ type: "move", id: "txt00001", target: { parentId: "col00002", index: 0 } }),
    );
    expect(model().state.doc.nodes[0]?.children?.[1]?.children?.[0]?.id).toBe("txt00001");
    expect(model().state.history.past).toHaveLength(1);
    expect(announced()).toBe("Texto movido para a coluna 2, posição 1 de 1.");
  });

  it("insert: o nó novo fica selecionado e o anúncio diz onde entrou", () => {
    const { ctl, model, announced } = mount(sample());
    act(() =>
      ctl.dnd?.onCommand({ type: "insert", node: "Text", target: { parentId: "col00002", index: 0 } }),
    );
    const inserted = model().state.doc.nodes[0]?.children?.[1]?.children?.[0];
    expect(inserted?.type).toBe("Text");
    expect(model().state.selection).toBe(inserted?.id);
    expect(announced()).toBe("Texto inserido na coluna 2, posição 1 de 1.");
  });

  it("recusa: nada muda e o motivo é anunciado", () => {
    const { ctl, model, announced } = mount(sample());
    const before = model().state.doc;
    act(() =>
      ctl.dnd?.onCommand({ type: "move", id: "sec00001", target: { parentId: "col00001", index: 0 } }),
    );
    expect(model().state.doc).toBe(before);
    expect(announced()).toMatch(/^Não é possível mover: /);
  });

  it("canDrop segue as regras do documento", () => {
    const { ctl } = mount(sample());
    const canDrop = ctl.dnd?.canDrop;
    expect(canDrop?.({ kind: "palette", nodeType: "Text", label: "Texto" }, "col00002")).toBe(true);
    expect(canDrop?.({ kind: "node", id: "sec00001", nodeType: "Section", label: "Seção" }, "col00001")).toBe(
      false,
    );
  });
});

describe("funções puras do canvas", () => {
  it("hiddenAt lê `responsive.hide` com cuidado", () => {
    expect(hiddenAt({ hide: { mobile: true } }, "mobile")).toBe(true);
    expect(hiddenAt({ hide: { mobile: true } }, "desktop")).toBe(false);
    expect(hiddenAt({ hide: { mobile: "sim" } }, "mobile")).toBe(false);
    expect(hiddenAt(null, "mobile")).toBe(false);
    expect(hiddenAt({ hide: Object.create({ mobile: true }) }, "mobile")).toBe(false);
  });

  it("withoutHide tira só o `hide` e mantém a identidade do que não muda", () => {
    const doc = sample();
    const out = withoutHide(doc);
    expect(out).not.toBe(doc);
    const col = out.nodes[0]?.children?.[0];
    expect(col?.children?.[0]?.responsive).toBeUndefined();
    expect(col?.children?.[1]).toBe(doc.nodes[0]?.children?.[0]?.children?.[1]);
    expect(out.nodes[0]?.children?.[1]).toBe(doc.nodes[0]?.children?.[1]);
    const plain = docOf([text("txt00009")]);
    expect(withoutHide(plain)).toBe(plain);
  });

  it("canvasCss: tema primeiro, nós depois, sem `display:none` de nó oculto", () => {
    // A folha do site oculta o nó; a do canvas não.
    expect(generateNodeCss(sample(), "page")).toContain("display:none");
    const css = canvasCss(sample(), THEME_SEED);
    expect(css.startsWith(".nx-site{")).toBe(true);
    expect(css).toContain(".nx-n-sec00001");
    expect(css).not.toContain("display:none");
  });

  it("zoneDepth: raiz 0, e cada contêiner acima soma 1", () => {
    const index = buildIndex(sample());
    expect(zoneDepth(index, null)).toBe(0);
    expect(zoneDepth(index, "col00001")).toBe(2);
    const nested = docOf([
      section("sec00001", [column("col00001", [section("sec00002", [column("col00003")])])]),
    ]);
    expect(zoneDepth(buildIndex(nested), "col00003")).toBe(4);
  });
});
