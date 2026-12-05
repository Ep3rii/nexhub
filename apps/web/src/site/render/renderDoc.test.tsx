/**
 * Testes do renderizador público (T046; FR-009, FR-047; research R4; contracts/blocks.md,
 * "Regras de exibição", "Link", "Button" e "SiteLogo").
 *
 * Contrato usado aqui (implementado em T047, com os blocos de T048/T049):
 *
 * - `renderDoc(doc: unknown, ctx)` devolve um `ReactNode` com o documento envolvido por um
 *   elemento com a classe `nx-s-<escopo>` (`page`, `header`, `footer`; um documento `section` é
 *   exibido como `page`). O documento vem da rede: nada nele é confiado;
 * - `ctx.siteName`: nome do site (de `/public/site`), usado pelo `SiteLogo` (FR-026);
 * - `ctx.wrapNode?(node, rendered)`: envolve cada nó exibido (o editor põe a moldura de seleção);
 * - `ctx.renderSlot?(parentId, rendered)`: monta a lista de filhos de um contêiner (`Column`,
 *   `Grid`) ou da raiz (`parentId = null`); o editor põe as zonas de soltura;
 * - sem ganchos, o site usa a identidade;
 * - `apps/web/src/site/blocks/brand-symbol.tsx` exporta `BrandSymbol` (SVG em JSX).
 */
import { hrefFor } from "@nexhub/shared/site/link-check";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandSymbol } from "../blocks/brand-symbol.tsx";
import { renderDoc } from "./renderDoc.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Ctx = Parameters<typeof renderDoc>[1];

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

function render(doc: unknown, ctx: Partial<Ctx> = {}): HTMLElement {
  return mount(renderDoc(doc, { siteName: "Portal Interno", ...ctx } as Ctx));
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  for (const host of hosts.splice(0)) host.remove();
});

// Fábricas de documento -----------------------------------------------------------------------

type AnyNode = Record<string, unknown>;

const doc = (nodes: unknown, scope = "page") => ({ format: 1, scope, types: {}, nodes });

const textNode = (id: string, c: unknown[]): AnyNode => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c }] } },
});

const plain = (text: string) => ({ t: "text", text });

const inlineLink = (link: unknown, text: string) => ({ t: "link", link, c: [plain(text)] });

const button = (id: string, label: string, link: unknown): AnyNode => ({
  id,
  type: "Button",
  props: { label, link, variant: "primary" },
});

const column = (id: string, children: unknown): AnyNode => ({ id, type: "Column", props: {}, children });

const section = (id: string, columns: AnyNode[]): AnyNode => ({
  id,
  type: "Section",
  props: { layout: columns.length === 2 ? "1-1" : "1", width: "contained", gap: "4", stackOn: "mobile" },
  children: columns,
});

const grid = (id: string, children: unknown): AnyNode => ({
  id,
  type: "Grid",
  props: { columns: { desktop: 2, tablet: 2, mobile: 1 }, gap: "4" },
  children,
});

const IMG_SRC = `/media/site/${"a".repeat(64)}.png`;

const byClass = (el: ParentNode, id: string) => el.querySelector(`.nx-n-${id}`);

// ---------------------------------------------------------------------------------------------

