/**
 * Painel de propriedades (T087; FR-010, FR-010b; contracts/blocks.md, "Estilo", "Section" e
 * "Contraste"): cor recusada não aplicada, com o contraste e "Usar cor de texto automática";
 * recusa de ocultar nos três tamanhos; empilhar "nunca" só com até 2 colunas; reduzir as colunas
 * de uma seção pede confirmação e move o conteúdo num único passo de desfazer.
 */
import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { HIDE_ALL_MESSAGE } from "@nexhub/shared/site/style/style";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { type FieldServices, FieldServicesProvider } from "../fields/services.tsx";
import { type EditorModel, EditorModelProvider, useEditorModel } from "../model/EditorModel.tsx";
import { PropertiesPanel } from "./PropertiesPanel.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const palette = themePalette(THEME_SEED);
const never = () => new Promise<never>(() => {});
const services: FieldServices = {
  pageOptions: async () => [],
  listImages: never,
  getImage: never,
  uploadImage: never,
};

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
const section = (layout: string, columns: DocNode[]): DocNode => ({
  id: "sec00001",
  type: "Section",
  props: { layout, width: "contained", gap: "4", stackOn: "mobile" },
  children: columns,
});
const docOf = (nodes: DocNode[]): Doc => ({ format: 1, scope: "page", types: {}, nodes });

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
      <FieldServicesProvider services={services}>
        <PropertiesPanel palette={palette} />
      </FieldServicesProvider>
    </EditorModelProvider>
  );
}

function mount(doc: Doc, selected: string): { host: HTMLElement; model: () => EditorModel } {
  let current: EditorModel | null = null;
  const onModel = (m: EditorModel) => {
    current = m;
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<Harness doc={doc} onModel={onModel} />));
  const model = () => current as unknown as EditorModel;
  act(() => {
    model().run({ type: "select", id: selected });
  });
  return { host, model };
}

