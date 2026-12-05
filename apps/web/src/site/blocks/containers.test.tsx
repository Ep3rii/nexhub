/**
 * Testes dos contêineres públicos `Section`, `Column` e `Grid` (T048; contracts/blocks.md,
 * "Contêineres"; FR-007, FR-010b).
 *
 * Os componentes só põem classes fixas e a variante de largura: grade, `gap`, empilhamento e
 * ordem no celular vêm da folha gerada (`.nx-n-<id>`), e nenhuma classe vem dos dados.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BlockComponentProps } from "../render/registry.ts";
import { Column } from "./Column.tsx";
import { Grid } from "./Grid.tsx";
import { regionLabel, Section } from "./Section.tsx";

const ctx = { siteName: "Portal Interno" };

function html(
  Component: (p: BlockComponentProps) => ReactNode,
  props: Record<string, unknown>,
  children?: ReactNode,
): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <Component id="abcd1234" className="nx-n-abcd1234" props={props} ctx={ctx}>
      {children}
    </Component>,
  );
  return host.firstElementChild as HTMLElement;
}

/** Nenhuma variante de janela (`sm:`, `md:`…) nas classes: só a folha gerada responde à largura. */
const VIEWPORT_VARIANT = /(^|\s)(sm|md|lg|xl|2xl|max-\w+):/;

describe("Section", () => {
  it("contained por padrão, com as colunas como filhas diretas da grade", () => {
    const el = html(Section, { layout: "1-1", width: "contained", gap: "4", stackOn: "mobile" }, [
      <div key="a" className="nx-col" />,
      <div key="b" className="nx-col" />,
    ]);
    expect(el.tagName).toBe("DIV");
    expect(el.classList).toContain("nx-n-abcd1234");
    expect(el.classList).toContain("grid");
    expect(el.classList).toContain("max-w-5xl");
    expect(el.classList).toContain("mx-auto");
    expect(el.querySelectorAll(":scope > .nx-col")).toHaveLength(2);
    expect(el.hasAttribute("style")).toBe(false);
    expect(el.className).not.toMatch(VIEWPORT_VARIANT);
  });

  it("full ocupa a largura total; valor desconhecido vale contained", () => {
    const full = html(Section, { width: "full" });
    expect(full.classList).toContain("w-full");
    expect(full.classList).not.toContain("max-w-5xl");
    const odd = html(Section, { width: "evil injected-class" });
    expect(odd.classList).toContain("max-w-5xl");
    expect(odd.className).not.toContain("evil");
  });

  it("não lê layout, gap, stackOn nem mobileOrder (vêm da folha gerada)", () => {
    const a = html(Section, { layout: "1-1", gap: "4", stackOn: "mobile" });
    const b = html(Section, { layout: "1-2-1", gap: "12", stackOn: "tablet", mobileOrder: [2, 1, 0] });
    expect(a.className).toBe(b.className);
  });

  it("com rótulo vira <section aria-label>; sem rótulo válido, <div>", () => {
    const labeled = html(Section, { label: "Destaques" });
    expect(labeled.tagName).toBe("SECTION");
    expect(labeled.getAttribute("aria-label")).toBe("Destaques");
    for (const label of ["", "   ", "x".repeat(81), 42, null, { t: "x" }]) {
      const el = html(Section, { label });
      expect(el.tagName).toBe("DIV");
      expect(el.hasAttribute("aria-label")).toBe(false);
    }
    expect(html(Section, { label: "x".repeat(80) }).tagName).toBe("SECTION");
  });

  it("regionLabel aceita só texto de 1 a 80 caracteres", () => {
    expect(regionLabel("Notícias")).toBe("Notícias");
    expect(regionLabel(" ")).toBeUndefined();
    expect(regionLabel("a".repeat(81))).toBeUndefined();
    expect(regionLabel(["a"])).toBeUndefined();
  });
});

describe("Column", () => {
  it("leva a classe fixa nx-col (gancho do mobileOrder) e repassa os filhos", () => {
    const el = html(Column, { ignored: "x" }, <p>Olá</p>);
    expect(el.tagName).toBe("DIV");
    expect(el.classList).toContain("nx-n-abcd1234");
    expect(el.classList).toContain("nx-col");
    expect(el.classList).toContain("min-w-0");
    expect(el.textContent).toBe("Olá");
    expect(el.className).not.toContain("ignored");
    expect(el.className).not.toMatch(VIEWPORT_VARIANT);
  });
});

describe("Grid", () => {
  it("é a própria grade, sem ler columns nem gap", () => {
    const a = html(Grid, { columns: { desktop: 4, tablet: 3, mobile: 2 }, gap: "8" }, <p>Item</p>);
    const b = html(Grid, { columns: { desktop: 1, tablet: 1, mobile: 1 }, gap: "0" });
    expect(a.tagName).toBe("DIV");
    expect(a.classList).toContain("grid");
    expect(a.classList).toContain("nx-n-abcd1234");
    expect(a.className).toBe(b.className);
    expect(a.textContent).toBe("Item");
    expect(a.hasAttribute("style")).toBe(false);
    expect(a.className).not.toMatch(VIEWPORT_VARIANT);
  });

  it("com rótulo vira <section aria-label>", () => {
    const el = html(Grid, { label: "Atalhos" });
    expect(el.tagName).toBe("SECTION");
    expect(el.getAttribute("aria-label")).toBe("Atalhos");
    expect(html(Grid, { label: "" }).tagName).toBe("DIV");
  });
});