describe("renderDoc: nós inválidos são ignorados sem quebrar (FR-047)", () => {
  it("tipo desconhecido é ignorado e os vizinhos continuam", () => {
    const el = render(
      doc([
        textNode("aaaa1111", [plain("Antes")]),
        { id: "bbbb2222", type: "Script", props: { src: "https://x.example/a.js" } },
        { id: "cccc3333", type: "__proto__", props: {} },
        { id: "dddd4444", type: "constructor", props: {} },
        textNode("eeee5555", [plain("Depois")]),
      ]),
    );
    expect(el.textContent).toContain("Antes");
    expect(el.textContent).toContain("Depois");
    expect(byClass(el, "bbbb2222")).toBeNull();
    expect(byClass(el, "cccc3333")).toBeNull();
    expect(byClass(el, "dddd4444")).toBeNull();
    expect(el.querySelector("script")).toBeNull();
  });

  it.each([
    ["null", null],
    ["lista", []],
    ["texto", "conteúdo"],
    ["número", 42],
    ["ausente", undefined],
  ])("props que não são objeto (%s) fazem o nó ser ignorado", (_rotulo, props) => {
    const el = render(
      doc([{ id: "aaaa1111", type: "Text", props }, textNode("bbbb2222", [plain("Vizinho")])]),
    );
    expect(byClass(el, "aaaa1111")).toBeNull();
    expect(el.textContent).toContain("Vizinho");
  });

  it.each([
    ["texto", "filhos"],
    ["objeto", { 0: textNode("cccc3333", [plain("Escondido")]) }],
    ["null", null],
    ["número", 3],
  ])("filhos que não são lista (%s) fazem o contêiner ser ignorado", (_rotulo, children) => {
    const el = render(
      doc([
        grid("aaaa1111", children),
        section("dddd4444", [column("eeee5555", children)]),
        textNode("bbbb2222", [plain("Vizinho")]),
      ]),
    );
    expect(byClass(el, "aaaa1111")).toBeNull();
    expect(byClass(el, "eeee5555")).toBeNull();
    expect(el.textContent).not.toContain("Escondido");
    expect(el.textContent).toContain("Vizinho");
  });

  it("nós que não são objeto e tipo inválido dentro de contêiner são ignorados", () => {
    const el = render(
      doc([
        null,
        "texto solto",
        7,
        [],
        section("aaaa1111", [
          column("bbbb2222", [
            { id: "cccc3333", type: "Desconhecido", props: {} },
            null,
            textNode("dddd4444", [plain("Dentro da coluna")]),
          ]),
        ]),
      ]),
    );
    expect(byClass(el, "cccc3333")).toBeNull();
    expect(byClass(el, "dddd4444")?.textContent).toContain("Dentro da coluna");
  });

  it.each([
    ["null", null],
    ["texto", "doc"],
    ["sem nodes", { format: 1, scope: "page", types: {} }],
    ["nodes não é lista", { format: 1, scope: "page", types: {}, nodes: { a: 1 } }],
  ])("documento malformado (%s) não quebra a página", (_rotulo, d) => {
    expect(() => render(d)).not.toThrow();
  });
});

describe("renderDoc: classes, nunca estilo", () => {
  it("cada nó recebe nx-n-<id> e o documento é envolvido por nx-s-<escopo>", () => {
    const el = render(
      doc([
        section("sec1a2b3c4d", [
          column("col1a2b3c4d", [textNode("txt1a2b3c4d", [plain("Um")])]),
          column("col2a2b3c4d", [
            button("btn1a2b3c4d", "Dois", { kind: "url", href: "https://exemplo.gov.br" }),
          ]),
        ]),
        grid("grd1a2b3c4d", [textNode("txt2a2b3c4d", [plain("Três")])]),
      ]),
    );
    const scope = el.querySelector(".nx-s-page");
    expect(scope).not.toBeNull();
    for (const id of [
      "sec1a2b3c4d",
      "col1a2b3c4d",
      "col2a2b3c4d",
      "txt1a2b3c4d",
      "btn1a2b3c4d",
      "grd1a2b3c4d",
      "txt2a2b3c4d",
    ]) {
      const node = byClass(el, id);
      expect(node, id).not.toBeNull();
      expect(scope?.contains(node as Node), id).toBe(true);
    }
    expect(byClass(el, "txt1a2b3c4d")?.textContent).toContain("Um");
  });

  it.each([
    ["page", "page"],
    ["header", "header"],
    ["footer", "footer"],
    ["section", "page"],
  ])("documento %s é envolvido por nx-s-%s", (scope, shown) => {
    const el = render(doc([textNode("aaaa1111", [plain("Oi")])], scope));
    const wrapper = el.querySelector(`.nx-s-${shown}`);
    expect(wrapper).not.toBeNull();
    expect(wrapper?.contains(byClass(el, "aaaa1111") as Node)).toBe(true);
    for (const other of ["page", "header", "footer", "section"].filter((s) => s !== shown)) {
      expect(el.querySelector(`.nx-s-${other}`)).toBeNull();
    }
  });

  it("escopo desconhecido não vira classe", () => {
    const el = render(doc([textNode("aaaa1111", [plain("Oi")])], "x y<script>"));
    for (const node of el.querySelectorAll("*")) {
      for (const cls of node.classList) {
        if (cls.startsWith("nx-s-")) expect(["nx-s-page", "nx-s-header", "nx-s-footer"]).toContain(cls);
        expect(cls).not.toMatch(/[<>]|script/);
      }
    }
    expect(el.querySelector("script")).toBeNull();
  });

  it("id fora do padrão nunca vira classe", () => {
    const bad = ["BAD", "a b", "abc", "x".repeat(17), "aaaa1111 evil", "aaaa-1111", '"><img>'];
    const el = render(doc(bad.map((id) => textNode(id, [plain(`texto ${id.length}`)]))));
    for (const node of el.querySelectorAll("*")) {
      for (const cls of node.classList) {
        if (cls.startsWith("nx-n-")) expect(cls).toMatch(/^nx-n-[a-z0-9]{8,16}$/);
        expect(["evil", "b", "BAD"]).not.toContain(cls);
      }
    }
    expect(el.querySelector("img")).toBeNull();
  });

  it("nenhum atributo style e nenhum HTML vindo dos dados", () => {
    const hostile = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const el = render(
      doc([
        {
          ...textNode("aaaa1111", [plain(hostile), { t: "text", text: "negrito", b: true }]),
          style: { bg: { color: { hex: "#ff0000" } }, padding: { y: "4" } },
        },
        {
          ...button("bbbb2222", hostile, { kind: "url", href: "https://exemplo.gov.br" }),
          style: "color:red",
        },
        {
          id: "cccc3333",
          type: "Table",
          props: {
            table: { v: 1, caption: hostile, header: ["A"], rows: [[{ text: hostile }]], rowHeaders: false },
          },
        },
        {
          id: "dddd4444",
          type: "Text",
          props: { content: { v: 1, blocks: [] }, style: "x", className: "evil" },
        },
      ]),
    );
    expect(el.querySelectorAll("[style]")).toHaveLength(0);
    expect(el.querySelector("script")).toBeNull();
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("[onerror]")).toBeNull();
    expect(el.querySelector(".evil")).toBeNull();
    expect(el.textContent).toContain(hostile);
    expect(el.querySelector("strong")?.textContent).toBe("negrito");
  });
});

