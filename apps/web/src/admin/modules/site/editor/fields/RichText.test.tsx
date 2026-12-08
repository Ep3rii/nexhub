/**
 * Link para página dentro do bloco Texto, pelo campo do editor (não só pelo diálogo): as páginas
 * vêm do mesmo serviço do campo de link, um perfil sem `site.pages` não faz nenhuma busca, e o link
 * para uma página indisponível fica como está até a pessoa trocá-lo.
 */
import type { Link } from "@nexhub/shared/site/link";
import type { TextDoc } from "@nexhub/shared/site/richtext";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PageOption } from "../../api.ts";
import { textBlock } from "../blocks/text.tsx";
import { FieldList } from "./FieldRenderer.tsx";
import { type FieldServices, FieldServicesProvider } from "./services.tsx";
import { FIELD_OK } from "./types.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// o jsdom não tem geometria; o ProseMirror mede a seleção para rolar até ela
beforeAll(() => {
  const empty = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getClientRects ??= empty;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const PAGES: PageOption[] = [
  { id: 7, title: "Contato", slug: "contato", status: "published", loginOnly: false },
];

const plain: TextDoc = { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "fale" }] }] };
const linked = (link: Link): TextDoc => ({
  v: 1,
  blocks: [{ t: "p", c: [{ t: "link", link, c: [{ t: "text", text: "fale" }] }] }],
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

/** Campos do bloco Texto, como a aba "Conteúdo" os monta, com o foco no texto. */
function openBlock(content: TextDoc, over: Partial<FieldServices> = {}) {
  const never = () => new Promise<never>(() => {});
  const pageOptions = vi.fn(async () => PAGES);
  const services: FieldServices = {
    pageOptions,
    listImages: never,
    getImage: never,
    uploadImage: never,
    ...over,
  };
  const onPatch = vi.fn(() => FIELD_OK);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(
      <FieldServicesProvider services={services}>
        <FieldList fields={textBlock.fields} props={{ content }} onPatch={onPatch} />
      </FieldServicesProvider>,
    ),
  );
  const selectAll = content === plain;
  const box = host.querySelector<HTMLElement>("[role=textbox]") as HTMLElement;
  act(() => box.focus());
  // texto já com link: o cursor no início já está dentro dele
  if (selectAll)
    act(() => {
      box.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
  return { host, pageOptions, onPatch };
}

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

async function openDialog(host: HTMLElement, button: string): Promise<HTMLElement> {
  act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${button}"]`)?.click());
  await wait(300); // espera da busca de páginas (250 ms)
  return document.body.querySelector("[role=dialog]") as HTMLElement;
}

function choose(select: HTMLSelectElement | null, value: string) {
  if (!select) throw new Error("seleção não encontrada");
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const kindSelect = (dialog: HTMLElement) => dialog.querySelector<HTMLSelectElement>("select:not([size])");
const pageSelect = (dialog: HTMLElement) => dialog.querySelector<HTMLSelectElement>("select[size]");
const applyButton = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Aplicar") as HTMLButtonElement;

/** Aplica o diálogo e sai do campo (é ao sair que a alteração chega ao modelo). */
async function applyAndLeave(dialog: HTMLElement) {
  act(() => dialog.querySelector("form")?.requestSubmit());
  expect(document.body.querySelector("[role=dialog]")).toBeNull();
  await wait(20);
  const outside = document.createElement("button");
  document.body.append(outside);
  act(() => outside.focus());
}

describe("link para página no bloco Texto", () => {
  it("oferece as páginas do site e grava o link escolhido", async () => {
    const { host, pageOptions, onPatch } = openBlock(plain);
    const dialog = await openDialog(host, "Inserir link");
    choose(kindSelect(dialog), "page");
    await wait(300);
    expect(pageOptions).toHaveBeenCalledWith("", expect.any(AbortSignal));
    // nada marcado antes da escolha: clicar numa opção já marcada não a escolheria
    expect(pageSelect(dialog)?.selectedIndex).toBe(-1);
    choose(pageSelect(dialog), "7");
    await applyAndLeave(dialog);
    expect(onPatch).toHaveBeenCalledExactlyOnceWith({ content: linked({ kind: "page", pageId: 7 }) });
  });

  it("trocar o tipo não tira o foco da lista de tipos", async () => {
    const { host } = openBlock(plain);
    const dialog = await openDialog(host, "Inserir link");
    expect(document.activeElement?.getAttribute("type")).toBe("url");
    act(() => kindSelect(dialog)?.focus());
    for (const kind of ["email", "tel", "page"]) {
      choose(kindSelect(dialog), kind);
      expect(document.activeElement).toBe(kindSelect(dialog));
    }
  });

  it("link para página indisponível: aplicar sem trocar mantém; escolher outra troca", async () => {
    const { host, onPatch } = openBlock(linked({ kind: "page", pageId: 99 }));
    let dialog = await openDialog(host, "Editar link");
    expect(kindSelect(dialog)?.value).toBe("page");
    expect(pageSelect(dialog)?.value).toBe("99");
    expect(dialog.textContent).toContain("Página atual do link (nº 99)");
    await applyAndLeave(dialog);
    expect(onPatch).not.toHaveBeenCalled();

    act(() => host.querySelector<HTMLElement>("[role=textbox]")?.focus());
    dialog = await openDialog(host, "Editar link");
    choose(pageSelect(dialog), "7");
    await applyAndLeave(dialog);
    expect(onPatch).toHaveBeenCalledExactlyOnceWith({ content: linked({ kind: "page", pageId: 7 }) });
  });

  it("perfil sem site.pages: nenhuma busca, explicação, e o link atual fica", async () => {
    const { host, pageOptions, onPatch } = openBlock(linked({ kind: "page", pageId: 99 }), {
      pagesDenied: true,
    });
    const dialog = await openDialog(host, "Editar link");
    expect(dialog.textContent).toContain("Página nº 99");
    expect(dialog.textContent).toContain("Seu perfil não pode ver as páginas do site");
    expect(pageSelect(dialog)).toBeNull();
    await applyAndLeave(dialog);
    expect(pageOptions).not.toHaveBeenCalled();
    expect(onPatch).not.toHaveBeenCalled();
  });

  it("perfil sem site.pages num link novo: explica e não deixa aplicar sem página", async () => {
    const { host, pageOptions } = openBlock(plain, { pagesDenied: true });
    const dialog = await openDialog(host, "Inserir link");
    choose(kindSelect(dialog), "page");
    await wait(300);
    expect(dialog.textContent).toContain("Seu perfil não pode ver as páginas do site");
    expect(applyButton(dialog).disabled).toBe(true);
    choose(kindSelect(dialog), "url");
    expect(applyButton(dialog).disabled).toBe(false);
    expect(pageOptions).not.toHaveBeenCalled();
  });
});
