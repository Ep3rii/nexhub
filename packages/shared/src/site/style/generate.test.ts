import { describe, expect, it } from "vitest";
import { THEME_SEED, type ThemeDoc } from "../theme.ts";
import {
  GENERATOR_VERSION,
  generateNodeCss,
  generateThemeCss,
  NODE_CSS_MAX_BYTES,
  StylesheetLimitError,
  THEME_CSS_MAX_BYTES,
} from "./generate.ts";

// T028: gerador das folhas de estilo (contracts/blocks.md, "Geração das folhas de estilo";
// research R4, R23, R26). Saídas de referência, descarte, determinismo e independência do tema.
// O fuzz com documentos hostis e a gramática completa ficam em generate.fuzz.test.ts (T029).

const SHA = "a".repeat(64);
const SRC = `/media/site/${SHA}.webp`;
const img = (id = 7, src = SRC) => ({ id, src, width: 800, height: 600 });

const textNode = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [] } },
  ...extra,
});
const col = (id: string, children: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  id,
  type: "Column",
  props: {},
  children,
  ...extra,
});
const doc = (nodes: unknown[], scope = "page") => ({ format: 1, scope, types: {}, nodes });

/** Mini gramática do contrato (a completa está no fuzz da T029). */
const RULE = /^\.nx-s-(page|header|footer) \.nx-n-[a-z0-9]{8,16}( > \.nx-col:nth-child\([1-4]\))?\{[^{}]+\}/;