describe("renderDoc: links montados por hrefFor (FR-009)", () => {
  const valid = [
    { kind: "url", href: "https://exemplo.gov.br/servicos?x=1" },
    { kind: "email", address: "rh@exemplo.gov.br" },
    { kind: "tel", number: "(61) 3333-4444" },
    { kind: "page", pageId: 2, slug: "contato" },
    { kind: "page", pageId: 1, slug: "inicio", home: true },
  ];

  it.each(valid)("link válido ($kind) recebe exatamente o href de hrefFor", (link) => {
    const el = render(doc([textNode("aaaa1111", [plain("Veja "), inlineLink(link, "aqui")])]));
    const a = el.querySelector("a");
    expect(a).not.toBeNull();
    expect(a?.getAttribute("href")).toBe(hrefFor(link));
    expect(a?.textContent).toContain("aqui");
  });

  it("um href pronto vindo dos dados é ignorado: o renderizador recompõe", () => {
    const link = { kind: "page", pageId: 2, slug: "contato", href: "javascript:alert(1)" };
    const el = render(doc([button("aaaa1111", "Contato", link)]));
    expect(el.querySelector("a")?.getAttribute("href")).toBe("#/p/contato");
  });

  const invalid = [
    { kind: "url", href: "javascript:alert(1)" },
    { kind: "url", href: "JAVASCRIPT:alert(1)" },
    { kind: "url", href: "data:text/html,<b>x</b>" },
    { kind: "url", href: "/relativo" },
    { kind: "url", href: "https://user:pass@exemplo.gov.br" },
    { kind: "email", address: "a@b.com?bcc=x@y.com" },
    { kind: "tel", number: "abc" },
    { kind: "page", pageId: 2 },
    { kind: "page", pageId: 2, slug: "../admin" },
    { kind: "unavailable" },
    { kind: "script", href: "https://exemplo.gov.br" },
    "https://exemplo.gov.br",
    null,
  ];

  it.each(invalid)("link inválido no texto vira só texto (%o)", (link) => {
    const el = render(doc([textNode("aaaa1111", [plain("Veja "), inlineLink(link, "aqui")])]));
    expect(el.querySelector("a")).toBeNull();
    expect(byClass(el, "aaaa1111")?.textContent).toContain("Veja aqui");
  });

  it("célula de tabela com link inválido mostra só o texto", () => {
    const el = render(
      doc([
        {
          id: "aaaa1111",
          type: "Table",
          props: {
            table: {
              v: 1,
              caption: "Ramais",
              header: ["Setor"],
              rows: [
                [{ text: "RH", link: { kind: "url", href: "javascript:alert(1)" } }],
                [{ text: "TI", link: { kind: "unavailable" } }],
              ],
              rowHeaders: false,
            },
          },
        },
      ]),
    );
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("RH");
    expect(el.textContent).toContain("TI");
  });

  it("link externo abre em nova aba com rel seguro e aviso para leitor de tela", () => {
    const el = render(
      doc([textNode("aaaa1111", [inlineLink({ kind: "url", href: "https://exemplo.gov.br" }, "Portal")])]),
    );
    const a = el.querySelector("a") as HTMLAnchorElement;
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    const sr = a.querySelector(".sr-only");
    expect(sr?.textContent?.trim()).toBe("(abre em nova aba)");
    expect(a.textContent).toContain("Portal");
  });

  it("botão com link externo também avisa a nova aba", () => {
    const el = render(doc([button("aaaa1111", "Portal", { kind: "url", href: "https://exemplo.gov.br" })]));
    const a = el.querySelector("a") as HTMLAnchorElement;
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(a.textContent).toContain("(abre em nova aba)");
  });

  it.each([
    { kind: "email", address: "rh@exemplo.gov.br" },
    { kind: "tel", number: "+55 61 3333-4444" },
    { kind: "page", pageId: 2, slug: "contato" },
  ])("$kind não abre nova aba", (link) => {
    const el = render(doc([textNode("aaaa1111", [inlineLink(link, "destino")])]));
    const a = el.querySelector("a") as HTMLAnchorElement;
    expect(a.hasAttribute("target")).toBe(false);
    expect(a.textContent).not.toContain("abre em nova aba");
  });
});

