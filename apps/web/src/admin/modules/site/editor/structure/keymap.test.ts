import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyCommand,
  createEditorState,
  type EditorEnv,
  type EditorModel,
  EditorModelProvider,
  type EditorState,
  useEditorModel,
} from "../model/index.ts";
import { EditorAnnouncer } from "./Announcer.tsx";
import { moveAnnouncement } from "./announce.ts";
import { type KeyInput, matchStructureKey, STRUCTURE_KEYMAP } from "./keymap.ts";
import { StructurePanel } from "./StructurePanel.tsx";

// T063: comandos de mover da Estrutura (mínimo da US6; research R22, FR-043). Alt+↑/↓ movem antes e
// depois do irmão, Alt+→ entra no contêiner anterior (última coluna da seção ou fim da grade),
// Alt+← sai do contêiner; foco no nó movido; anúncio pt-BR com tipo, contêiner e "N de M";
// comando inválido não muda nada e anuncia o motivo; os mesmos comandos pelo menu "Ações".

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function env(): EditorEnv {
  let n = 0;
  return { palette: themePalette(THEME_SEED), newId: () => `n${String(++n).padStart(7, "0")}`, now: () => 0 };
}

function text(id: string, words: string): DocNode {
  return {
    id,
    type: "Text",
    props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: words }] }] } },
  };
}

const column = (id: string, children: DocNode[] = []): DocNode => ({
  id,
  type: "Column",
  props: {},
  children,
});

function section(id: string, columns: DocNode[]): DocNode {
  return {
    id,
    type: "Section",
    props: { layout: columns.length === 2 ? "1-1" : "1", width: "contained", gap: "4", stackOn: "mobile" },
    children: columns,
  };
}

function grid(id: string, children: DocNode[] = []): DocNode {
  return { id, type: "Grid", props: { columns: { desktop: 3, tablet: 2, mobile: 1 }, gap: "4" }, children };
}

/**
 * Página: seção de 2 colunas (texto1 na coluna 1; texto2 e texto3 na coluna 2), texto4 solto na
 * raiz, uma grade com texto5 e texto6 solto no fim.
 */
function page(): Doc {
  return {
    format: 1,
    scope: "page",
    types: { Section: 1, Column: 1, Text: 1, Grid: 1 },
    nodes: [
      section("secao0001", [
        column("coluna001", [text("texto0001", "Bem-vindo")]),
        column("coluna002", [text("texto0002", "Segundo"), text("texto0003", "Terceiro")]),
      ]),
      text("texto0004", "Avulso"),
      grid("grade0001", [text("texto0005", "Na grade")]),
      text("texto0006", "Fim"),
    ],
  };
}

/** Lista de ids de cada contêiner, para conferir posições: `{ root: [...], coluna002: [...] }`. */
function layout(doc: Doc): Record<string, string[]> {
  const out: Record<string, string[]> = { root: doc.nodes.map((n) => n.id) };
  const go = (n: DocNode) => {
    if (n.children) {
      out[n.id] = n.children.map((c) => c.id);
      n.children.forEach(go);
    }
  };
  doc.nodes.forEach(go);
  return out;
}

function ok(state: EditorState, cmd: Parameters<typeof applyCommand>[1], e = env()): EditorState {
  const r = applyCommand(state, cmd, e);
  if (!r.ok) throw new Error(`recusado: ${r.message}`);
  return r.state;
}

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});

describe("mapa de teclas da Estrutura", () => {
  it("Alt+setas viram os quatro comandos de mover", () => {
    expect(matchStructureKey(key("ArrowUp", { altKey: true }))).toBe("moveUp");
    expect(matchStructureKey(key("ArrowDown", { altKey: true }))).toBe("moveDown");
    expect(matchStructureKey(key("ArrowRight", { altKey: true }))).toBe("indent");
    expect(matchStructureKey(key("ArrowLeft", { altKey: true }))).toBe("outdent");
  });

  it("setas sem Alt (navegação da árvore) e modificadores a mais não são comandos", () => {
    expect(matchStructureKey(key("ArrowUp"))).toBeNull();
    expect(matchStructureKey(key("ArrowUp", { altKey: true, shiftKey: true }))).toBeNull();
    expect(matchStructureKey(key("ArrowUp", { altKey: true, ctrlKey: true }))).toBeNull();
    expect(matchStructureKey(key("ArrowUp", { altKey: true, metaKey: true }))).toBeNull();
    expect(matchStructureKey(key("a", { altKey: true }))).toBeNull();
  });

  it("textos pt-BR do menu e da ajuda", () => {
    expect(STRUCTURE_KEYMAP.map((b) => `${b.label} (${b.shortcut})`)).toEqual([
      "Mover para cima (Alt+↑)",
      "Mover para baixo (Alt+↓)",
      "Mover para dentro (Alt+→)",
      "Mover para fora (Alt+←)",
    ]);
  });
});

