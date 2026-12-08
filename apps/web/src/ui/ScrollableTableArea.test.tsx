// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollableTableArea } from "./ScrollableTableArea.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// WCAG 2.1.1: uma área que rola precisa ser alcançável pelo teclado; uma que cabe na tela não pode
// virar uma parada de Tab sem função.

let container: HTMLElement;
let root: Root;

function simulateWidths(contentWidth: number, visibleWidth: number): void {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(contentWidth);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(visibleWidth);
}

function renderArea(): HTMLElement {
  act(() => root.render(<ScrollableTableArea label="Departamentos">conteúdo</ScrollableTableArea>));
  return container.firstElementChild as HTMLElement;
}

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("ScrollableTableArea", () => {
  it("recebe foco e nome quando o conteúdo não cabe", () => {
    simulateWidths(600, 300);
    const area = renderArea();
    expect(area.tabIndex).toBe(0);
    expect(area.getAttribute("role")).toBe("region");
    expect(area.getAttribute("aria-label")).toBe("Departamentos");
  });

  it("não vira parada de Tab quando tudo cabe", () => {
    simulateWidths(300, 300);
    const area = renderArea();
    expect(area.hasAttribute("tabindex")).toBe(false);
    expect(area.hasAttribute("role")).toBe(false);
  });

  it("mede de novo quando a janela muda de tamanho", () => {
    simulateWidths(600, 800);
    const area = renderArea();
    simulateWidths(600, 300);
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(area.tabIndex).toBe(0);
  });
});