describe("renderDoc: blocos com destino indisponível", () => {
  it("Button com link unavailable não é exibido", () => {
    const el = render(
      doc([
        button("aaaa1111", "Restrito", { kind: "unavailable" }),
        button("bbbb2222", "Visível", { kind: "page", pageId: 3, slug: "visivel" }),
      ]),
    );
    expect(el.textContent).not.toContain("Restrito");
    expect(byClass(el, "aaaa1111")).toBeNull();
    expect(el.querySelectorAll("a")).toHaveLength(1);
    expect(el.querySelector("a")?.getAttribute("href")).toBe("#/p/visivel");
  });

  it("Button com link que não monta não vira link", () => {
    const el = render(doc([button("aaaa1111", "Perigo", { kind: "url", href: "javascript:alert(1)" })]));
    expect(el.querySelector("a")).toBeNull();
    expect(el.querySelector("[href]")).toBeNull();
  });

  it("LinkBar omite os itens com destino indisponível", () => {
    const el = render(
      doc(
        [
          {
            id: "aaaa1111",
            type: "LinkBar",
            props: {
              title: "Acesso rápido",
              items: [
                { label: "RH", link: { kind: "page", pageId: 3, slug: "rh" } },
                { label: "Restrito", link: { kind: "unavailable" } },
                { label: "Suporte", link: { kind: "email", address: "suporte@exemplo.gov.br" } },
              ],
            },
          },
        ],
        "header",
      ),
    );
    const hrefs = [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["#/p/rh", "mailto:suporte@exemplo.gov.br"]);
    expect(el.textContent).not.toContain("Restrito");
  });
});

describe("renderDoc: imagens e logo", () => {
  it("Image com src fora de /media/site/ é omitida", () => {
    const el = render(
      doc([
        {
          id: "aaaa1111",
          type: "Image",
          props: {
            imageId: 1,
            alt: "Fachada",
            decorative: false,
            size: "md",
            image: { id: 1, src: "https://evil.example/x.png", width: 10, height: 10 },
          },
        },
        {
          id: "bbbb2222",
          type: "Image",
          props: {
            imageId: 2,
            alt: "Sede",
            decorative: false,
            size: "md",
            image: { id: 2, src: IMG_SRC, width: 800, height: 600 },
          },
        },
      ]),
    );
    const imgs = el.querySelectorAll("img");
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("src")).toBe(IMG_SRC);
    expect(imgs[0]?.getAttribute("alt")).toBe("Sede");
  });

  it("SiteLogo sem imageId renderiza o símbolo da marca de brand-symbol.tsx", () => {
    const el = render(
      doc(
        [{ id: "aaaa1111", type: "SiteLogo", props: { showName: true, size: "md", linkHome: true } }],
        "header",
      ),
    );
    const logo = byClass(el, "aaaa1111") as HTMLElement;
    expect(logo).not.toBeNull();
    expect(logo.querySelector("img")).toBeNull();
    const svg = logo.querySelector("svg");
    expect(svg).not.toBeNull();
    const reference = mount(<BrandSymbol />).querySelector("svg");
    expect(reference).not.toBeNull();
    // Mesmo desenho (os caminhos do símbolo), independentemente das classes de tamanho e de ids
    // gerados por instância (`useId` para gradientes/título e as referências a eles).
    const perInstance = (attr: string, value: string | null) =>
      attr === "class" || attr === "id" || attr.startsWith("aria-") || /url\(#|^#/.test(value ?? "");
    const shape = (root: Element | null) =>
      [...(root?.querySelectorAll("*") ?? [])].map((n) =>
        [
          n.tagName,
          ...n
            .getAttributeNames()
            .filter((a) => !perInstance(a, n.getAttribute(a)))
            .map((a) => `${a}=${n.getAttribute(a)}`),
        ].join(" "),
      );
    expect(shape(svg).length).toBeGreaterThan(0);
    expect(shape(svg)).toEqual(shape(reference));
    expect(logo.textContent).toContain("Portal Interno");
    expect(logo.querySelector("a")?.getAttribute("href")).toBe("#/");
  });

  it("SiteLogo com imagem usa o nome do site como texto alternativo", () => {
    const el = render(
      doc(
        [
          {
            id: "aaaa1111",
            type: "SiteLogo",
            props: {
              showName: false,
              imageId: 1,
              size: "md",
              linkHome: false,
              image: { id: 1, src: IMG_SRC, width: 64, height: 64 },
            },
          },
        ],
        "header",
      ),
      { siteName: "Intranet Sede" },
    );
    const img = el.querySelector("img");
    expect(img?.getAttribute("alt")).toBe("Intranet Sede");
    expect(el.querySelector("svg")).toBeNull();
    expect(el.querySelector("a")).toBeNull();
  });
});