describe("comandos de mover no modelo", () => {
  it("moveUp e moveDown trocam com o irmão anterior e o seguinte, na mesma zona", () => {
    let s = createEditorState(page());
    s = ok(s, { type: "moveUp", id: "texto0003" });
    expect(layout(s.doc).coluna002).toEqual(["texto0003", "texto0002"]);
    expect(s.selection).toBe("texto0003");
    s = ok(s, { type: "moveDown", id: "texto0003" });
    expect(layout(s.doc).coluna002).toEqual(["texto0002", "texto0003"]);
    s = ok(s, { type: "moveDown", id: "texto0004" });
    expect(layout(s.doc).root).toEqual(["secao0001", "grade0001", "texto0004", "texto0006"]);
    // Cada comando é um passo de desfazer.
    expect(s.history.past).toHaveLength(3);
  });

  it("indent entra no fim da última coluna da seção anterior", () => {
    const s = ok(createEditorState(page()), { type: "indent", id: "texto0004" });
    expect(layout(s.doc).root).toEqual(["secao0001", "grade0001", "texto0006"]);
    expect(layout(s.doc).coluna002).toEqual(["texto0002", "texto0003", "texto0004"]);
    expect(moveAnnouncement(s.doc, "texto0004")).toBe("Texto movido para a coluna 2, posição 3 de 3.");
  });

  it("indent entra no fim da grade anterior", () => {
    const s = ok(createEditorState(page()), { type: "indent", id: "texto0006" });
    expect(layout(s.doc).grade0001).toEqual(["texto0005", "texto0006"]);
    expect(moveAnnouncement(s.doc, "texto0006")).toBe("Texto movido para a grade, posição 2 de 2.");
  });

  it("outdent sai para logo depois da seção (pela coluna) ou da grade", () => {
    let s = ok(createEditorState(page()), { type: "outdent", id: "texto0002" });
    expect(layout(s.doc).root).toEqual(["secao0001", "texto0002", "texto0004", "grade0001", "texto0006"]);
    expect(moveAnnouncement(s.doc, "texto0002")).toBe("Texto movido para a página, posição 2 de 5.");
    s = ok(s, { type: "outdent", id: "texto0005" });
    expect(layout(s.doc).root).toEqual([
      "secao0001",
      "texto0002",
      "texto0004",
      "grade0001",
      "texto0005",
      "texto0006",
    ]);
    expect(layout(s.doc).grade0001).toEqual([]);
  });

  it("allowedIn: colunas trocam de posição na seção, mas não entram nem saem", () => {
    let s = ok(createEditorState(page()), { type: "moveDown", id: "coluna001" });
    expect(layout(s.doc).secao0001).toEqual(["coluna002", "coluna001"]);
    s = createEditorState(page());
    for (const type of ["indent", "outdent"] as const) {
      const r = applyCommand(s, { type, id: "coluna002" }, env());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toBe("Uma coluna só pode mudar de posição dentro da própria seção.");
    }
  });

  it("comandos nas pontas e sem contêiner anterior são recusados com o motivo", () => {
    const s = createEditorState(page());
    const cases = [
      { type: "moveUp", id: "texto0001", message: "O bloco já está na primeira posição." },
      { type: "moveDown", id: "texto0006", message: "O bloco já está na última posição." },
      { type: "outdent", id: "texto0004", message: "O bloco já está no nível mais externo." },
      {
        type: "indent",
        id: "texto0003",
        message: "Não há uma seção ou grade logo antes deste bloco para ele entrar.",
      },
    ] as const;
    for (const c of cases) {
      const r = applyCommand(s, { type: c.type, id: c.id }, env());
      expect(r).toMatchObject({ ok: false, reason: "not_allowed", message: c.message });
    }
  });

  it("profundidade: entrar numa grade do 3º nível com conteúdo passaria do 4º nível", () => {
    const doc: Doc = {
      format: 1,
      scope: "page",
      types: { Grid: 1, Text: 1 },
      nodes: [
        grid("grade0001", [
          grid("grade0002", [grid("grade0003"), grid("grade0004", [text("texto0001", "x")])]),
        ]),
      ],
    };
    const s = createEditorState(doc);
    const r = applyCommand(s, { type: "indent", id: "grade0004" }, env());
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("content_limits");
      expect(r.message).toMatch(/máximo é 4/);
    }
  });

  it("limites: a grade cheia (48 filhos) não recebe mais um bloco", () => {
    const full = Array.from({ length: 48 }, (_, i) => text(`cheio${String(i).padStart(4, "0")}`, "x"));
    const doc: Doc = {
      format: 1,
      scope: "page",
      types: { Grid: 1, Text: 1 },
      nodes: [grid("grade0001", full), text("texto0001", "Fora")],
    };
    const s = createEditorState(doc);
    const r = applyCommand(s, { type: "indent", id: "texto0001" }, env());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("content_limits");
  });
});

