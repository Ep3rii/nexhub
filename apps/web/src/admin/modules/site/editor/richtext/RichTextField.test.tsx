import type { Link } from "@nexhub/shared/site/link";
import type { TextDoc } from "@nexhub/shared/site/richtext";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PageOption } from "../../api.ts";
import { LinkDialog } from "./LinkDialog.tsx";
import { RichTextField } from "./RichTextField.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// o jsdom não tem geometria; o ProseMirror mede a seleção para rolar até ela
beforeAll(() => {
  const empty = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getClientRects ??= empty;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(node: ReactNode): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

function rerender(node: ReactNode) {
  act(() => root?.render(node));
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
});

const p = (text: string): TextDoc => ({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text }] }] });
const q = <T extends Element>(sel: string, el: ParentNode = document.body) => el.querySelector(sel) as T;
const button = (name: string) => q<HTMLButtonElement>(`button[aria-label="${name}"]`);
const editor = () => q<HTMLElement>("[role=textbox]");

function key(target: HTMLElement, k: string, opts: KeyboardEventInit = {}) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
  });
}

/** Digita num input controlado do React. */
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function changeSelect(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/** Tira o foco do campo para um botão fora dele. */
function leave() {
  const outside = document.createElement("button");
  document.body.append(outside);
  act(() => outside.focus());
}

describe("RichTextField", () => {
  it("é um textbox multilinha com rótulo, dica e barra em pt-BR", () => {
    render(<RichTextField label="Conteúdo" hint="Dica do campo" value={p("Olá")} onCommit={() => {}} />);
    const box = editor();
    expect(box.getAttribute("aria-multiline")).toBe("true");
    expect(document.getElementById(box.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Conteúdo");
    expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Dica do campo",
    );
    expect(box.textContent).toBe("Olá");
    for (const name of ["Negrito", "Itálico", "Lista com marcadores", "Lista numerada", "Inserir link"])
      expect(button(name)).not.toBeNull();
    expect(button("Negrito").getAttribute("aria-keyshortcuts")).toBe("Control+B");
    expect(q<HTMLSelectElement>('select[aria-label="Estilo do parágrafo"]').value).toBe("paragraph");
    // sem texto selecionado, link indisponível
    expect(button("Inserir link").getAttribute("aria-disabled")).toBe("true");
  });

  it("alterações dentro do campo viram um único onCommit ao sair dele", () => {
    const onCommit = vi.fn();
    const onInput = vi.fn();
    render(<RichTextField label="Conteúdo" value={p("item")} onCommit={onCommit} onInput={onInput} />);
    act(() => editor().focus());
    act(() => button("Lista com marcadores").click());
    expect(button("Lista com marcadores").getAttribute("aria-pressed")).toBe("true");
    changeSelect(q('select[aria-label="Estilo do parágrafo"]'), "paragraph");
    act(() => button("Lista numerada").click());
    expect(onInput).toHaveBeenCalledTimes(2);
    expect(onCommit).not.toHaveBeenCalled();
    leave();
    expect(onCommit).toHaveBeenCalledOnce();
    expect(onCommit).toHaveBeenCalledWith({
      v: 1,
      blocks: [{ t: "ol", items: [[{ t: "text", text: "item" }]] }],
    });
    // sair de novo sem mudanças não gera outro passo
    act(() => editor().focus());
    leave();
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it("desfazer interno (Ctrl+Z) não gera passo quando o texto volta ao original", () => {
    const onCommit = vi.fn();
    render(<RichTextField label="Conteúdo" value={p("item")} onCommit={onCommit} />);
    act(() => editor().focus());
    act(() => button("Lista com marcadores").click());
    key(editor(), "z", { ctrlKey: true });
    expect(button("Lista com marcadores").getAttribute("aria-pressed")).toBe("false");
    leave();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("Ctrl+A e Ctrl+B aplicam negrito; o botão reflete o estado", () => {
    const onCommit = vi.fn();
    render(<RichTextField label="Conteúdo" value={p("forte")} onCommit={onCommit} />);
    act(() => editor().focus());
    key(editor(), "a", { ctrlKey: true });
    key(editor(), "b", { ctrlKey: true });
    expect(button("Negrito").getAttribute("aria-pressed")).toBe("true");
    expect(editor().querySelector("strong")?.textContent).toBe("forte");
    leave();
    expect(onCommit).toHaveBeenCalledWith({
      v: 1,
      blocks: [{ t: "p", c: [{ t: "text", text: "forte", b: true }] }],
    });
  });

  it("valor trocado de fora (desfazer do editor) entra sem gerar passo", () => {
    const onCommit = vi.fn();
    render(<RichTextField label="Conteúdo" value={p("antes")} onCommit={onCommit} />);
    rerender(<RichTextField label="Conteúdo" value={p("depois")} onCommit={onCommit} />);
    expect(editor().textContent).toBe("depois");
    act(() => editor().focus());
    leave();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("desmontar com alteração pendente entrega o passo", () => {
    const onCommit = vi.fn();
    render(<RichTextField label="Conteúdo" value={p("x")} onCommit={onCommit} />);
    act(() => editor().focus());
    act(() => button("Lista numerada").click());
    act(() => root?.unmount());
    root = null;
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it("aplica link pelo diálogo validando com o linkSchema; o diálogo não fecha o passo", () => {
    const onCommit = vi.fn();
    const onInput = vi.fn();
    render(<RichTextField label="Conteúdo" value={p("site")} onCommit={onCommit} onInput={onInput} />);
    act(() => editor().focus());
    key(editor(), "a", { ctrlKey: true });
    expect(button("Inserir link").getAttribute("aria-disabled")).toBeNull();
    act(() => button("Inserir link").click());
    const dialog = q<HTMLElement>("[role=dialog]");
    expect(dialog.textContent).toContain("Inserir link");
    expect(dialog.textContent).toContain("site");
    // a página só aparece com a busca de páginas
    expect([...q<HTMLSelectElement>("select", dialog).options].map((o) => o.value)).toEqual([
      "url",
      "email",
      "tel",
    ]);
    const input = q<HTMLInputElement>('input[type="url"]', dialog);
    typeInto(input, "javascript:alert(1)");
    act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
    expect(dialog.textContent).toContain("Informe um endereço completo começando por http:// ou https://.");
    expect(onCommit).not.toHaveBeenCalled();
    typeInto(input, " https://exemplo.com/a ");
    act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
    expect(q("[role=dialog]")).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onInput).toHaveBeenLastCalledWith({
      v: 1,
      blocks: [
        {
          t: "p",
          c: [
            {
              t: "link",
              link: { kind: "url", href: "https://exemplo.com/a" },
              c: [{ t: "text", text: "site" }],
            },
          ],
        },
      ],
    });
    expect(editor().querySelector("[data-link]")?.textContent).toBe("site");
  });
});

describe("LinkDialog", () => {
  const pages: PageOption[] = [
    { id: 7, title: "Contato", slug: "contato", status: "published", loginOnly: false },
    { id: 9, title: "RH", slug: "rh", status: "draft", loginOnly: true },
  ];

  it("página do site: busca, escolha obrigatória e Link { kind: page }", async () => {
    vi.useFakeTimers();
    try {
      const loadPages = vi.fn(async () => pages);
      const onApply = vi.fn<(l: Link) => void>();
      render(
        <LinkDialog
          open
          initial={null}
          text="fale"
          loadPages={loadPages}
          onApply={onApply}
          onClose={() => {}}
        />,
      );
      const dialog = q<HTMLElement>("[role=dialog]");
      changeSelect(q("select", dialog), "page");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(loadPages).toHaveBeenCalledWith("", expect.any(AbortSignal));
      const list = q<HTMLSelectElement>("select[size]", dialog);
      expect([...list.options].map((o) => o.textContent)).toEqual([
        "Contato — /contato (publicada)",
        "RH — /rh (rascunho, somente com login)",
      ]);
      act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
      expect(dialog.textContent).toContain("Escolha uma página.");
      expect(onApply).not.toHaveBeenCalled();
      changeSelect(list, "9");
      act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
      expect(onApply).toHaveBeenCalledWith({ kind: "page", pageId: 9 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("editar: começa no tipo e valor do link e oferece remover", () => {
    const onRemove = vi.fn();
    const onApply = vi.fn();
    render(
      <LinkDialog
        open
        initial={{ kind: "tel", number: "(11) 5555-0000" }}
        text="ligue"
        onApply={onApply}
        onRemove={onRemove}
        onClose={() => {}}
      />,
    );
    const dialog = q<HTMLElement>("[role=dialog]");
    expect(dialog.textContent).toContain("Editar link");
    expect(q<HTMLInputElement>('input[type="tel"]', dialog).value).toBe("(11) 5555-0000");
    typeInto(q('input[type="tel"]', dialog), "abc");
    act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
    expect(dialog.textContent).toContain("Telefone inválido");
    const remove = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Remover link");
    act(() => remove?.click());
    expect(onRemove).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("e-mail vazio pede preenchimento", () => {
    const onApply = vi.fn();
    render(<LinkDialog open initial={null} text="" onApply={onApply} onClose={() => {}} />);
    const dialog = q<HTMLElement>("[role=dialog]");
    changeSelect(q("select", dialog), "email");
    act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
    expect(dialog.textContent).toContain("Preencha este campo.");
    typeInto(q('input[type="email"]', dialog), "pessoa@exemplo.com");
    act(() => q<HTMLFormElement>("form", dialog).requestSubmit());
    expect(onApply).toHaveBeenCalledWith({ kind: "email", address: "pessoa@exemplo.com" });
  });
});
