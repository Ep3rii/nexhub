import { describe, expect, it } from "vitest";
import { unresolveDoc } from "./unresolve.ts";

const IMAGE = { id: 7, src: `/media/site/${"a".repeat(64)}.png`, width: 64, height: 48 };

describe("unresolveDoc", () => {
  it("tira a imagem resolvida das props e do fundo e o slug dos links de página", () => {
    const resolved = {
      format: 1,
      scope: "page",
      types: { Section: 1, Column: 1, Image: 1, Button: 1, Text: 1 },
      nodes: [
        {
          id: "secao0001",
          type: "Section",
          props: { layout: "1" },
          style: { bg: { image: { imageId: 7, fit: "cover", image: IMAGE } } },
          children: [
            {
              id: "coluna001",
              type: "Column",
              props: {},
              children: [
                { id: "imagem001", type: "Image", props: { imageId: 7, alt: "Foto", image: IMAGE } },
                {
                  id: "botao0001",
                  type: "Button",
                  props: { label: "Início", link: { kind: "page", pageId: 1, slug: "inicio", home: true } },
                },
                {
                  id: "texto0001",
                  type: "Text",
                  props: {
                    content: {
                      v: 1,
                      blocks: [
                        {
                          t: "p",
                          c: [
                            {
                              t: "link",
                              link: { kind: "page", pageId: 3, slug: "rh" },
                              c: [{ t: "text", text: "RH" }],
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const before = JSON.parse(JSON.stringify(resolved)) as typeof resolved;
    const out = unresolveDoc(resolved);
    expect(resolved).toEqual(before); // não altera o recebido
    const section = out.nodes[0] as unknown as {
      style: { bg: { image: Record<string, unknown> } };
      children: Array<{ children: Array<{ props: Record<string, unknown> }> }>;
    };
    expect(section.style.bg.image).toEqual({ imageId: 7, fit: "cover" });
    const [image, button, text] = section.children[0]?.children ?? [];
    expect(image?.props).toEqual({ imageId: 7, alt: "Foto" });
    expect(button?.props.link).toEqual({ kind: "page", pageId: 1 });
    expect(JSON.stringify(text?.props)).not.toContain("slug");
    expect(JSON.stringify(text?.props)).toContain('"pageId":3');
  });

  it("mantém o que não foi acrescentado pela resolução", () => {
    const doc = {
      format: 1,
      scope: "page",
      types: { Image: 1 },
      nodes: [
        { id: "imagem001", type: "Image", props: { imageId: null, alt: "", image: "x" } },
        { id: "botao0001", type: "Button", props: { link: { kind: "unavailable" } } },
      ],
    };
    // `image` sem `imageId` numérico ao lado não veio da resolução: a validação decide
    expect(unresolveDoc(doc)).toEqual(doc);
  });

  it("devolve como está o que não é documento de nós", () => {
    const nav = { v: 1, items: [{ id: "a", label: "A", link: { kind: "page", pageId: 1, slug: "a" } }] };
    expect(unresolveDoc(nav)).toBe(nav);
    expect(unresolveDoc(null)).toBeNull();
  });
});
