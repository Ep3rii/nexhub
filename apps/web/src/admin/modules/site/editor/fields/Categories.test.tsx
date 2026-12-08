/**
 * Campo do bloco Diretório (T133, FR-028): tipos e categorias no mesmo comando, categorias excluídas
 * visíveis e retiráveis, e perfil sem `directory.entries: view` sem nenhuma busca.
 */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { directoryBlock } from "../blocks/directory.tsx";
import { FieldList, merge } from "./FieldRenderer.tsx";
import { type FieldServices, FieldServicesProvider } from "./services.tsx";
import { FIELD_OK } from "./types.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const never = () => new Promise<never>(() => {});
const base: FieldServices = {
  pageOptions: async () => [],
  listImages: never,
  getImage: never,
  uploadImage: never,
};
const CATEGORIES = [
  { id: 1, kind: "department" as const, name: "Secretarias" },
  { id: 2, kind: "system" as const, name: "Atendimento" },
];
const withCategories = () => ({ ...base, directoryCategories: vi.fn(async () => CATEGORIES) });

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

type Props = Record<string, unknown>;

function Harness({
  services,
  initial,
  onPatch,
}: {
  services: FieldServices;
  initial: Props;
  onPatch: (patch: Props) => void;
}) {
  const [props, setProps] = useState(initial);
  return (
    <FieldServicesProvider services={services}>
      <FieldList
        fields={directoryBlock.fields}
        props={props}
        onPatch={(patch) => {
          onPatch(patch);
          setProps((p) => merge(p, patch));
          return FIELD_OK;
        }}
      />
    </FieldServicesProvider>
  );
}

async function mount(services: FieldServices, kinds: string[], categoryIds: number[]) {
  const onPatch = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () =>
    root.render(<Harness services={services} initial={{ kinds, categoryIds }} onPatch={onPatch} />),
  );
  return { host, onPatch };
}

const box = (host: HTMLElement, name: string) => {
  const label = [...host.querySelectorAll("label")].find((l) => l.textContent === name);
  return host.querySelector<HTMLButtonElement>(`[id="${label?.htmlFor}"]`);
};
const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === name || b.textContent === name,
  );
const choose = (host: HTMLElement, value: string) =>
  act(() => {
    const select = host.querySelector("select") as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

describe("campo de categorias do Diretório", () => {
  it("marca e desmarca; avisa quando um dos tipos ficaria sem itens", async () => {
    const { host, onPatch } = await mount(withCategories(), ["department", "system"], []);
    expect(host.textContent).toContain("O bloco mostra todas as categorias.");
    act(() => box(host, "Secretarias")?.click());
    expect(onPatch).toHaveBeenLastCalledWith({ categoryIds: [1] });
    expect(host.textContent).toContain("Itens sem categoria ficam de fora.");
    expect(host.textContent).toContain("Nenhum sistema vai aparecer");
    act(() => box(host, "Atendimento")?.click());
    expect(onPatch).toHaveBeenLastCalledWith({ categoryIds: [1, 2] });
    expect(host.textContent).not.toContain("vai aparecer");
    act(() => button(host, "Mostrar todas as categorias")?.click());
    expect(onPatch).toHaveBeenLastCalledWith({ categoryIds: [] });
  });

  it("trocar o tipo retira as categorias do outro tipo no mesmo comando", async () => {
    const { host, onPatch } = await mount(withCategories(), ["department", "system"], [1, 2]);
    choose(host, "system");
    expect(onPatch).toHaveBeenLastCalledWith({ kinds: ["system"], categoryIds: [2] });
    expect(host.textContent).toContain("foram retiradas");
    expect(box(host, "Secretarias")).toBeNull();
    choose(host, "department");
    expect(onPatch).toHaveBeenLastCalledWith({ kinds: ["department"], categoryIds: [] });
    expect(host.textContent).toContain("O bloco mostra todas.");
  });

  it("categoria excluída aparece e pode ser retirada, sem mexer nas outras", async () => {
    const { host, onPatch } = await mount(withCategories(), ["department"], [1, 9]);
    expect(host.textContent).toContain("Categoria nº 9 (excluída)");
    expect(host.textContent).toContain("a página não pode ser salva");
    act(() => button(host, "Retirar Categoria nº 9 (excluída)")?.click());
    expect(onPatch).toHaveBeenLastCalledWith({ categoryIds: [1] });
    // o botão sumiu: o foco fica no grupo
    expect(document.activeElement?.tagName).toBe("FIELDSET");
    expect(host.textContent).not.toContain("excluída");
  });

  it("perfil sem o diretório: explica, deixa retirar e a troca de tipo não deixa categoria errada", async () => {
    const { host, onPatch } = await mount(base, ["department"], [1, 9]);
    expect(host.textContent).toContain("Seu perfil não pode ver o diretório");
    expect(host.textContent).not.toContain("excluída");
    act(() => button(host, "Retirar Categoria nº 9")?.click());
    expect(onPatch).toHaveBeenLastCalledWith({ categoryIds: [1] });
    choose(host, "system");
    expect(onPatch).toHaveBeenLastCalledWith({ kinds: ["system"], categoryIds: [] });
  });

  it("enquanto a lista carrega, o tipo não muda: a troca retiraria as categorias escolhidas", async () => {
    let answer: (items: typeof CATEGORIES) => void = () => {};
    const directoryCategories = () =>
      new Promise<typeof CATEGORIES>((resolve) => {
        answer = resolve;
      });
    const { host, onPatch } = await mount({ ...base, directoryCategories }, ["department", "system"], [1, 2]);
    expect(host.querySelector("select")?.disabled).toBe(true);
    await act(async () => answer(CATEGORIES));
    expect(host.querySelector("select")?.disabled).toBe(false);
    choose(host, "system");
    expect(onPatch).toHaveBeenLastCalledWith({ kinds: ["system"], categoryIds: [2] });
  });

  it("falha ao carregar: avisa e tenta de novo", async () => {
    const directoryCategories = vi
      .fn<NonNullable<FieldServices["directoryCategories"]>>()
      .mockRejectedValueOnce(new Error("falhou"))
      .mockResolvedValue(CATEGORIES);
    const { host } = await mount({ ...base, directoryCategories }, ["department"], [1]);
    expect(host.textContent).toContain("Não foi possível carregar as categorias.");
    await act(async () => button(host, "Tentar de novo")?.click());
    expect(box(host, "Secretarias")?.getAttribute("aria-checked")).toBe("true");
  });
});
