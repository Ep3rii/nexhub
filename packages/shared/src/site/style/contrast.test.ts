import { describe, expect, it } from "vitest";
import {
  bestOn,
  checkDocContrast,
  compositeOver,
  contrastRatio,
  contrastReason,
  contrastReport,
  minimumFor,
  type Palette,
  passes,
  relativeLuminance,
} from "./contrast.ts";

// T021: contraste WCAG 2.x, cores efetivas, véu e verificação da árvore (D2; research R24).

const palette: Palette = {
  primary: "#3a3fb8",
  secondary: "#1b1d5c",
  accent: "#22ccee",
  surface: "#ffffff",
  "surface-alt": "#f4f6fb",
  text: "#141634",
  white: "#ffffff",
  black: "#000000",
};

let seq = 0;
const nid = () => `c${String(++seq).padStart(9, "0")}`;
const text = (style?: Record<string, unknown>) => ({
  id: nid(),
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "Olá" }] }] } },
  ...(style ? { style } : {}),
});
const sectionOf = (children: unknown[], style?: Record<string, unknown>) => ({
  id: nid(),
  type: "Section",
  props: { layout: "1", width: "contained", gap: "4" },
  ...(style ? { style } : {}),
  children: [{ id: nid(), type: "Column", props: {}, children }],
});

describe("fórmula da WCAG 2.x", () => {
  it("vetores conhecidos", () => {
    expect(relativeLuminance([255, 255, 255])).toBe(1);
    expect(relativeLuminance([0, 0, 0])).toBe(0);
    expect(contrastRatio("#000000", "#ffffff")).toBe(21);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.478, 3);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.542, 3);
    expect(contrastRatio("#ffffff", "#767676")).toBe(contrastRatio("#767676", "#ffffff"));
    // linearização: abaixo e acima de 0,04045
    expect(relativeLuminance([10, 10, 10])).toBeCloseTo(10 / 255 / 12.92, 10);
  });

  it("sem arredondar: 4,499 falha, 4,5 passa; texto grande 3:1", () => {
    expect(passes(4.499, 4.5)).toBe(false);
    expect(passes(4.4999999, 4.5)).toBe(false);
    expect(passes(4.5, 4.5)).toBe(true);
    expect(passes(contrastRatio("#777777", "#ffffff"), 4.5)).toBe(false);
    expect(minimumFor("base")).toBe(4.5);
    expect(minimumFor("lg")).toBe(4.5);
    expect(minimumFor("xl")).toBe(3);
    expect(minimumFor("3xl")).toBe(3);
  });

  it("cor sobre automática passa sempre (≥ 4,58:1)", () => {
    for (const hex of ["#777777", "#767676", "#3a3fb8", "#22ccee", "#ffff00", "#808080", "#123456"]) {
      expect(contrastRatio(bestOn(hex), hex)).toBeGreaterThanOrEqual(4.58);
    }
    expect(bestOn("#ffffff")).toBe("#000000");
    expect(bestOn("#000000")).toBe("#ffffff");
  });

  it("véu composto: a·C + (1−a)·P", () => {
    expect(compositeOver([0, 0, 0], 0.6, [255, 255, 255])).toEqual([102, 102, 102]);
    expect(compositeOver([255, 0, 0], 0.75, [0, 0, 0])).toEqual([191.25, 0, 0]);
  });
});