describe("renderDoc: ganchos wrapNode/renderSlot (editor)", () => {
  const tree = () =>
    doc([
      section("sec1a2b3c4d", [
        column("col1a2b3c4d", [textNode("txt1a2b3c4d", [plain("Um")])]),
        column("col2a2b3c4d", []),
      ]),
      grid("grd1a2b3c4d", [
        textNode("txt2a2b3c4d", [plain("Dois")]),
        { id: "unk1a2b3c4d", type: "Nada", props: {} },
      ]),
    ]);

  it("sem ganchos, o resultado é o mesmo que com a identidade", () => {
    const plainEl = render(tree());
    const identityEl = render(tree(), {
      wrapNode: (_node: unknown, rendered: ReactNode) => rendered,
      renderSlot: (_parentId: string | null, rendered: ReactNode[]) => rendered,
    });
    expect(identityEl.isEqualNode(plainEl)).toBe(true);
  });

  it("wrapNode envolve cada nó exibido e não vê os ignorados", () => {
    const seen: string[] = [];
    const wrapNode = vi.fn((node: { id: string; type: string }, rendered: ReactNode) => {
      seen.push(node.id);
      return (
        <div data-frame={node.id} data-type={node.type}>
          {rendered}
        </div>
      );
    });
    const el = render(tree(), { wrapNode });
    for (const id of ["sec1a2b3c4d", "txt1a2b3c4d", "grd1a2b3c4d", "txt2a2b3c4d"]) {
      expect(seen, id).toContain(id);
      const frame = el.querySelector(`[data-frame="${id}"]`);
      expect(frame, id).not.toBeNull();
      expect(frame?.querySelector(`.nx-n-${id}`), id).not.toBeNull();
    }
    expect(seen).not.toContain("unk1a2b3c4d");
    expect(el.querySelector('[data-frame="txt1a2b3c4d"]')?.textContent).toContain("Um");
  });

  it("renderSlot recebe a raiz e cada contêiner com os filhos exibidos", () => {
    const calls = new Map<string | null, number>();
    const renderSlot = vi.fn((parentId: string | null, rendered: ReactNode[]) => {
      calls.set(parentId, rendered.length);
      return (
        <div data-slot={parentId ?? "root"}>
          {rendered}
          <span data-drop={parentId ?? "root"}>Solte um bloco aqui</span>
        </div>
      );
    });
    const el = render(tree(), { renderSlot });
    expect(calls.get(null)).toBe(2);
    expect(calls.get("col1a2b3c4d")).toBe(1);
    expect(calls.get("col2a2b3c4d")).toBe(0);
    expect(calls.get("grd1a2b3c4d")).toBe(1);
    expect(el.querySelector('[data-drop="col2a2b3c4d"]')).not.toBeNull();
    expect(el.querySelector('[data-slot="grd1a2b3c4d"]')?.textContent).toContain("Dois");
    expect(el.querySelector('[data-slot="root"]')?.closest(".nx-s-page")).not.toBeNull();
  });
});