function openTab(host: HTMLElement, name: string) {
  const tab = [...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name);
  if (!tab) throw new Error(`aba ${name} não encontrada`);
  act(() => {
    tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
}

function fieldset(host: HTMLElement, legend: string): HTMLFieldSetElement {
  const found = [...host.querySelectorAll("fieldset")].find(
    (f) => f.querySelector(":scope > legend")?.textContent === legend,
  );
  if (!found) throw new Error(`grupo ${legend} não encontrado`);
  return found;
}

function radio(scope: HTMLElement, label: string): HTMLInputElement {
  const el = [...scope.querySelectorAll("label")]
    .find((l) => l.textContent?.trim() === label)
    ?.querySelector("input");
  if (!el) throw new Error(`opção ${label} não encontrada`);
  return el as HTMLInputElement;
}

function selectByLabel(host: HTMLElement, label: string): HTMLSelectElement {
  const lab = [...host.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label));
  const el = lab ? host.querySelector(`#${CSS.escape(lab.htmlFor)}`) : null;
  if (!(el instanceof HTMLSelectElement)) throw new Error(`seleção ${label} não encontrada`);
  return el;
}

function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    setter?.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function checkbox(host: HTMLElement, label: string): HTMLElement {
  const lab = [...host.querySelectorAll("label")].find((l) => l.textContent === label);
  const el = lab ? host.querySelector(`#${CSS.escape(lab.htmlFor)}`) : null;
  if (!(el instanceof HTMLElement)) throw new Error(`caixa ${label} não encontrada`);
  return el;
}

const click = (el: HTMLElement) => act(() => el.click());
const nodeOf = (m: EditorModel, i: number) => m.state.doc.nodes[i] as DocNode;

describe("PropertiesPanel", () => {
  it("sem seleção, pede para escolher um bloco", () => {
    const { host, model } = mount(docOf([text("txt00001")]), "txt00001");
    act(() => {
      model().run({ type: "select", id: null });
    });
    expect(host.textContent).toContain("Selecione um bloco");
    expect(host.querySelector('[role="tab"]')).toBeNull();
  });

  it("mostra as três abas com o rótulo do bloco", () => {
    const { host } = mount(docOf([text("txt00001")]), "txt00001");
    expect(host.querySelector("h2")?.textContent).toBe("Propriedades: Texto");
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
      "Conteúdo",
      "Aparência",
      "Tamanho de tela",
    ]);
  });

  it("cor de texto ilegível não é aplicada; mostra o contraste e oferece a cor automática", () => {
    const { host, model } = mount(docOf([text("txt00001")]), "txt00001");
    openTab(host, "Aparência");
    const group = fieldset(host, "Cor do texto");
    // contraste atual, com o mínimo, em pt-BR
    expect(group.textContent).toMatch(/Contraste \d+,\d+:1; o mínimo é 4,5:1 \(bloco Texto\)/);

    const before = model().state.doc;
    click(radio(group, "Fundo alternativo"));
    expect(model().state.doc).toBe(before);
    const alert = group.querySelector('[role="alert"]');
    expect(alert?.textContent).toMatch(
      /Cor não aplicada: Contraste 1,\d+:1; o mínimo é 4,5:1 no bloco Texto/,
    );
    expect(radio(group, "Automática").checked).toBe(true);

    const auto = [...group.querySelectorAll("button")].find(
      (b) => b.textContent === "Usar cor de texto automática",
    );
    expect(auto).toBeDefined();
    click(auto as HTMLElement);
    expect(nodeOf(model(), 0).style?.text?.color).toBeUndefined();

    click(radio(group, "Principal"));
    expect(nodeOf(model(), 0).style?.text?.color).toEqual({ token: "primary" });
  });

  it("fundo escuro com cor de texto escura: recusa e aplica com a cor automática num só passo", () => {
    const doc = docOf([{ ...text("txt00001"), style: { text: { color: { token: "text" } } } }]);
    const { host, model } = mount(doc, "txt00001");
    openTab(host, "Aparência");
    const group = fieldset(host, "Cor de fundo");
    click(radio(group, "Secundária"));
    expect(nodeOf(model(), 0).style?.bg).toBeUndefined();
    const auto = [...group.querySelectorAll("button")].find(
      (b) => b.textContent === "Usar cor de texto automática",
    );
    click(auto as HTMLElement);
    expect(nodeOf(model(), 0).style).toEqual({ bg: { color: { token: "secondary" } } });
    act(() => {
      model().run({ type: "undo" });
    });
    expect(nodeOf(model(), 0).style).toEqual({ text: { color: { token: "text" } } });
  });

  it("cor personalizada aceita #RRGGBB e recusa formato inválido sem aplicar", () => {
    const { host, model } = mount(docOf([text("txt00001")]), "txt00001");
    openTab(host, "Aparência");
    const group = fieldset(host, "Cor do texto");
    click(radio(group, "Cor personalizada"));
    const hex = [...group.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Código da cor"));
    const input = group.querySelector(`#${CSS.escape(hex?.htmlFor ?? "")}`) as HTMLInputElement;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    // escolher "Cor personalizada" aplica a cor do campo (preto, sem cor anterior)
    expect(nodeOf(model(), 0).style?.text?.color).toEqual({ hex: "#000000" });
    const applied = model().state.doc;
    type("#12");
    expect(group.textContent).toContain("Use uma cor no formato #RRGGBB.");
    expect(model().state.doc).toBe(applied);
    type("#1A1A1A");
    expect(nodeOf(model(), 0).style?.text?.color).toEqual({ hex: "#1a1a1a" });
  });

  it("ocultar nos três tamanhos de tela é recusado", () => {
    const { host, model } = mount(docOf([text("txt00001")]), "txt00001");
    openTab(host, "Tamanho de tela");
    click(checkbox(host, "Ocultar no celular"));
    click(checkbox(host, "Ocultar no tablet"));
    expect(nodeOf(model(), 0).responsive).toEqual({ hide: { mobile: true, tablet: true } });
    click(checkbox(host, "Ocultar no computador"));
    expect(nodeOf(model(), 0).responsive).toEqual({ hide: { mobile: true, tablet: true } });
    expect(host.textContent).toContain(HIDE_ALL_MESSAGE);
    click(checkbox(host, "Ocultar no tablet"));
    expect(nodeOf(model(), 0).responsive).toEqual({ hide: { mobile: true } });
  });

  it("seção: 'nunca empilhar' só com até 2 colunas; a ordem das colunas empilhadas muda", () => {
    const three = docOf([section("1-1-1", [column("col00001"), column("col00002"), column("col00003")])]);
    const a = mount(three, "sec00001");
    openTab(a.host, "Tamanho de tela");
    const stack = selectByLabel(a.host, "Empilhar as colunas");
    expect([...stack.options].find((o) => o.value === "never")?.disabled).toBe(true);

    const two = docOf([section("1-2", [column("col00004"), column("col00005")])]);
    const b = mount(two, "sec00001");
    openTab(b.host, "Tamanho de tela");
    const stack2 = selectByLabel(b.host, "Empilhar as colunas");
    expect([...stack2.options].find((o) => o.value === "never")?.disabled).toBe(false);
    const down = [...b.host.querySelectorAll("button")].find(
      (x) => x.getAttribute("aria-label") === "Descer a coluna 1 na ordem empilhada",
    );
    click(down as HTMLElement);
    expect(nodeOf(b.model(), 0).props.mobileOrder).toEqual([1, 0]);
    choose(selectByLabel(b.host, "Empilhar as colunas"), "never");
    expect(nodeOf(b.model(), 0).props.stackOn).toBe("never");
  });

  it("reduzir as colunas com conteúdo pede confirmação e move tudo num único passo de desfazer", () => {
    const doc = docOf([section("1-1", [column("col00001"), column("col00002", [text("txt00001")])])]);
    const { host, model } = mount(doc, "sec00001");
    const before = model().state.doc;
    choose(selectByLabel(host, "Colunas"), "1");
    // nada muda antes de confirmar
    expect(model().state.doc).toBe(before);
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("1 bloco das colunas retiradas vai para o fim da coluna 1");

    const confirm = [...(dialog?.querySelectorAll("button") ?? [])].find(
      (x) => x.textContent === "Reduzir e mover o conteúdo",
    );
    click(confirm as HTMLElement);
    const sec = nodeOf(model(), 0);
    expect(sec.props.layout).toBe("1");
    expect(sec.children?.map((c) => c.id)).toEqual(["col00001"]);
    expect(sec.children?.[0]?.children?.map((c) => c.id)).toEqual(["txt00001"]);

    act(() => {
      model().run({ type: "undo" });
    });
    expect(model().state.doc).toBe(before);
  });

  it("cancelar a redução das colunas não muda nada", () => {
    const doc = docOf([section("1-1", [column("col00001"), column("col00002", [text("txt00001")])])]);
    const { host, model } = mount(doc, "sec00001");
    const before = model().state.doc;
    choose(selectByLabel(host, "Colunas"), "1");
    const cancel = [...document.querySelectorAll('[role="alertdialog"] button')].find(
      (x) => x.textContent === "Cancelar",
    );
    click(cancel as HTMLElement);
    expect(model().state.doc).toBe(before);
    expect(selectByLabel(host, "Colunas").value).toBe("1-1");
  });

  it("imagem decorativa apaga o texto alternativo no mesmo passo", () => {
    const doc = docOf([
      {
        id: "img00001",
        type: "Image",
        props: { imageId: null, alt: "Fachada", decorative: false, size: "md" },
      },
    ]);
    const { host, model } = mount(doc, "img00001");
    expect(host.textContent).toContain("Texto alternativo");
    click(checkbox(host, "Imagem decorativa (não transmite informação)"));
    expect(nodeOf(model(), 0).props).toMatchObject({ decorative: true, alt: "" });
    expect(model().state.history.past).toHaveLength(1);
  });

  it("texto formatado acompanha o modelo ao desfazer e refazer", () => {
    const { host, model } = mount(docOf([text("txt00001")]), "txt00001");
    const box = () => host.querySelector('[role="textbox"]')?.textContent;
    expect(box()).toBe("Olá");
    const content = { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "Novo texto" }] }] };
    act(() => {
      model().run({ type: "updateProps", id: "txt00001", props: { content } });
    });
    expect(box()).toBe("Novo texto");
    act(() => {
      model().run({ type: "undo" });
    });
    expect(box()).toBe("Olá");
    act(() => {
      model().run({ type: "redo" });
    });
    expect(box()).toBe("Novo texto");
  });
});