function splitSheet(css: string): string[] {
  const rules: string[] = [];
  let rest = css;
  while (rest.length > 0) {
    const block = /^@container nx \(([^{}]+)\)\{/.exec(rest);
    if (block) {
      rest = rest.slice(block[0].length);
      while (!rest.startsWith("}")) {
        const m = RULE.exec(rest);
        if (!m) throw new Error(`regra fora da gramática: ${rest.slice(0, 80)}`);
        rules.push(m[0]);
        rest = rest.slice(m[0].length);
      }
      rest = rest.slice(1);
      continue;
    }
    const m = RULE.exec(rest);
    if (!m) throw new Error(`regra fora da gramática: ${rest.slice(0, 80)}`);
    rules.push(m[0]);
    rest = rest.slice(m[0].length);
  }
  return rules;
}

describe("generateNodeCss: saídas de referência", () => {
  it("documento vazio ou sem estilo gera folha vazia", () => {
    expect(generateNodeCss(doc([]), "page")).toBe("");
    expect(generateNodeCss(doc([textNode("aaaaaaaa")]), "page")).toBe("");
  });

  it("estilo completo de um bloco de texto, só com variáveis e hex literal", () => {
    const css = generateNodeCss(
      doc([
        textNode("ab12cd34", {
          style: {
            bg: { color: { hex: "#12ab34" } },
            text: { color: { token: "white" }, size: "xl", align: "center" },
            padding: { y: "4", x: "2" },
            margin: { top: "0", bottom: "8" },
            border: { width: "2", color: { token: "accent" } },
            radius: "md",
            shadow: "sm",
          },
        }),
      ]),
      "page",
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-ab12cd34{background-color:#12ab34;color:var(--nx-c-white);" +
        "font-size:var(--nx-text-xl);text-align:center;padding-block:var(--nx-space-4);" +
        "padding-inline:var(--nx-space-2);margin-block-start:var(--nx-space-0);" +
        "margin-block-end:var(--nx-space-8);border-width:2px;border-style:solid;" +
        "border-color:var(--nx-c-accent);border-radius:var(--nx-radius-md);box-shadow:var(--nx-shadow-sm)}",
    );
  });

  it("fundo com token ganha a cor automática on-<token>; fundo hex usa o texto do tema", () => {
    const css = generateNodeCss(
      doc([
        textNode("tok00001", { style: { bg: { color: { token: "primary" } } } }),
        textNode("hex00001", { style: { bg: { color: { hex: "#000000" } } } }),
        textNode("shd00001", { style: { shadow: "none" } }),
      ]),
      "header",
    );
    expect(css).toBe(
      ".nx-s-header .nx-n-tok00001{background-color:var(--nx-c-primary);color:var(--nx-on-primary)}" +
        ".nx-s-header .nx-n-hex00001{background-color:#000000;color:var(--nx-c-text)}" +
        ".nx-s-header .nx-n-shd00001{box-shadow:none}",
    );
  });

  it("cor explícita de um ancestral vale sobre o fundo próprio do filho (mesma regra do contraste)", () => {
    const css = generateNodeCss(
      doc([
        {
          id: "sec00001",
          type: "Section",
          props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile" },
          style: { text: { color: { hex: "#112233" } } },
          children: [
            col("col00001", [textNode("txt00001", { style: { bg: { color: { token: "accent" } } } })]),
          ],
        },
      ]),
      "page",
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-sec00001{grid-template-columns:minmax(0,1fr);gap:var(--nx-space-4);color:#112233}" +
        ".nx-s-page .nx-n-txt00001{background-color:var(--nx-c-accent);color:#112233}",
    );
  });

  it("botão com fundo próprio do componente não ganha cor (classes fixas); com fundo do estilo, ganha", () => {
    const css = generateNodeCss(
      doc([
        { id: "btn00001", type: "Button", props: { label: "Ir", variant: "primary" } },
        {
          id: "btn00002",
          type: "Button",
          props: { label: "Ir", variant: "secondary" },
          style: { bg: { color: { token: "accent" } } },
        },
      ]),
      "page",
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-btn00002{background-color:var(--nx-c-accent);color:var(--nx-on-accent)}",
    );
  });

  it("imagem de fundo conhecida, com véu do tema ou véu de cor livre", () => {
    const css = generateNodeCss(
      doc([
        textNode("img00001", {
          style: {
            bg: {
              image: {
                imageId: 7,
                image: img(),
                fit: "cover",
                position: "top",
                overlay: { color: { token: "secondary" }, opacity: 75 },
              },
            },
          },
        }),
        textNode("img00002", {
          style: {
            bg: {
              color: { token: "surface" },
              image: {
                imageId: 7,
                image: img(7, `/media/site/${"0".repeat(64)}.jpg`),
                fit: "contain",
                position: "center",
                overlay: { color: { hex: "#ff8000" }, opacity: 60 },
              },
            },
          },
        }),
      ]),
      "page",
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-img00001{background-image:linear-gradient(var(--nx-veil-secondary-75), " +
        `var(--nx-veil-secondary-75)), url("${SRC}");background-size:cover;background-position:top;` +
        "background-repeat:no-repeat;color:var(--nx-on-secondary)}" +
        ".nx-s-page .nx-n-img00002{background-color:var(--nx-c-surface);background-image:" +
        "linear-gradient(rgb(255 128 0 / 0.6), rgb(255 128 0 / 0.6)), " +
        `url("/media/site/${"0".repeat(64)}.jpg");background-size:contain;background-position:center;` +
        "background-repeat:no-repeat;color:var(--nx-c-text)}",
    );
  });

  it("seção: colunas, espaçamento, empilhamento e ordem no celular em blocos @container", () => {
    const css = generateNodeCss(
      doc([
        {
          id: "sec00002",
          type: "Section",
          props: { layout: "1-2", width: "full", gap: "6", stackOn: "mobile", mobileOrder: [1, 0] },
          children: [col("col00002"), col("col00003")],
        },
        {
          id: "sec00003",
          type: "Section",
          props: { layout: "1-1-1", width: "contained", gap: "2", stackOn: "tablet" },
          children: [col("col00004"), col("col00005"), col("col00006")],
        },
        {
          id: "sec00004",
          type: "Section",
          props: { layout: "1-1", width: "contained", gap: "0", stackOn: "never", mobileOrder: [1, 0] },
          children: [col("col00007"), col("col00008")],
        },
      ]),
      "page",
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-sec00002{grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--nx-space-6)}" +
        ".nx-s-page .nx-n-sec00003{grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--nx-space-2)}" +
        ".nx-s-page .nx-n-sec00004{grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--nx-space-0)}" +
        "@container nx (max-width: 1023.98px){.nx-s-page .nx-n-sec00003{grid-template-columns:1fr}}" +
        "@container nx (max-width: 639.98px){.nx-s-page .nx-n-sec00002{grid-template-columns:1fr}" +
        ".nx-s-page .nx-n-sec00002 > .nx-col:nth-child(1){order:1}" +
        ".nx-s-page .nx-n-sec00002 > .nx-col:nth-child(2){order:0}}",
    );
  });

  it("grade com colunas por tamanho de tela e ocultar por tamanho de tela", () => {
    const css = generateNodeCss(
      doc([
        {
          id: "grd00001",
          type: "Grid",
          props: { columns: { desktop: 4, tablet: 2, mobile: 1 }, gap: "4" },
          responsive: { hide: { desktop: true } },
          children: [textNode("txt00002", { responsive: { hide: { mobile: true, tablet: true } } })],
        },
      ]),
      "page",
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-grd00001{grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--nx-space-4)}" +
        "@container nx (min-width: 1024px){.nx-s-page .nx-n-grd00001{display:none}}" +
        "@container nx (min-width: 640px) and (max-width: 1023.98px){" +
        ".nx-s-page .nx-n-grd00001{grid-template-columns:repeat(2,minmax(0,1fr))}" +
        ".nx-s-page .nx-n-txt00002{display:none}}" +
        "@container nx (max-width: 639.98px){" +
        ".nx-s-page .nx-n-grd00001{grid-template-columns:minmax(0,1fr)}" +
        ".nx-s-page .nx-n-txt00002{display:none}}",
    );
  });

  it("documento de seção salva é gerado como página", () => {
    const d = doc([textNode("sss00001", { style: { radius: "full" } })], "section");
    expect(generateNodeCss(d, "section")).toBe(generateNodeCss(d, "page"));
    expect(generateNodeCss(d, "section")).toBe(
      ".nx-s-page .nx-n-sss00001{border-radius:var(--nx-radius-full)}",
    );
  });
});

describe("generateNodeCss: descarte (nada do documento vira texto livre)", () => {
  it("entrada que não é documento, ou escopo desconhecido, gera folha vazia", () => {
    const d = doc([textNode("aaaaaaaa", { style: { radius: "sm" } })]);
    expect(generateNodeCss(null)).toBe("");
    expect(generateNodeCss({ nodes: "x" })).toBe("");
    expect(generateNodeCss(d, "theme" as "page")).toBe("");
    expect(generateNodeCss(d, "page } body{" as "page")).toBe("");
  });

  it("nó com id fora do padrão não gera regra, e o estilo dele não é herdado", () => {
    const css = generateNodeCss(
      doc([
        textNode("AB12CD34", { style: { radius: "sm" } }),
        textNode("x}{y", { style: { radius: "sm" } }),
        {
          id: "short",
          type: "Section",
          props: { layout: "1", gap: "4" },
          style: { text: { color: { hex: "#123456" } } },
          children: [
            col("col00009", [textNode("kid00001", { style: { bg: { color: { token: "black" } } } })]),
          ],
        },
      ]),
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-kid00001{background-color:var(--nx-c-black);color:var(--nx-on-black)}",
    );
  });

  it("tipo desconhecido é ignorado com os filhos", () => {
    const css = generateNodeCss(
      doc([
        {
          id: "unk00001",
          type: "Script",
          props: {},
          style: { radius: "sm" },
          children: [textNode("kid00002", { style: { radius: "sm" } })],
        },
      ]),
    );
    expect(css).toBe("");
  });

  it("descarta valores fora das tabelas, hex inválido, cores por nome e chaves extras", () => {
    const hostile = [
      "red",
      "#fff",
      "#ffffff00",
      "#FFFFFF",
      "#12345g",
      "expression(alert(1))",
      "var(--x)",
      "1;}body{",
      "__proto__",
    ];
    for (const value of hostile) {
      const css = generateNodeCss(
        doc([
          textNode("hhh00001", {
            style: {
              bg: { color: { hex: value } },
              text: { color: { token: value }, size: value, align: value },
              padding: { y: value, x: value },
              margin: { top: value, bottom: value },
              border: { width: value, color: { hex: value } },
              radius: value,
              shadow: value,
              extra: { color: "red" },
              css: "color:red",
            },
          }),
        ]),
      );
      expect(css, value).toBe("");
    }
  });

  it("cor de fundo com chave extra é descartada (mesma leitura do contraste); borda pela metade também", () => {
    const css = generateNodeCss(
      doc([
        textNode("xtr00001", {
          style: { bg: { color: { token: "primary", hex: "#000000" } }, border: { width: "2" } },
        }),
        textNode("xtr00002", { style: { border: { width: "3", color: { token: "text" } } } }),
      ]),
    );
    expect(css).toBe("");
  });

  it("imagem sem src resolvido, de outro domínio ou com véu inválido não gera background-image", () => {
    const bad = [
      undefined,
      { id: 7, src: "https://evil.example/x.png" },
      { id: 7, src: `/media/site/${SHA}.gif` },
      { id: 7, src: `/media/site/${SHA}.png") ; background:url("x` },
      { id: 7, src: `/media/site/${"A".repeat(64)}.png` },
      { id: 7, src: `//media/site/${SHA}.png` },
    ];
    for (const image of bad) {
      const css = generateNodeCss(
        doc([
          textNode("bgi00001", {
            style: { bg: { image: { imageId: 7, image, fit: "cover", position: "top" } } },
          }),
        ]),
      );
      expect(css).not.toContain("background-image");
      expect(css).not.toContain("url(");
    }
    for (const overlay of [
      { color: { token: "primary" }, opacity: 50 },
      { color: { hex: "#abc" }, opacity: 60 },
      { color: { token: "rainbow" }, opacity: 60 },
      null,
    ]) {
      const css = generateNodeCss(
        doc([
          textNode("bgi00002", {
            style: { bg: { image: { imageId: 7, image: img(), fit: "cover", position: "top", overlay } } },
          }),
        ]),
      );
      expect(css).not.toContain("background-image");
    }
  });

  it("stackOn 'never' com 3+ colunas vale 'mobile'; mobileOrder inválido é descartado", () => {
    const css = generateNodeCss(
      doc([
        {
          id: "sec00005",
          type: "Section",
          props: { layout: "1-1-1", gap: "4", stackOn: "never", mobileOrder: [0, 0, 1] },
          children: [col("col00010"), col("col00011"), col("col00012")],
        },
      ]),
    );
    expect(css).toBe(
      ".nx-s-page .nx-n-sec00005{grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--nx-space-4)}" +
        "@container nx (max-width: 639.98px){.nx-s-page .nx-n-sec00005{grid-template-columns:1fr}}",
    );
  });

  it("ocultar nas três telas é inválido e descartado", () => {
    const css = generateNodeCss(
      doc([textNode("hid00001", { responsive: { hide: { mobile: true, tablet: true, desktop: true } } })]),
    );
    expect(css).toBe("");
    const notTrue = generateNodeCss(
      doc([textNode("hid00002", { responsive: { hide: { mobile: "true", tablet: 1 } } })]),
    );
    expect(notTrue).toBe("");
  });

  it("ignora propriedades herdadas do protótipo e não muda o protótipo", () => {
    const raw = JSON.parse(
      '{"nodes":[{"id":"pro00001","type":"Text","props":{},"style":{"__proto__":{"radius":"sm"},"constructor":{"x":1}}}]}',
    );
    expect(generateNodeCss(raw)).toBe("");
    expect(({} as Record<string, unknown>).radius).toBeUndefined();
  });

  it("aguenta árvore muito funda e referência circular sem estourar a pilha", () => {
    let node: Record<string, unknown> = textNode("deep0000", { style: { radius: "sm" } });
    for (let i = 0; i < 20_000; i++)
      node = { id: `d${String(i).padStart(8, "0")}`, type: "Grid", props: { gap: "x" }, children: [node] };
    expect(generateNodeCss(doc([node]))).toBe(".nx-s-page .nx-n-deep0000{border-radius:var(--nx-radius-sm)}");

    const loop: Record<string, unknown> = {
      id: "loop0001",
      type: "Grid",
      props: {},
      style: { radius: "sm" },
    };
    loop.children = [loop, loop];
    expect(generateNodeCss(doc([loop]))).toBe(".nx-s-page .nx-n-loop0001{border-radius:var(--nx-radius-sm)}");
  });
});

describe("generateNodeCss: limites, determinismo e gramática", () => {
  it("a saída casa a gramática e é só ASCII imprimível", () => {
    const d = doc([
      {
        id: "sec00006",
        type: "Section",
        props: { layout: "1-2-1", gap: "4", stackOn: "tablet", mobileOrder: [2, 0, 1] },
        style: { bg: { color: { token: "surface-alt" } }, padding: { y: "8" } },
        responsive: { hide: { mobile: true } },
        children: [
          col("col00013", [textNode("txt00003", { style: { text: { size: "lg" } } })]),
          col("col00014"),
          col("col00015"),
        ],
      },
    ]);
    const css = generateNodeCss(d, "footer");
    expect(css).toMatch(/^[\x20-\x7e]*$/);
    const rules = splitSheet(css);
    expect(rules.length).toBeGreaterThan(4);
    expect(rules.every((r) => r.startsWith(".nx-s-footer "))).toBe(true);
  });

  it("é determinística: mesma entrada, mesmos bytes", () => {
    const make = () =>
      doc([
        textNode("det00001", { style: { bg: { color: { hex: "#abcdef" } }, padding: { y: "2" } } }),
        {
          id: "det00002",
          type: "Grid",
          props: { columns: { desktop: 3, tablet: 2, mobile: 1 }, gap: "4" },
          children: [],
        },
      ]);
    expect(generateNodeCss(make())).toBe(generateNodeCss(make()));
    expect(generateNodeCss(make())).toBe(generateNodeCss(JSON.parse(JSON.stringify(make()))));
  });

  it("para com StylesheetLimitError acima de 128 KiB", () => {
    const style = {
      bg: { color: { hex: "#123456" } },
      text: { color: { hex: "#abcdef" }, size: "3xl", align: "center" },
      padding: { y: "12", x: "12" },
      margin: { top: "12", bottom: "12" },
      border: { width: "4", color: { hex: "#fedcba" } },
      radius: "full",
      shadow: "lg",
    };
    const nodes = Array.from({ length: 1000 }, (_, i) =>
      textNode(`big${String(i).padStart(6, "0")}`, { style }),
    );
    expect(() => generateNodeCss(doc(nodes))).toThrow(StylesheetLimitError);
    expect(NODE_CSS_MAX_BYTES).toBe(131_072);
    // 200 nós (o limite da FR-012) com estilo completo cabem com folga.
    const fits = generateNodeCss(doc(nodes.slice(0, 200)));
    expect(fits.length).toBeLessThan(NODE_CSS_MAX_BYTES);
  });
});

/** Gerador pseudoaleatório com semente fixa (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomTheme(next: () => number): ThemeDoc {
  const hex = () =>
    `#${Math.floor(next() * 0x1000000)
      .toString(16)
      .padStart(6, "0")}`;
  const one = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  return {
    v: 1,
    colors: {
      primary: hex(),
      secondary: hex(),
      accent: hex(),
      surface: hex(),
      "surface-alt": hex(),
      text: hex(),
    },
    font: one(["inter", "system"] as const),
    radius: one(["none", "small", "medium", "large"] as const),
    spacing: one(["compact", "normal", "relaxed"] as const),
  };
}

describe("independência do tema", () => {
  it("o mesmo documento gera os mesmos bytes sob temas aleatórios", () => {
    const d = doc([
      {
        id: "ind00001",
        type: "Section",
        props: { layout: "1-1", gap: "4", stackOn: "mobile" },
        style: {
          bg: {
            color: { token: "primary" },
            image: {
              imageId: 7,
              image: img(),
              fit: "cover",
              position: "center",
              overlay: { color: { token: "text" }, opacity: 90 },
            },
          },
        },
        children: [
          col("ind00002", [
            textNode("ind00003", {
              style: {
                text: { color: { token: "accent" } },
                border: { width: "1", color: { token: "secondary" } },
              },
            }),
          ]),
          col("ind00004", [
            {
              id: "ind00005",
              type: "Button",
              props: { label: "Ir", variant: "primary" },
              style: { bg: { color: { token: "surface-alt" } } },
            },
          ]),
        ],
      },
    ]);
    const reference = generateNodeCss(d, "page");
    expect(reference).not.toMatch(/#[0-9a-f]{6}/); // nenhum token resolvido em cor
    const next = rng(28);
    for (let i = 0; i < 200; i++) {
      const theme = randomTheme(next);
      generateThemeCss(theme); // o tema gerado no meio não afeta a folha de nós
      expect(generateNodeCss(d, "page")).toBe(reference);
    }
  });

  it("generateNodeCss não recebe o tema (documento e escopo apenas)", () => {
    expect(generateNodeCss.length).toBeLessThanOrEqual(2);
  });
});

describe("generateThemeCss", () => {
  it("saída de referência da semente", () => {
    expect(generateThemeCss(THEME_SEED)).toMatchInlineSnapshot(
      `".nx-site{--nx-c-primary:#3a3fb8;--nx-c-secondary:#1b1d5c;--nx-c-accent:#22ccee;--nx-c-surface:#ffffff;--nx-c-surface-alt:#f4f6fb;--nx-c-text:#141634;--nx-c-white:#ffffff;--nx-c-black:#000000;--nx-on-primary:#ffffff;--nx-on-secondary:#ffffff;--nx-on-accent:#000000;--nx-on-surface:#000000;--nx-on-surface-alt:#000000;--nx-on-text:#ffffff;--nx-on-white:#000000;--nx-on-black:#ffffff;--nx-veil-primary-60:rgb(58 63 184 / 0.6);--nx-veil-primary-75:rgb(58 63 184 / 0.75);--nx-veil-primary-90:rgb(58 63 184 / 0.9);--nx-veil-secondary-60:rgb(27 29 92 / 0.6);--nx-veil-secondary-75:rgb(27 29 92 / 0.75);--nx-veil-secondary-90:rgb(27 29 92 / 0.9);--nx-veil-accent-60:rgb(34 204 238 / 0.6);--nx-veil-accent-75:rgb(34 204 238 / 0.75);--nx-veil-accent-90:rgb(34 204 238 / 0.9);--nx-veil-surface-60:rgb(255 255 255 / 0.6);--nx-veil-surface-75:rgb(255 255 255 / 0.75);--nx-veil-surface-90:rgb(255 255 255 / 0.9);--nx-veil-surface-alt-60:rgb(244 246 251 / 0.6);--nx-veil-surface-alt-75:rgb(244 246 251 / 0.75);--nx-veil-surface-alt-90:rgb(244 246 251 / 0.9);--nx-veil-text-60:rgb(20 22 52 / 0.6);--nx-veil-text-75:rgb(20 22 52 / 0.75);--nx-veil-text-90:rgb(20 22 52 / 0.9);--nx-veil-white-60:rgb(255 255 255 / 0.6);--nx-veil-white-75:rgb(255 255 255 / 0.75);--nx-veil-white-90:rgb(255 255 255 / 0.9);--nx-veil-black-60:rgb(0 0 0 / 0.6);--nx-veil-black-75:rgb(0 0 0 / 0.75);--nx-veil-black-90:rgb(0 0 0 / 0.9);--nx-font:"Inter Variable", "Segoe UI", system-ui, sans-serif;--nx-space-0:0rem;--nx-space-1:0.25rem;--nx-space-2:0.5rem;--nx-space-3:0.75rem;--nx-space-4:1rem;--nx-space-6:1.5rem;--nx-space-8:2rem;--nx-space-12:3rem;--nx-radius-none:0rem;--nx-radius-sm:0.25rem;--nx-radius-md:0.5rem;--nx-radius-lg:0.75rem;--nx-radius-xl:1rem;--nx-radius-full:9999px;--nx-shadow-sm:0 1px 2px rgb(0 0 0 / 0.08);--nx-shadow-md:0 4px 8px rgb(0 0 0 / 0.12);--nx-shadow-lg:0 10px 24px rgb(0 0 0 / 0.16);--nx-text-sm:0.875rem;--nx-text-base:1rem;--nx-text-lg:1.125rem;--nx-text-xl:1.5rem;--nx-text-2xl:1.875rem;--nx-text-3xl:2.25rem}"`,
    );
  });

  it("todas as variáveis ficam em .nx-site, com valores das tabelas", () => {
    const css = generateThemeCss(THEME_SEED);
    expect(css.startsWith(".nx-site{")).toBe(true);
    expect(css.endsWith("}")).toBe(true);
    const body = css.slice(".nx-site{".length, -1);
    const vars = body.split(";");
    for (const v of vars) expect(v).toMatch(/^--nx-[a-z0-9-]+:[^;{}]+$/);
    const names = vars.map((v) => v.slice(0, v.indexOf(":")));
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.startsWith("--nx-c-"))).toHaveLength(8);
    expect(names.filter((n) => n.startsWith("--nx-on-"))).toHaveLength(8);
    expect(names.filter((n) => n.startsWith("--nx-veil-"))).toHaveLength(24);
    expect(names.filter((n) => n.startsWith("--nx-space-"))).toHaveLength(8);
    expect(names.filter((n) => n.startsWith("--nx-radius-"))).toHaveLength(6);
    expect(names.filter((n) => n.startsWith("--nx-shadow-"))).toHaveLength(3);
    expect(names.filter((n) => n.startsWith("--nx-text-"))).toHaveLength(6);
    expect(names).toContain("--nx-font");
    expect(css.length).toBeLessThanOrEqual(THEME_CSS_MAX_BYTES);
    expect(css).toMatch(/^[\x20-\x7e]*$/);
  });

  it("derivados: on-<token> pelo maior contraste, véus rgb() e escalas multiplicadas", () => {
    const css = generateThemeCss({
      ...THEME_SEED,
      colors: { ...THEME_SEED.colors, accent: "#ffff00" },
      font: "system",
      radius: "large",
      spacing: "compact",
    });
    expect(css).toContain("--nx-on-primary:#ffffff");
    expect(css).toContain("--nx-on-accent:#000000");
    expect(css).toContain("--nx-on-white:#000000;--nx-on-black:#ffffff");
    expect(css).toContain("--nx-veil-accent-60:rgb(255 255 0 / 0.6)");
    expect(css).toContain("--nx-veil-black-90:rgb(0 0 0 / 0.9)");
    expect(css).toContain('--nx-font:system-ui, "Segoe UI", Roboto, sans-serif');
    expect(css).toContain("--nx-space-4:0.75rem");
    expect(css).toContain("--nx-radius-md:0.75rem");
    expect(css).toContain("--nx-radius-full:9999px");
  });

  it("revalida o tema: valor fora das tabelas volta ao da semente, nada é copiado", () => {
    const hostile = {
      v: 1,
      colors: {
        primary: "red;}body{x:y",
        secondary: "#FFF",
        accent: "url(javascript:alert(1))",
        surface: "#ffffff00",
        "surface-alt": 42,
        text: "#141634",
      },
      font: "Comic Sans",
      radius: "</style>",
      spacing: "__proto__",
      extra: "x",
    };
    expect(generateThemeCss(hostile)).toBe(generateThemeCss(THEME_SEED));
    expect(generateThemeCss(null)).toBe(generateThemeCss(THEME_SEED));
  });

  it("é determinística e cabe em 4 KiB com qualquer tema válido", () => {
    const next = rng(4096);
    for (let i = 0; i < 200; i++) {
      const theme = randomTheme(next);
      const css = generateThemeCss(theme);
      expect(css).toBe(generateThemeCss(JSON.parse(JSON.stringify(theme))));
      expect(css.length).toBeLessThanOrEqual(THEME_CSS_MAX_BYTES);
    }
  });
});

describe("GENERATOR_VERSION", () => {
  it("é um inteiro positivo (entra na chave do cache e no hash das folhas)", () => {
    expect(Number.isInteger(GENERATOR_VERSION)).toBe(true);
    expect(GENERATOR_VERSION).toBeGreaterThan(0);
  });
});