// ------------------------------------------------------------------ painel montado

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

type Holder = { model: EditorModel | null };
type ProviderProps = Parameters<typeof EditorModelProvider>[0];

/** A Estrutura com o modelo real e a região `aria-live`; guarda o modelo mais recente. */
function Harness({ doc, e, holder }: { doc: Doc; e: EditorEnv; holder: Holder }) {
  const model = useEditorModel(doc, e);
  holder.model = model;
  // `children` vai como argumento do createElement (o tipo da prop exige, por isso a conversão).
  return createElement(
    EditorModelProvider,
    { model } as ProviderProps,
    createElement(EditorAnnouncer, null, createElement(StructurePanel)),
  );
}

/** Monta a Estrutura com o modelo real e devolve o modelo mais recente. */
function mount(doc: Doc = page()) {
  const holder: Holder = { model: null };
  const e = env();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(createElement(Harness, { doc, e, holder })));
  return {
    get model() {
      return holder.model as EditorModel;
    },
    item: (id: string) =>
      host?.querySelector<HTMLElement>(`[role="treeitem"][data-tree-id="${id}"]`) as HTMLElement,
    status: () => (host?.querySelector('[role="status"]')?.textContent ?? "").replace(/ $/, ""),
  };
}

async function press(el: HTMLElement, k: string, mods: KeyboardEventInit = {}) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));
  });
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

const focusedId = () => (document.activeElement as HTMLElement | null)?.dataset.treeId;

describe("Estrutura: mover pelo teclado", () => {
  it("Alt+↑ e Alt+↓ movem antes e depois do irmão, com foco no nó e anúncio", async () => {
    const ui = mount();
    act(() => ui.item("texto0004").focus());
    await press(ui.item("texto0004"), "ArrowUp", { altKey: true });
    expect(layout(ui.model.state.doc).root).toEqual(["texto0004", "secao0001", "grade0001", "texto0006"]);
    expect(focusedId()).toBe("texto0004");
    expect(ui.status()).toBe("Texto movido para a página, posição 1 de 4.");
    expect(ui.item("texto0004").getAttribute("aria-posinset")).toBe("1");

    await press(ui.item("texto0004"), "ArrowDown", { altKey: true });
    expect(layout(ui.model.state.doc).root).toEqual(["secao0001", "texto0004", "grade0001", "texto0006"]);
    expect(focusedId()).toBe("texto0004");
    expect(ui.status()).toBe("Texto movido para a página, posição 2 de 4.");
  });

  it("Alt+→ entra na última coluna da seção anterior e Alt+← sai, com o foco no nó recriado", async () => {
    const ui = mount();
    act(() => ui.item("texto0004").focus());
    await press(ui.item("texto0004"), "ArrowRight", { altKey: true });
    expect(layout(ui.model.state.doc).coluna002).toEqual(["texto0002", "texto0003", "texto0004"]);
    expect(focusedId()).toBe("texto0004");
    expect(ui.item("texto0004").getAttribute("aria-level")).toBe("3");
    expect(ui.status()).toBe("Texto movido para a coluna 2, posição 3 de 3.");

    await press(ui.item("texto0004"), "ArrowLeft", { altKey: true });
    expect(layout(ui.model.state.doc).root).toEqual(["secao0001", "texto0004", "grade0001", "texto0006"]);
    expect(focusedId()).toBe("texto0004");
    expect(ui.status()).toBe("Texto movido para a página, posição 2 de 4.");
  });

  it("comando inválido não muda nada e anuncia o motivo", async () => {
    const ui = mount();
    const before = ui.model.state.doc;
    act(() => ui.item("texto0001").focus());
    await press(ui.item("texto0001"), "ArrowUp", { altKey: true });
    expect(ui.model.state.doc).toBe(before);
    expect(ui.model.state.history.past).toHaveLength(0);
    expect(focusedId()).toBe("texto0001");
    expect(ui.status()).toBe("Não é possível mover: O bloco já está na primeira posição.");

    // O mesmo motivo repetido é anunciado de novo (o texto da região muda).
    const region = host?.querySelector('[role="status"]') as HTMLElement;
    const first = region.textContent;
    await press(ui.item("texto0001"), "ArrowUp", { altKey: true });
    expect(region.textContent).not.toBe(first);
    expect(ui.status()).toBe("Não é possível mover: O bloco já está na primeira posição.");
  });

  it("limites no destino: recusa anunciada, documento intacto", async () => {
    const full = Array.from({ length: 48 }, (_, i) => text(`cheio${String(i).padStart(4, "0")}`, "x"));
    const ui = mount({
      format: 1,
      scope: "page",
      types: { Grid: 1, Text: 1 },
      nodes: [grid("grade0001", full), text("texto0001", "Fora")],
    });
    const before = ui.model.state.doc;
    act(() => ui.item("texto0001").focus());
    await press(ui.item("texto0001"), "ArrowRight", { altKey: true });
    expect(ui.model.state.doc).toBe(before);
    expect(ui.status()).toMatch(/^Não é possível mover: .*48/);
    expect(focusedId()).toBe("texto0001");
  });
});