describe("verificação da árvore", () => {
  it("texto padrão do tema sobre `surface` passa", () => {
    expect(checkDocContrast({ nodes: [text()] }, palette)).toEqual([]);
  });

  it("cor explícita insuficiente: caminho, razão, mínimo e cores", () => {
    const d = { nodes: [text(), sectionOf([text({ text: { color: { hex: "#777777" } } })])] };
    expect(checkDocContrast(d, palette)).toEqual([
      {
        path: "nodes[1].children[0].children[0]",
        reason: "contrast_insufficient",
        ratio: 4.47,
        minimum: 4.5,
        foreground: "#777777",
        background: "#ffffff",
      },
    ]);
  });

  it("texto grande aceita 3:1 (tamanho herdado do ancestral)", () => {
    const grey = { color: { hex: "#777777" } };
    expect(checkDocContrast({ nodes: [text({ text: { ...grey, size: "xl" } })] }, palette)).toEqual([]);
    expect(
      checkDocContrast({ nodes: [sectionOf([text({ text: grey })], { text: { size: "2xl" } })] }, palette),
    ).toEqual([]);
    expect(checkDocContrast({ nodes: [text({ text: { ...grey, size: "lg" } })] }, palette)).toHaveLength(1);
  });

  it("fundo herdado do ancestral e cor automática `on-<token>`", () => {
    // seção com fundo `secondary` (escuro): o texto sem cor usa on-secondary (branco) e passa
    expect(
      checkDocContrast({ nodes: [sectionOf([text()], { bg: { color: { token: "secondary" } } })] }, palette),
    ).toEqual([]);
    // cor explícita do ancestral é herdada, mesmo sob um fundo próprio do filho
    const d = {
      nodes: [
        sectionOf([text({ bg: { color: { token: "secondary" } } })], { text: { color: { token: "text" } } }),
      ],
    };
    const [p] = checkDocContrast(d, palette);
    expect(p).toMatchObject({
      foreground: "#141634",
      background: "#1b1d5c",
      reason: "contrast_insufficient",
    });
    // fundo hex sem cor de texto: usa `text` do tema
    const hexBg = { nodes: [text({ bg: { color: { hex: "#000000" } } })] };
    expect(checkDocContrast(hexBg, palette)[0]).toMatchObject({
      foreground: "#141634",
      background: "#000000",
    });
  });

  it("botão usa o próprio fundo, sem herdar cor explícita", () => {
    const button = (style?: Record<string, unknown>) => ({
      id: nid(),
      type: "Button",
      props: { label: "Ir", variant: "primary" },
      ...(style ? { style } : {}),
    });
    const parentRed = { text: { color: { hex: "#ff0000" } } };
    expect(checkDocContrast({ nodes: [sectionOf([button()], parentRed)] }, palette)).toEqual([]);
    const [entry] = contrastReport({ nodes: [button()] }, palette);
    expect(entry).toMatchObject({ foreground: "#ffffff", background: "#3a3fb8", ok: true });
    const bad = button({ text: { color: { token: "secondary" } } });
    expect(checkDocContrast({ nodes: [bad] }, palette)[0]).toMatchObject({ reason: "contrast_insufficient" });
  });

  it("legenda de `Image` usa as cores efetivas do nó; imagem sem legenda não é verificada", () => {
    const image = (caption: string, style?: Record<string, unknown>) => ({
      id: nid(),
      type: "Image",
      props: { imageId: 1, alt: "a", decorative: false, size: "md", caption },
      ...(style ? { style } : {}),
    });
    const grey = { text: { color: { hex: "#999999" } } };
    expect(checkDocContrast({ nodes: [image("", grey)] }, palette)).toEqual([]);
    expect(checkDocContrast({ nodes: [image("Legenda", grey)] }, palette)).toHaveLength(1);
  });

  it("imagem de fundo sem véu com texto por cima: `contrast_image_overlay` no nó da imagem", () => {
    const img = { image: { imageId: 3, fit: "cover", position: "center" } };
    const d = { nodes: [sectionOf([text(), text()], { bg: img })] };
    const problems = checkDocContrast(d, palette);
    expect(problems).toEqual([{ path: "nodes[0]", reason: "contrast_image_overlay" }]);
    expect(contrastReason(problems)).toBe("contrast_image_overlay");
    // filho com fundo próprio não está "sob" a imagem
    const covered = { nodes: [sectionOf([text({ bg: { color: { token: "surface" } } })], { bg: img })] };
    expect(checkDocContrast(covered, palette)).toEqual([]);
    // sem texto por cima, o véu não é obrigatório
    expect(checkDocContrast({ nodes: [sectionOf([], { bg: img })] }, palette)).toEqual([]);
  });

  it("véu com token e com hex: os dois compostos (sobre preto e sobre branco) precisam passar", () => {
    const veil = (color: unknown, opacity: number) => ({
      bg: { image: { imageId: 3, fit: "cover", position: "center", overlay: { color, opacity } } },
    });
    // véu preto 90%: sobre branco vira #1a1a1a; texto automático do token `black` é branco
    expect(checkDocContrast({ nodes: [sectionOf([text()], veil({ token: "black" }, 90))] }, palette)).toEqual(
      [],
    );
    // véu preto 60%: sobre branco vira #666666; branco sobre #666666 = 5,74 passa; sobre preto passa
    expect(checkDocContrast({ nodes: [sectionOf([text()], veil({ token: "black" }, 60))] }, palette)).toEqual(
      [],
    );
    // véu hex cinza médio 60%: texto do tema (escuro) falha sobre o composto com preto
    const [p] = checkDocContrast({ nodes: [sectionOf([text()], veil({ hex: "#808080" }, 60))] }, palette);
    expect(p).toMatchObject({
      reason: "contrast_insufficient",
      foreground: "#141634",
      background: "#4d4d4d",
    });
    // véu com token do tema resolvido pela paleta publicada
    const report = contrastReport({ nodes: [sectionOf([text()], veil({ token: "surface" }, 60))] }, palette);
    expect(report[0]).toMatchObject({ ok: true, foreground: "#000000", background: "#999999" });
    const darker = contrastReport(
      { nodes: [sectionOf([text()], veil({ token: "surface" }, 60))] },
      { ...palette, surface: "#202020" },
    );
    expect(darker[0]).toMatchObject({ foreground: "#ffffff", background: "#797979", ok: false });
  });

  it("nada a verificar em nós sem texto e em tipos desconhecidos", () => {
    expect(checkDocContrast({ nodes: [{ id: nid(), type: "Nope", props: {} }, null, 3] }, palette)).toEqual(
      [],
    );
    expect(checkDocContrast({ nodes: "x" }, palette)).toEqual([]);
  });

  it("props malformadas não derrubam a verificação: o nó é tratado como texto", () => {
    // LinkBar sem `items`: o predicado lança; na dúvida, o contraste é verificado
    const bar = { id: nid(), type: "LinkBar", props: {}, style: { text: { color: { hex: "#999999" } } } };
    expect(() => checkDocContrast({ nodes: [bar] }, palette)).not.toThrow();
    expect(checkDocContrast({ nodes: [bar] }, palette)).toHaveLength(1);
  });

  it("vetor real na borda: 4,48 falha em 4,5 e passa em 3 (texto grande)", () => {
    const grey = { color: { hex: "#777777" } };
    const [entry] = contrastReport({ nodes: [text({ text: grey })] }, palette);
    expect(entry).toMatchObject({ ok: false, minimum: 4.5, reason: "contrast_insufficient" });
    const [big] = contrastReport({ nodes: [text({ text: { ...grey, size: "3xl" } })] }, palette);
    expect(big).toMatchObject({ ok: true, minimum: 3 });
    expect(contrastReport({ nodes: [text({ text: { color: { hex: "#767676" } } })] }, palette)[0]?.ok).toBe(
      true,
    );
  });
});
