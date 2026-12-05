/**
 * Testes dos blocos folha do site público (T049; contracts/blocks.md, "Blocos", "Link" e
 * "Documento resolvido"; FR-008, FR-008a, FR-009, FR-015, FR-025, FR-026, FR-047).
 *
 * Cada bloco recebe `props` não confiáveis: aqui se confere a marcação acessível exigida pelo
 * contrato e que nada vindo dos dados vira `style`, classe ou HTML.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BlockComponentProps } from "../render/registry.ts";
import { Button } from "./Button.tsx";
import { BrandSymbol } from "./brand-symbol.tsx";
import { FooterContacts } from "./FooterContacts.tsx";
import { Image } from "./Image.tsx";
import { LinkBar } from "./LinkBar.tsx";
import { SiteLogo } from "./SiteLogo.tsx";
import { Table } from "./Table.tsx";
import { Text } from "./Text.tsx";

const ctx = { siteName: "Portal Interno" };
const SRC = `/media/site/${"a".repeat(64)}.png`;
const IMAGE = { id: 7, src: SRC, width: 640, height: 480 };

function render(
  Component: (p: BlockComponentProps) => ReactNode,
  props: Record<string, unknown>,
): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <Component id="abcd1234" className="nx-n-abcd1234" props={props} ctx={ctx} />,
  );
  return host;
}

describe("Text", () => {
  it("exibe o TextDoc como texto escapado, com a classe do nó", () => {
    const host = render(Text, {
      content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "<b>oi</b>", b: true }] }] },
    });
    const root = host.firstElementChild as HTMLElement;
    expect(root.classList.contains("nx-n-abcd1234")).toBe(true);
    expect(host.querySelector("b")).toBeNull();
    expect(host.textContent).toContain("<b>oi</b>");
  });
});

describe("Image", () => {
  it("leva width/height, loading lazy e decoding async", () => {
    const img = render(Image, { image: IMAGE, alt: "Fachada", size: "md" }).querySelector("img");
    expect(img?.getAttribute("src")).toBe(SRC);
    expect(img?.getAttribute("width")).toBe("640");
    expect(img?.getAttribute("height")).toBe("480");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
    expect(img?.getAttribute("alt")).toBe("Fachada");
  });

  it("decorativa gera alt vazio e não ganha link", () => {
    const host = render(Image, {
      image: IMAGE,
      alt: "ignorado",
      decorative: true,
      link: { kind: "url", href: "https://exemplo.com" },
    });
    expect(host.querySelector("img")?.getAttribute("alt")).toBe("");
    expect(host.querySelector("a")).toBeNull();
  });

  it("sem alt (rascunho) não vira link sem nome acessível", () => {
    const host = render(Image, { image: IMAGE, alt: "  ", link: { kind: "page", pageId: 1, slug: "ajuda" } });
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector("img")).not.toBeNull();
  });

  it("com alt e link, a imagem fica dentro do link montado por hrefFor", () => {
    const host = render(Image, {
      image: IMAGE,
      alt: "Fachada",
      link: { kind: "page", pageId: 1, slug: "sobre" },
    });
    expect(host.querySelector("a")?.getAttribute("href")).toBe("#/p/sobre");
    expect(host.querySelector("a img")).not.toBeNull();
  });

  it("legenda vira figcaption", () => {
    const host = render(Image, { image: IMAGE, alt: "Fachada", caption: "Sede" });
    expect(host.querySelector("figure figcaption")?.textContent).toBe("Sede");
  });

  it("src fora do padrão, dimensões inválidas ou imagem ausente omitem o bloco", () => {
    expect(render(Image, { image: { ...IMAGE, src: "https://x.com/a.png" } }).innerHTML).toBe("");
    expect(render(Image, { image: { ...IMAGE, src: `/media/site/${"a".repeat(64)}.svg` } }).innerHTML).toBe(
      "",
    );
    expect(render(Image, { image: { ...IMAGE, width: 0 } }).innerHTML).toBe("");
    expect(render(Image, { image: { ...IMAGE, height: 1.5 } }).innerHTML).toBe("");
    expect(render(Image, { imageId: 7 }).innerHTML).toBe("");
  });
});

describe("Button", () => {
  it("destino unavailable: o botão não é exibido", () => {
    expect(render(Button, { label: "Ir", link: { kind: "unavailable" } }).innerHTML).toBe("");
  });

  it("rótulo vazio: o botão não é exibido", () => {
    expect(render(Button, { label: " ", link: { kind: "page", pageId: 1, slug: "ajuda" } }).innerHTML).toBe(
      "",
    );
  });

  it("link interno vira <a> com a classe do nó e sem nova aba", () => {
    const a = render(Button, { label: "Ir", link: { kind: "page", pageId: 1, slug: "ajuda" } }).querySelector(
      "a",
    );
    expect(a?.getAttribute("href")).toBe("#/p/ajuda");
    expect(a?.classList.contains("nx-n-abcd1234")).toBe(true);
    expect(a?.hasAttribute("target")).toBe(false);
  });

  it("link perigoso não vira link (só o rótulo)", () => {
    const host = render(Button, { label: "Ir", link: { kind: "url", href: "javascript:alert(1)" } });
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).toBe("Ir");
  });

  it("variante fora do conjunto cai na primária", () => {
    const a = render(Button, {
      label: "Ir",
      variant: "x y",
      link: { kind: "tel", number: "123" },
    }).querySelector("a");
    expect(a?.className).toContain("--nx-c-primary");
    expect(a?.className).not.toContain("x y");
  });
});

describe("Table", () => {
  const table = {
    v: 1,
    caption: "Ramais",
    header: ["Setor", "Ramal"],
    rows: [[{ text: "TI" }, { text: "200", link: { kind: "unavailable" } }], [{ text: "RH" }]],
    rowHeaders: true,
  };

  it("região focável rotulada pela caption, com rolagem própria", () => {
    const host = render(Table, { table });
    const region = host.querySelector('[role="region"]') as HTMLElement;
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.className).toContain("overflow-x-auto");
    const captionId = region.getAttribute("aria-labelledby");
    expect(captionId).toMatch(/^nx-t-[A-Za-z0-9_-]+-caption$/);
    expect(host.querySelector(`caption#${captionId}`)?.textContent).toBe("Ramais");
  });

  it("scope col nos cabeçalhos e scope row na primeira coluna com rowHeaders", () => {
    const host = render(Table, { table });
    expect(host.querySelectorAll('thead th[scope="col"]')).toHaveLength(2);
    expect(host.querySelectorAll('tbody th[scope="row"]')).toHaveLength(2);
    // Linha curta é completada com células vazias; link indisponível mostra só o texto.
    expect(host.querySelectorAll("tbody tr")[1]?.children).toHaveLength(2);
    expect(host.querySelector("tbody a")).toBeNull();
    expect(host.textContent).toContain("200");
  });

  it("sem legenda, a região recebe um nome padrão", () => {
    const host = render(Table, { table: { ...table, caption: "" } });
    const region = host.querySelector('[role="region"]');
    expect(region?.getAttribute("aria-label")).toBe("Tabela");
    expect(host.querySelector("caption")).toBeNull();
  });

  it("sem cabeçalho válido o bloco é omitido; colunas acima de 8 são cortadas", () => {
    expect(render(Table, { table: { ...table, header: [] } }).innerHTML).toBe("");
    expect(render(Table, { table: "x" }).innerHTML).toBe("");
    const wide = render(Table, {
      table: { ...table, header: Array.from({ length: 12 }, (_, i) => `c${i}`) },
    });
    expect(wide.querySelectorAll("thead th")).toHaveLength(8);
  });
});

describe("LinkBar", () => {
  it("nav nomeada pelo título em h2; itens indisponíveis somem", () => {
    const host = render(LinkBar, {
      title: "Atalhos",
      items: [
        { label: "Sobre", link: { kind: "page", pageId: 1, slug: "sobre" } },
        { label: "Oculta", link: { kind: "unavailable" } },
        { label: "Site", link: { kind: "url", href: "https://exemplo.com" } },
      ],
    });
    const nav = host.querySelector("nav") as HTMLElement;
    const h2 = host.querySelector("h2") as HTMLElement;
    expect(nav.getAttribute("aria-labelledby")).toBe(h2.id);
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect(host.textContent).not.toContain("Oculta");
    const external = host.querySelector('a[target="_blank"]');
    expect(external?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("sem título, nome padrão; sem itens exibíveis, o bloco some", () => {
    const host = render(LinkBar, { items: [{ label: "A", link: { kind: "email", address: "a@b.co" } }] });
    expect(host.querySelector("nav")?.getAttribute("aria-label")).toBe("Links");
    expect(render(LinkBar, { items: [{ label: "A", link: { kind: "unavailable" } }] }).innerHTML).toBe("");
  });
});

describe("SiteLogo", () => {
  it("sem imageId: símbolo da marca decorativo, nome lido do contexto e link para #/", () => {
    const host = render(SiteLogo, { showName: true, size: "md", linkHome: true });
    const svg = host.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("#/");
    expect(host.textContent).toBe("Portal Interno");
  });

  it("sem nome visível, o símbolo leva o nome do site como rótulo", () => {
    const svg = render(SiteLogo, { showName: false, linkHome: false }).querySelector("svg");
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toBe("Portal Interno");
  });

  it("nome gravado nos dados é ignorado: vale o nome da exibição (FR-026)", () => {
    const host = render(SiteLogo, { siteName: "Antigo", name: "Antigo" });
    expect(host.textContent).not.toContain("Antigo");
  });

  it("com imagem resolvida, o alt é sempre o nome do site", () => {
    const img = render(SiteLogo, { imageId: 7, image: IMAGE, showName: true }).querySelector("img");
    expect(img?.getAttribute("alt")).toBe("Portal Interno");
    expect(img?.getAttribute("width")).toBe("640");
  });
});

describe("FooterContacts", () => {
  it("address com quebras, tel/mailto montados e campos vazios ausentes", () => {
    const host = render(FooterContacts, {
      title: "Contato",
      address: "Rua A, 1\nCentro",
      phones: [
        { label: "Geral", number: "+55 (11) 1234-5678" },
        { label: "Vazio", number: "" },
      ],
      emails: [{ label: "", address: "contato@exemplo.com" }],
      hours: "",
    });
    const address = host.querySelector("address") as HTMLElement;
    expect(address.querySelectorAll("p br")).toHaveLength(1);
    expect(host.querySelector('a[href^="tel:"]')?.getAttribute("href")).toBe("tel:+551112345678");
    expect(host.querySelector('a[href^="mailto:"]')?.getAttribute("href")).toBe("mailto:contato@exemplo.com");
    expect(host.textContent).not.toContain("Vazio");
    expect(host.querySelectorAll("p")).toHaveLength(1);
  });

  it("telefone inválido aparece só como texto; tudo vazio omite o bloco", () => {
    const host = render(FooterContacts, { phones: [{ label: "X", number: "javascript:1" }] });
    expect(host.querySelector("a")).toBeNull();
    expect(render(FooterContacts, { title: "", phones: [], emails: [] }).innerHTML).toBe("");
  });
});

describe("brand-symbol", () => {
  it("SVG sem style, com ids únicos por instância", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <>
        <BrandSymbol />
        <BrandSymbol label="Nexhub" />
      </>,
    );
    expect(host.querySelector("[style]")).toBeNull();
    const ids = [...host.querySelectorAll("[id]")].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(4);
  });
});

describe("nenhum dado vira style ou classe", () => {
  it("props com style/className são ignoradas por todos os blocos", () => {
    const hostile = { style: "color:red", className: "evil", class: "evil" };
    const cases: Array<[(p: BlockComponentProps) => ReactNode, Record<string, unknown>]> = [
      [Image, { ...hostile, image: IMAGE, alt: "a" }],
      [Button, { ...hostile, label: "a", link: { kind: "page", pageId: 1, slug: "ajuda" } }],
      [LinkBar, { ...hostile, items: [{ label: "a", link: { kind: "page", pageId: 1, slug: "ajuda" } }] }],
      [SiteLogo, hostile],
      [FooterContacts, { ...hostile, title: "a" }],
    ];
    for (const [Component, props] of cases) {
      const host = render(Component, props);
      expect(host.innerHTML).not.toBe("");
      expect(host.querySelector("[style]")).toBeNull();
      expect(host.innerHTML).not.toContain("evil");
    }
  });
});