describe('Estrutura: menu "Ações" por clique', () => {
  it("os quatro comandos aparecem no menu e movem com foco e anúncio", async () => {
    const ui = mount();
    const trigger = ui.item("texto0004").querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(trigger?.getAttribute("aria-label")).toBe("Ações de Texto “Avulso”");
    await click(trigger as HTMLButtonElement);
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    const items = Array.from(host?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    expect(items.map((i) => i.textContent)).toEqual([
      "Mover para cimaAlt+↑",
      "Mover para baixoAlt+↓",
      "Mover para dentroAlt+→",
      "Mover para foraAlt+←",
    ]);
    expect(document.activeElement).toBe(items[0]);

    await click(items[2] as HTMLElement); // Mover para dentro
    expect(layout(ui.model.state.doc).coluna002).toEqual(["texto0002", "texto0003", "texto0004"]);
    expect(host?.querySelector('[role="menu"]')).toBeNull();
    expect(focusedId()).toBe("texto0004");
    expect(ui.status()).toBe("Texto movido para a coluna 2, posição 3 de 3.");

    const again = ui.item("texto0004").querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    await click(again as HTMLButtonElement);
    const out = Array.from(host?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    await click(out[3] as HTMLElement); // Mover para fora
    expect(layout(ui.model.state.doc).root).toEqual(["secao0001", "texto0004", "grade0001", "texto0006"]);
    expect(focusedId()).toBe("texto0004");
  });

  it("comando inválido pelo menu anuncia o motivo e não muda nada", async () => {
    const ui = mount();
    const before = ui.model.state.doc;
    const trigger = ui.item("texto0006").querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    await click(trigger as HTMLButtonElement);
    const items = Array.from(host?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    await click(items[1] as HTMLElement); // Mover para baixo (já é o último)
    expect(ui.model.state.doc).toBe(before);
    expect(ui.status()).toBe("Não é possível mover: O bloco já está na última posição.");
    expect(focusedId()).toBe("texto0006");
  });

  it("Esc fecha o menu e devolve o foco ao botão", async () => {
    const ui = mount();
    const trigger = ui.item("texto0004").querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    await click(trigger as HTMLButtonElement);
    const menu = host?.querySelector<HTMLElement>('[role="menu"]') as HTMLElement;
    await press(document.activeElement as HTMLElement, "ArrowDown");
    expect(document.activeElement?.textContent).toMatch(/^Mover para baixo/);
    await press(menu, "Escape");
    expect(host?.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(ui.model.state.history.past).toHaveLength(0);
  });
});
