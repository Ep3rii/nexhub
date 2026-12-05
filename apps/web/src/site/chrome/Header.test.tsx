/**
 * Testes do cabeçalho e do rodapé do site (T050; research R20). O `renderDoc` é simulado aqui:
 * o renderizador tem os próprios testes (`renderDoc.test.tsx`); o que interessa é o marco, o
 * repasse do documento e do contexto, e o lugar do menu e das ações.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const renderDocMock = vi.hoisted(() =>
  vi.fn((doc: unknown, _ctx: unknown) => {
    const scope = (doc as { scope?: string } | null)?.scope ?? "page";
    return <div className={`nx-s-${scope}`}>documento</div>;
  }),
);
vi.mock("../render/renderDoc.tsx", () => ({ renderDoc: renderDocMock }));

const { Header } = await import("./Header.tsx");
const { Footer } = await import("./Footer.tsx");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const hosts: HTMLElement[] = [];

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  roots.push(root);
  hosts.push(host);
  return host;
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  for (const host of hosts.splice(0)) host.remove();
  renderDocMock.mockClear();
});

const ctx = { siteName: "Portal" };

describe("Header", () => {
  it("exibe o documento do cabeçalho dentro do marco banner", () => {
    const doc = { format: 1, scope: "header", nodes: [] };
    const host = mount(<Header doc={doc} ctx={ctx} />);
    const header = host.querySelector("header");
    expect(header?.querySelector(".nx-s-header")?.textContent).toBe("documento");
    expect(renderDocMock).toHaveBeenCalledWith(doc, ctx);
    expect(host.querySelector("[style]")).toBeNull();
  });

  it("põe o menu e as ações dentro do mesmo cabeçalho", () => {
    const host = mount(
      <Header doc={null} ctx={ctx}>
        <nav aria-label="Navegação principal" />
        <button type="button">Sair</button>
      </Header>,
    );
    const header = host.querySelector("header");
    expect(header?.querySelector("nav")).not.toBeNull();
    expect(header?.querySelector("button")?.textContent).toBe("Sair");
  });

  it("sem menu nem ações, não cria a faixa extra", () => {
    const host = mount(<Header doc={null} ctx={ctx} />);
    expect(host.querySelector("header")?.children).toHaveLength(1);
  });
});

describe("Footer", () => {
  it("exibe o documento do rodapé dentro do marco contentinfo", () => {
    const doc = { format: 1, scope: "footer", nodes: [] };
    const host = mount(<Footer doc={doc} ctx={ctx} />);
    expect(host.querySelector("footer .nx-s-footer")?.textContent).toBe("documento");
    expect(renderDocMock).toHaveBeenCalledWith(doc, ctx);
  });
});
