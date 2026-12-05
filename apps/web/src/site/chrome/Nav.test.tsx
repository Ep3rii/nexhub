/**
 * Testes do menu do site (T050; research R20; contracts/blocks.md, "Menu"; FR-024, FR-042).
 *
 * Padrão "disclosure": botões `aria-expanded` com `aria-controls`, botão "Menu" para o contêiner
 * estreito, Esc fecha e devolve o foco, sem `role="menu"`; itens não confiáveis são ignorados.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Nav, navItemsOf } from "./Nav.tsx";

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
});

const page = (id: string, label: string, slug: string, home = false) => ({
  id,
  label,
  link: { kind: "page", pageId: 1, slug, ...(home ? { home: true } : {}) },
});
const url = (id: string, label: string, href: string) => ({ id, label, link: { kind: "url", href } });

const items = [
  page("inicio0001", "Início", "inicio", true),
  {
    id: "grupo00001",
    label: "Institucional",
    children: [page("sobre00001", "Sobre", "sobre"), url("externo001", "Portal", "https://exemplo.org/")],
  },
  page("contato001", "Contato", "contato"),
];

const press = (el: Element, key: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
const click = (el: Element) =>
  act(() => {
    (el as HTMLElement).click();
  });

function menuButton(host: HTMLElement): HTMLButtonElement {
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent === "Menu");
  if (!b) throw new Error("sem botão Menu");
  return b;
}
function groupButton(host: HTMLElement, label: string): HTMLButtonElement {
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent === label);
  if (!b) throw new Error(`sem botão ${label}`);
  return b;
}
const controlled = (host: HTMLElement, button: HTMLElement) => {
  const id = button.getAttribute("aria-controls");
  const el = id ? host.ownerDocument.getElementById(id) : null;
  if (!el) throw new Error("aria-controls sem alvo");
  return el;
};

describe("Nav — estrutura", () => {
  it("é um marco nav rotulado, sem role=menu, com os links recompostos", () => {
    const host = mount(<Nav items={items} />);
    const nav = host.querySelector("nav");
    expect(nav?.getAttribute("aria-label")).toBe("Navegação principal");
    expect(host.querySelector("[role=menu],[role=menuitem],[role=menubar]")).toBeNull();
    const hrefs = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["#/", "#/p/sobre", "https://exemplo.org/", "#/p/contato"]);
  });

  it("link externo abre em nova aba com rel seguro e aviso para leitores de tela", () => {
    const host = mount(<Nav items={items} />);
    const a = [...host.querySelectorAll("a")].find((x) => x.getAttribute("href")?.startsWith("https:"));
    expect(a?.getAttribute("target")).toBe("_blank");
    expect(a?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(a?.textContent).toContain("(abre em nova aba)");
  });

  it("marca a página atual com aria-current", () => {
    const host = mount(<Nav items={items} currentHref="#/p/contato" />);
    const current = host.querySelectorAll("[aria-current=page]");
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toBe("Contato");
  });

  it("sem itens exibíveis, não exibe nada", () => {
    expect(mount(<Nav items={[]} />).innerHTML).toBe("");
    expect(mount(<Nav items={null} />).innerHTML).toBe("");
    expect(mount(<Nav items={"x"} />).innerHTML).toBe("");
  });

  it("usa só variantes de contêiner (sem variantes de janela)", () => {
    const host = mount(<Nav items={items} />);
    const classes = [...host.querySelectorAll("[class]")].flatMap((el) =>
      (el.getAttribute("class") ?? "").split(/\s+/),
    );
    expect(classes.some((c) => c.startsWith("@5xl/nx:"))).toBe(true);
    expect(classes.filter((c) => /^(?:max-|min-)?(?:sm|md|lg|xl|2xl):/.test(c))).toEqual([]);
    expect(host.querySelector("[style]")).toBeNull();
  });
});

describe("Nav — dados não confiáveis", () => {
  it("ignora itens malformados, links inseguros e grupos que ficam vazios", () => {
    const list = navItemsOf([
      null,
      "texto",
      { id: "CURTO", label: "Id inválido", link: { kind: "url", href: "https://a.org/" } },
      { id: "semrotulo1", label: "  ", link: { kind: "url", href: "https://a.org/" } },
      url("js00000001", "Perigoso", "javascript:alert(1)"),
      { id: "semslug001", label: "Sem slug", link: { kind: "page", pageId: 3 } },
      { id: "indispo001", label: "Indisponível", link: { kind: "unavailable" } },
      { id: "grupovazio", label: "Vazio", children: [url("js00000002", "x", "javascript:void 0")] },
      {
        id: "pronto0001",
        label: "Href pronto",
        link: { kind: "url", href: "https://ok.org/", x: 1 },
        href: "javascript:1",
      },
      page("valido0001", "Válido", "valido"),
      page("valido0001", "Repetido", "repetido"),
    ]);
    expect(list.map((i) => i.label)).toEqual(["Href pronto", "Válido"]);
  });

  it("limita o rótulo a 60 caracteres", () => {
    const [item] = navItemsOf([page("longo00001", "a".repeat(200), "longo")]);
    expect(item?.label).toHaveLength(60);
  });
});

describe("Nav — contêiner estreito (botão Menu)", () => {
  it("o botão Menu controla a lista e alterna aria-expanded", () => {
    const host = mount(<Nav items={items} />);
    const button = menuButton(host);
    const list = controlled(host, button);
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(list.className.split(/\s+/)).toContain("hidden");
    click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(list.className.split(/\s+/)).not.toContain("hidden");
    // Na largura de computador a lista aparece sempre, pela variante de contêiner.
    expect(list.className).toContain("@5xl/nx:flex");
    expect(button.className).toContain("@5xl/nx:hidden");
    click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("Esc fecha o menu e devolve o foco ao botão Menu", () => {
    const host = mount(<Nav items={items} />);
    const button = menuButton(host);
    click(button);
    const link = host.querySelector<HTMLAnchorElement>("a[href='#/p/contato']");
    act(() => link?.focus());
    press(link as Element, "Escape");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it("seguir um link fecha o menu", () => {
    const host = mount(<Nav items={items} />);
    const button = menuButton(host);
    click(button);
    const link = host.querySelector<HTMLAnchorElement>("a[href='#/p/contato']");
    link?.addEventListener("click", (e) => e.preventDefault());
    click(link as Element);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("Nav — grupos (disclosure)", () => {
  it("o botão do grupo abre e fecha a sublista com aria-expanded", () => {
    const host = mount(<Nav items={items} />);
    const button = groupButton(host, "Institucional");
    const sub = controlled(host, button);
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(sub.hidden).toBe(true);
    click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(sub.hidden).toBe(false);
    click(button);
    expect(sub.hidden).toBe(true);
  });

  it("só um grupo fica aberto por vez", () => {
    const two = [
      ...items,
      { id: "grupo00002", label: "Serviços", children: [page("servico001", "RH", "rh")] },
    ];
    const host = mount(<Nav items={two} />);
    const a = groupButton(host, "Institucional");
    const b = groupButton(host, "Serviços");
    click(a);
    click(b);
    expect(a.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-expanded")).toBe("true");
  });

  it("Esc fecha o grupo, devolve o foco ao botão dele e só depois fecha o menu", () => {
    const host = mount(<Nav items={items} />);
    const menu = menuButton(host);
    const group = groupButton(host, "Institucional");
    click(menu);
    click(group);
    const sub = controlled(host, group);
    const link = sub.querySelector("a") as HTMLAnchorElement;
    act(() => link.focus());
    press(link, "Escape");
    expect(sub.hidden).toBe(true);
    expect(document.activeElement).toBe(group);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    press(group, "Escape");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menu);
  });

  it("Esc sem nada aberto não é consumido", () => {
    const host = mount(<Nav items={items} />);
    const group = groupButton(host, "Institucional");
    const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      group.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
  });

  it("clique fora fecha o grupo aberto", () => {
    const host = mount(<Nav items={items} />);
    const group = groupButton(host, "Institucional");
    click(group);
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(group.getAttribute("aria-expanded")).toBe("false");
  });

  it("o foco sair do menu fecha o grupo", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const host = mount(<Nav items={items} />);
      const group = groupButton(host, "Institucional");
      click(group);
      act(() => group.focus());
      act(() => outside.focus());
      expect(group.getAttribute("aria-expanded")).toBe("false");
    } finally {
      outside.remove();
    }
  });

  it("o grupo com a página atual fica destacado", () => {
    const host = mount(<Nav items={items} currentHref="#/p/sobre" />);
    expect(groupButton(host, "Institucional").className).toContain("font-semibold");
  });
});
