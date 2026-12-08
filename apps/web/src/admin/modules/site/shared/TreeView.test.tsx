import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type TreeItem, TreeView } from "./TreeView.tsx";

// T083: árvore ARIA compartilhada (padrão treeview do APG): papéis e atributos, ↑/↓, →/←,
// Home/End, Enter/Espaço, busca por letras (sem acentos e sem diferenciar maiúsculas), foco
// itinerante e seleção vinda de fora (canvas) sem roubar o foco.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ITEMS: TreeItem[] = [
  {
    id: "secao",
    label: "Seção",
    children: [
      { id: "col1", label: "Coluna 1", children: [{ id: "titulo", label: "Título" }] },
      { id: "col2", label: "Coluna 2", children: [] },
    ],
  },
  { id: "texto", label: "Texto" },
  { id: "imagem", label: "Imagem" },
  { id: "botao", label: "Botão" },
];

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

type Ctl = { select: (id: string | null) => void; selected: string | null };

function Harness({ ctl }: { ctl: Ctl }) {
  const [selected, setSelected] = useState<string | null>(null);
  ctl.select = setSelected;
  ctl.selected = selected;
  return createElement(TreeView, {
    items: ITEMS,
    label: "Estrutura da página",
    selectedId: selected,
    onSelect: setSelected,
  });
}

function mount() {
  const ctl: Ctl = { select: () => {}, selected: null };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(createElement(Harness, { ctl })));
  const item = (id: string) =>
    host?.querySelector<HTMLElement>(`[role="treeitem"][data-tree-id="${id}"]`) ?? null;
  return { ctl, item };
}

async function press(k: string, mods: KeyboardEventInit = {}) {
  const el = document.activeElement as HTMLElement;
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));
  });
}

const focused = () => (document.activeElement as HTMLElement | null)?.dataset.treeId;

describe("TreeView: papéis e foco itinerante", () => {
  it("tree, treeitem com nível, posição, expansão e grupos de filhos", () => {
    const { item } = mount();
    const tree = host?.querySelector('[role="tree"]');
    expect(tree?.getAttribute("aria-label")).toBe("Estrutura da página");
    const col1 = item("col1") as HTMLElement;
    expect(col1.getAttribute("aria-level")).toBe("2");
    expect(col1.getAttribute("aria-setsize")).toBe("2");
    expect(col1.getAttribute("aria-posinset")).toBe("1");
    expect(col1.getAttribute("aria-expanded")).toBe("true");
    expect(item("texto")?.hasAttribute("aria-expanded")).toBe(false);
    expect(item("titulo")?.parentElement?.getAttribute("role")).toBe("group");
    // Só um item no Tab (o primeiro, sem seleção).
    const tabbable = Array.from(host?.querySelectorAll('[role="treeitem"][tabindex="0"]') ?? []);
    expect(tabbable.map((el) => (el as HTMLElement).dataset.treeId)).toEqual(["secao"]);
  });
});

describe("TreeView: teclado", () => {
  it("↑/↓ percorrem os visíveis e a seleção acompanha o foco", async () => {
    const { ctl, item } = mount();
    act(() => item("secao")?.focus());
    await press("ArrowDown");
    expect(focused()).toBe("col1");
    await press("ArrowDown");
    expect(focused()).toBe("titulo");
    await press("ArrowDown");
    await press("ArrowDown");
    expect(focused()).toBe("texto");
    expect(ctl.selected).toBe("texto");
    expect(item("texto")?.getAttribute("aria-selected")).toBe("true");
    expect(item("texto")?.tabIndex).toBe(0);
    await press("ArrowUp");
    expect(focused()).toBe("col2");
  });

  it("← recolhe e vai ao pai; → expande e vai ao primeiro filho", async () => {
    const { item } = mount();
    act(() => item("titulo")?.focus());
    await press("ArrowLeft");
    expect(focused()).toBe("col1");
    await press("ArrowLeft");
    expect(item("col1")?.getAttribute("aria-expanded")).toBe("false");
    expect(item("titulo")).toBeNull();
    expect(focused()).toBe("col1");
    await press("ArrowRight");
    expect(item("col1")?.getAttribute("aria-expanded")).toBe("true");
    expect(focused()).toBe("col1");
    await press("ArrowRight");
    expect(focused()).toBe("titulo");
    // Recolhido o pai, ↓ pula os filhos escondidos.
    act(() => item("secao")?.focus());
    await press("ArrowLeft");
    await press("ArrowDown");
    expect(focused()).toBe("texto");
  });

  it("Home e End vão ao primeiro e ao último visível", async () => {
    const { item } = mount();
    act(() => item("col2")?.focus());
    await press("End");
    expect(focused()).toBe("botao");
    await press("Home");
    expect(focused()).toBe("secao");
  });

  it("Enter e Espaço selecionam o item", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    let selected: string | null = null;
    act(() =>
      root?.render(
        createElement(TreeView, {
          items: ITEMS,
          label: "Menu",
          selectedId: null,
          selectionFollowsFocus: false,
          onSelect: (id: string) => {
            selected = id;
          },
        }),
      ),
    );
    const imagem = host.querySelector<HTMLElement>('[data-tree-id="imagem"]') as HTMLElement;
    act(() => imagem.focus());
    await press("Enter");
    expect(selected).toBe("imagem");
    selected = null;
    await press(" ");
    expect(selected).toBe("imagem");
  });

  it("busca por letras ignora acentos e maiúsculas; a mesma letra passa ao próximo", async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const { item } = mount();
      act(() => item("secao")?.focus());
      await press("t");
      expect(focused()).toBe("titulo");
      await press("t");
      expect(focused()).toBe("texto");
      now += 1000; // pausa: nova busca
      await press("B");
      expect(focused()).toBe("botao");
      now += 1000;
      // Várias letras seguidas formam o prefixo ("co" → "Coluna 1"; "sec" → "Seção").
      await press("c");
      await press("o");
      expect(focused()).toBe("col1");
      now += 1000;
      await press("s");
      await press("e");
      await press("c");
      expect(focused()).toBe("secao");
    } finally {
      clock.mockRestore();
    }
  });

  it("teclas com Alt/Ctrl não navegam (ficam para os comandos de mover)", async () => {
    const { item } = mount();
    act(() => item("texto")?.focus());
    await press("ArrowDown", { altKey: true });
    await press("ArrowDown", { ctrlKey: true });
    expect(focused()).toBe("texto");
  });
});

describe("TreeView: seleção vinda de fora (canvas)", () => {
  it("revela os ancestrais e torna o item o ativo, sem roubar o foco", async () => {
    const { ctl, item } = mount();
    act(() => item("secao")?.focus());
    await press("ArrowLeft"); // recolhe a seção
    expect(item("titulo")).toBeNull();
    const outside = document.createElement("button");
    document.body.append(outside);
    act(() => outside.focus());
    act(() => ctl.select("titulo"));
    expect(item("titulo")?.getAttribute("aria-selected")).toBe("true");
    expect(item("titulo")?.tabIndex).toBe(0);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
