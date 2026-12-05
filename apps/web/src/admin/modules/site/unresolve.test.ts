import { describe, expect, it } from "vitest";
import { keepResolvedImage, unresolve } from "./unresolve.ts";

// Documento resolvido de volta ao formato gravado (contracts/blocks.md, "Documento resolvido").

const SRC = `/media/site/${"b".repeat(64)}.webp`;
const resolved = { id: 3, src: SRC, width: 10, height: 10 };

describe("unresolve", () => {
  it("tira `image` ao lado de `imageId` e `slug`/`home` dos links de página, sem mudar o original", () => {
    const doc = {
      nodes: [
        {
          id: "a1b2c3d4",
          type: "Button",
          props: { label: "Ir", link: { kind: "page", pageId: 4, slug: "servicos", home: false } },
          style: { bg: { image: { imageId: 3, fit: "cover", position: "center", image: resolved } } },
        },
        { id: "e5f6g7h8", type: "Image", props: { imageId: 3, alt: "x", image: resolved } },
      ],
    };
    const copy = structuredClone(doc);
    expect(unresolve(doc)).toEqual({
      nodes: [
        {
          id: "a1b2c3d4",
          type: "Button",
          props: { label: "Ir", link: { kind: "page", pageId: 4 } },
          style: { bg: { image: { imageId: 3, fit: "cover", position: "center" } } },
        },
        { id: "e5f6g7h8", type: "Image", props: { imageId: 3, alt: "x" } },
      ],
    });
    expect(doc).toEqual(copy);
  });

  it("mantém `image` e `slug` que não são dados resolvidos", () => {
    const value = { image: "foto", link: { kind: "url", href: "https://exemplo.gov.br", slug: "x" } };
    expect(unresolve(value)).toEqual(value);
  });
});

describe("keepResolvedImage", () => {
  it("devolve a imagem resolvida quando o id continua o mesmo", () => {
    expect(keepResolvedImage({ imageId: 3, image: resolved }, { imageId: 3, alt: "y" })).toEqual({
      imageId: 3,
      alt: "y",
      image: resolved,
    });
    const style = { bg: { image: { imageId: 3, fit: "cover", image: resolved } } };
    expect(
      keepResolvedImage(style, { bg: { image: { imageId: 3, fit: "contain" } } }, ["bg", "image"]),
    ).toEqual({ bg: { image: { imageId: 3, fit: "contain", image: resolved } } });
  });

  it("não devolve quando a imagem mudou ou não havia imagem resolvida", () => {
    expect(keepResolvedImage({ imageId: 3, image: resolved }, { imageId: 9 })).toEqual({ imageId: 9 });
    expect(keepResolvedImage({ imageId: 3 }, { imageId: 3 })).toEqual({ imageId: 3 });
    expect(
      keepResolvedImage({ bg: { image: { imageId: 3, image: resolved } } }, { bg: {} }, ["bg", "image"]),
    ).toEqual({ bg: {} });
  });
});
