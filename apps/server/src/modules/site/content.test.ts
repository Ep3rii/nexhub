import { nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { THEME_SEED } from "@nexhub/shared/site/theme";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../core/log/index.ts";
import { createSiteContent, type ResolveDeps } from "./content.ts";

/**
 * T038: partes do `content.ts` que o `site-content.test.ts` (T037) não cobre — contraste com o
 * tema publicado, referências por origem e resolução do documento.
 */

function content(opts: { theme?: typeof THEME_SEED; imageExists?: (id: number) => boolean } = {}) {
  const lines: string[] = [];
  const log = createLogger({ level: "debug", stdout: false, sink: (l) => lines.push(l) });
  return {
    c: createSiteContent({
      log,
      publishedTheme: () => opts.theme ?? THEME_SEED,
      imageExists: opts.imageExists,
    }),
    lines,
  };
}

const text = (s: string, pageId?: number) => ({
  v: 1,
  blocks: [
    {
      t: "p",
      c:
        pageId === undefined
          ? [{ t: "text", text: s }]
          : [{ t: "link", link: { kind: "page", pageId }, c: [{ t: "text", text: s }] }],
    },
  ],
});

/** Página: texto com link interno (página 7), imagem 3 com link para a página 9, seção com fundo 5. */
function pageDoc(textStyle?: Record<string, unknown>) {
  return {
    format: 1,
    scope: "page",
    types: { Text: 1, Image: 1, Section: 1, Column: 1 },
    nodes: [
      {
        id: "txt1a2b3c4d",
        type: "Text",
        props: { content: text("Serviços", 7) },
        ...(textStyle ? { style: textStyle } : {}),
      },
      {
        id: "img1a2b3c4d",
        type: "Image",
        props: {
          imageId: 3,
          alt: "Fachada",
          decorative: false,
          size: "md",
          link: { kind: "page", pageId: 9 },
        },
      },
      {
        id: "sec1a2b3c4d",
        type: "Section",
        props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile" },
        style: {
          bg: {
            image: {
              imageId: 5,
              fit: "cover",
              position: "center",
              overlay: { color: { token: "black" }, opacity: 75 },
            },
          },
        },
        children: [
          {
            id: "col1a2b3c4d",
            type: "Column",
            props: {},
            children: [{ id: "txt2a2b3c4d", type: "Text", props: { content: text("Sobre a foto") } }],
          },
        ],
      },
    ],
  };
}

describe("site/content: contraste com o tema publicado", () => {
  it("o documento de exemplo passa com a semente", async () => {
    const r = await content().c.validateDraft(pageDoc(), { scope: "page" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("cor livre ilegível → contrast_insufficient com a medição", async () => {
    const r = await content().c.validateDraft(pageDoc({ text: { color: { hex: "#dddddd" } } }), {
      scope: "page",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("contrast_insufficient");
    const f = r.fields.find((x) => x.path === "nodes[0]");
    expect(f).toMatchObject({ minimum: 4.5, foreground: "#dddddd", background: "#ffffff" });
    expect(f?.ratio).toBeLessThan(4.5);
    expect(f?.message).toContain(":1");
  });

  it("usa o tema publicado: o mesmo token passa ou falha conforme o tema", async () => {
    const doc = pageDoc({ text: { color: { token: "accent" } } });
    expect((await content().c.validateDraft(doc)).ok).toBe(false); // #22ccee sobre branco
    const dark = { ...THEME_SEED, colors: { ...THEME_SEED.colors, accent: "#1b1d5c" } };
    expect((await content({ theme: dark }).c.validateDraft(doc)).ok).toBe(true);
    // o tema da opção vence o publicado (publicação do tema)
    expect((await content().c.validateDraft(doc, { theme: dark })).ok).toBe(true);
  });

  it("imagem de fundo sem véu com texto por cima → contrast_image_overlay no nó da imagem", async () => {
    const doc = pageDoc() as { nodes: Array<{ style?: { bg: { image: Record<string, unknown> } } }> };
    delete doc.nodes[2]?.style?.bg.image.overlay;
    const r = await content().c.validatePublish(doc, { scope: "page" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("contrast_image_overlay");
    expect(r.fields[0]?.path).toBe("nodes[2]");
  });
});

describe("site/content: imagens inexistentes", () => {
  it("rascunho avisa `image_missing`; publicação recusa com o caminho", async () => {
    const { c } = content({ imageExists: (id) => id !== 5 });
    const draft = await c.validateDraft(pageDoc());
    expect(draft.ok).toBe(true);
    if (draft.ok)
      expect(draft.warnings).toContainEqual(
        expect.objectContaining({ path: "nodes[2]", kind: "image_missing" }),
      );
    const pub = await c.validatePublish(pageDoc());
    expect(pub.ok).toBe(false);
    if (!pub.ok) {
      expect(pub.reason).toBe("content_invalid");
      expect(pub.fields).toContainEqual(
        expect.objectContaining({ path: "nodes[2]", field: "style.bg.image.imageId" }),
      );
    }
  });
});

describe("site/content: referências (site_refs)", () => {
  it("páginas dos links (inclusive no texto formatado) e imagens, inclusive style.bg.image", async () => {
    const { c } = content();
    const r = await c.validateDraft(pageDoc());
    if (!r.ok) throw new Error(JSON.stringify(r));
    const targets = c.refTargets(r.doc);
    expect(targets).toEqual(
      expect.arrayContaining([
        { kind: "page", id: 7 },
        { kind: "page", id: 9 },
        { kind: "image", id: 3 },
        { kind: "image", id: 5 },
      ]),
    );
    expect(targets).toHaveLength(4);
    expect(c.refsFor({ kind: "page_draft", id: 1 }, r.doc)).toEqual({
      source: { kind: "page_draft", id: 1 },
      targets,
    });
  });

  it("menu: só páginas, pela origem global nav", () => {
    const { c } = content();
    const nav = {
      v: 1 as const,
      items: [
        { id: "nav1a2b3c4d", label: "Início", link: { kind: "page" as const, pageId: 1 } },
        {
          id: "nav2a2b3c4d",
          label: "Grupo",
          children: [
            {
              id: "nav3a2b3c4d",
              label: "Ext",
              link: { kind: "url" as const, href: "https://exemplo.gov.br" },
            },
            { id: "nav4a2b3c4d", label: "Pág", link: { kind: "page" as const, pageId: 4 } },
          ],
        },
      ],
    };
    expect(c.refsFor({ kind: "global_draft", key: "nav" }, nav).targets).toEqual([
      { kind: "page", id: 1 },
      { kind: "page", id: 4 },
    ]);
    expect(() => c.refsFor({ kind: "global_draft", key: "header" }, nav)).toThrow();
  });

  it("cabeçalho (global) com logo e fundo de imagem: imagens sem repetição; menu exige NavDoc", () => {
    const { c } = content();
    const header = {
      nodes: [
        {
          id: "sec1a2b3c4d",
          type: "Section" as const,
          props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile" },
          style: { bg: { image: { imageId: 8, fit: "cover", position: "center" } } },
          children: [
            {
              id: "col1a2b3c4d",
              type: "Column" as const,
              props: {},
              children: [
                {
                  id: "logo1a2b3c4",
                  type: "SiteLogo" as const,
                  props: { showName: false, imageId: 8, size: "md", linkHome: true },
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Parameters<typeof c.refTargets>[0];
    expect(c.refsFor({ kind: "global_version", id: 12, key: "header" }, header).targets).toEqual([
      { kind: "image", id: 8 },
    ]);
    expect(() => c.refsFor({ kind: "global_version", id: 12, key: "nav" }, header)).toThrow();
  });
});

describe("site/content: documento resolvido", () => {
  const SHA = "a".repeat(64);
  const deps: ResolveDeps = {
    image: (id) =>
      id === 3 || id === 5 ? { sha256: SHA, ext: id === 3 ? "png" : "webp", width: 800, height: 600 } : null,
    page: (id) =>
      id === 7 ? { slug: "servicos" } : id === 1 ? { slug: "pagina-inicial", home: true } : null,
  };

  it("imagens ganham { id, src, width, height } e links page ganham slug ou unavailable", async () => {
    const { c } = content();
    const r = await c.validateDraft(pageDoc());
    if (!r.ok) throw new Error(JSON.stringify(r));
    const before = JSON.stringify(r.doc);
    const out = c.resolveDoc(r.doc, deps) as unknown as {
      nodes: Array<{ props: Record<string, unknown>; style?: { bg: { image: Record<string, unknown> } } }>;
    };
    expect(JSON.stringify(r.doc)).toBe(before); // não altera o original
    const content0 = out.nodes[0]?.props.content as { blocks: Array<{ c: Array<{ link: unknown }> }> };
    const textLink = content0.blocks[0]?.c[0]?.link;
    expect(textLink).toEqual({ kind: "page", pageId: 7, slug: "servicos" });
    expect(out.nodes[1]?.props.link).toEqual({ kind: "unavailable" });
    expect(out.nodes[1]?.props.image).toEqual({
      id: 3,
      src: `/media/site/${SHA}.png`,
      width: 800,
      height: 600,
    });
    expect(out.nodes[2]?.style?.bg.image.image).toEqual({
      id: 5,
      src: `/media/site/${SHA}.webp`,
      width: 800,
      height: 600,
    });
  });

  it("imagem inexistente ou com src fora do padrão fica sem `image`; home sai marcada", () => {
    const { c } = content();
    const props = nodeRegistry.Button.exampleProps() as Record<string, unknown>;
    const doc = {
      nodes: [
        {
          id: "img1a2b3c4d",
          type: "Image" as const,
          props: { imageId: 3, alt: "x", decorative: false, size: "md" },
        },
        {
          id: "btn1a2b3c4d",
          type: "Button" as const,
          props: { ...props, link: { kind: "page", pageId: 1 } },
        },
      ],
    };
    const bad: ResolveDeps = {
      image: () => ({ sha256: "../x", ext: "svg", width: 1, height: 1 }),
      page: deps.page,
    };
    const out = c.resolveDoc(doc, bad) as unknown as { nodes: Array<{ props: Record<string, unknown> }> };
    expect(out.nodes[0]?.props.image).toBeUndefined();
    expect(out.nodes[1]?.props.link).toEqual({ kind: "page", pageId: 1, slug: "pagina-inicial", home: true });
  });
});

describe("site/content: leitura para exibição", () => {
  it("texto ilegível ou escopo trocado → documento vazio e um aviso sem conteúdo", () => {
    const { c, lines } = content();
    expect(c.readForDisplay("{não é json", { kind: "page", id: 1 }).nodes).toEqual([]);
    expect(
      c.readForDisplay(JSON.stringify(pageDoc()), { kind: "header", id: 2, scope: "header" }).nodes,
    ).toEqual([]);
    const warns = lines.map((l) => JSON.parse(l)).filter((e) => e.level === "warn");
    expect(warns.map((w) => [w.kind, w.id, w.path, w.reason])).toEqual([
      ["page", 1, "", "content_invalid"],
      ["header", 2, "", "content_invalid"],
    ]);
  });

  it("tipo numa versão mais nova é omitido; os demais seguem", () => {
    const { c } = content();
    const doc = pageDoc();
    (doc.types as Record<string, number>).Image = 99;
    const out = c.readForDisplay(JSON.stringify(doc), { kind: "page", id: 3 });
    expect(out.nodes.map((n) => n.id)).toEqual(["txt1a2b3c4d", "sec1a2b3c4d"]);
    expect(out.types.Image).toBeUndefined();
  });

  it("coluna retirada desmonta a seção: a seção inteira sai, o resto segue", () => {
    const { c, lines } = content();
    const doc = pageDoc() as unknown as { nodes: Array<{ children?: Array<{ props: unknown }> }> };
    const col = doc.nodes[2]?.children?.[0];
    if (col) col.props = "x";
    const out = c.readForDisplay(JSON.stringify(doc), { kind: "page", id: 4 });
    expect(out.nodes.map((n) => n.id)).toEqual(["txt1a2b3c4d", "img1a2b3c4d"]);
    const warns = lines.map((l) => JSON.parse(l)).filter((e) => e.level === "warn");
    expect(warns.map((w) => w.path)).toEqual(["nodes[2].children[0]", "nodes[2]"]);
    expect(lines.join("")).not.toContain("Sobre a foto");
  });

  it("a edição recusa tipo mais novo com mensagem", () => {
    const { c } = content();
    const doc = pageDoc();
    (doc.types as Record<string, number>).Image = 99;
    const r = c.readForEdit(JSON.stringify(doc));
    expect(r.ok).toBe(false);
  });
});

describe("site/content: registerBlockValidator", () => {
  it("recusa tipo desconhecido; validador que lança vira content_invalid sem vazar o erro", async () => {
    const { c, lines } = content();
    expect(() => c.registerBlockValidator("Html", () => null)).toThrow();
    c.registerBlockValidator("Image", () => {
      throw new Error("SEGREDO-INTERNO");
    });
    const r = await c.validateDraft(pageDoc());
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("content_invalid");
      expect(r.fields[0]?.path).toBe("nodes[1]");
    }
    expect(lines.join("")).not.toContain("SEGREDO-INTERNO");
  });

  it("aceita lista de campos e validador assíncrono", async () => {
    const { c } = content();
    c.registerBlockValidator("Text", async (_node, info) =>
      info.path === "nodes[0]" ? [{ field: "props.content", message: "Recusado." }] : null,
    );
    const r = await c.validatePublish(pageDoc());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fields).toEqual([{ path: "nodes[0]", field: "props.content", message: "Recusado." }]);
  });
});
