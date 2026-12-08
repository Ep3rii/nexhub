import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { buttonByText, fakeFetch, json, me, render } from "../test-utils.tsx";

/** "Pular para o conteúdo" do painel, com o menu ao lado ou acima do conteúdo. */
async function skipToContent(isNarrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: isNarrow && query === "(width < 48rem)" }));
  fakeFetch({ "GET /auth/me": () => json(200, me()) });
  const el = await render("/admin");
  const main = el.querySelector("main") as HTMLElement;
  const scrollIntoView = vi.fn();
  main.scrollIntoView = scrollIntoView;
  act(() => buttonByText("Pular para o conteúdo", el)?.click());
  return { main, scrollIntoView };
}

describe("pular para o conteúdo", () => {
  it("em tela estreita leva o foco e mostra o começo do conteúdo", async () => {
    const { main, scrollIntoView } = await skipToContent(true);
    expect(document.activeElement).toBe(main);
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it("com o menu ao lado só leva o foco", async () => {
    const { main, scrollIntoView } = await skipToContent(false);
    expect(document.activeElement).toBe(main);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
