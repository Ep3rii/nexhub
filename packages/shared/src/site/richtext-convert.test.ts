import { describe, expect, it } from "vitest";
import type { Link } from "./link-check.ts";
import { type Inline, type TextDoc, textDocHasContent, textDocLength, textDocSchema } from "./richtext.ts";
import { astToPm, normalizeTextDoc, pmToAst } from "./richtext-convert.ts";

// T019: AST do texto formatado e conversões de ida e volta com o JSON do ProseMirror (FR-008, R6).

const link: Link = { kind: "url", href: "https://exemplo.gov.br" };
const page: Link = { kind: "page", pageId: 3 };

const sample: TextDoc = {
  v: 1,
  blocks: [
    { t: "h", level: 2, c: [{ t: "text", text: "Horários" }] },
    {
      t: "p",
      c: [
        { t: "text", text: "Atendimento " },
        { t: "text", text: "de segunda", b: true },
        { t: "text", text: " a ", b: true, i: true },
        {
          t: "link",
          link,
          c: [
            { t: "text", text: "sexta" },
            { t: "text", text: "-feira", i: true },
          ],
        },
        { t: "br" },
        { t: "text", text: "Fone ao lado" },
      ],
    },
    {
      t: "ul",
      items: [[{ t: "text", text: "um" }], [{ t: "link", link: page, c: [{ t: "text", text: "RH" }] }]],
    },
    { t: "ol", items: [[{ t: "text", text: "primeiro" }], []] },
    { t: "h", level: 4, c: [] },
    { t: "p", c: [] },
  ],
};

// Gerador pseudoaleatório com semente fixa (mulberry32).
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

function randomDoc(r: () => number): TextDoc {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const words = ["a", "bê", "Olá", " ", "ç", "x y", "123"];
  const links: Link[] = [link, page, { kind: "email", address: "a@b.br" }];
  const inline = (): Inline => {
    const k = r();
    if (k < 0.15) return { t: "br" };
    if (k < 0.35)
      return {
        t: "link",
        link: pick(links),
        c: [{ t: "text", text: pick(words), ...(r() < 0.5 ? { b: true } : {}) }],
      };
    return {
      t: "text",
      text: pick(words),
      ...(r() < 0.3 ? { b: true } : {}),
      ...(r() < 0.3 ? { i: true } : {}),
    };
  };
  const inlines = () => Array.from({ length: Math.floor(r() * 5) }, inline);
  const blocks = Array.from({ length: Math.floor(r() * 5) }, () => {
    const k = r();
    if (k < 0.5) return { t: "p" as const, c: inlines() };
    if (k < 0.75) return { t: "h" as const, level: pick([2, 3, 4] as const), c: inlines() };
    return {
      t: pick(["ul", "ol"] as const),
      items: Array.from({ length: 1 + Math.floor(r() * 3) }, inlines),
    };
  });
  return { v: 1, blocks };
}

describe("TextDoc (AST v1)", () => {
  it("aceita o formato e recusa o que está fora dele", () => {
    expect(textDocSchema.safeParse(sample).success).toBe(true);
    const bad: unknown[] = [
      { v: 2, blocks: [] },
      { v: 1, blocks: [{ t: "h", level: 1, c: [] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "" }] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "a\nb" }] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "a", b: false }] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "a", u: true }] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "html", html: "<b>x</b>" }] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "link", link, c: [] }] }] },
      { v: 1, blocks: [{ t: "p", c: [{ t: "link", link, c: [{ t: "link", link, c: [] }] }] }] },
      {
        v: 1,
        blocks: [
          {
            t: "p",
            c: [{ t: "link", link: { kind: "url", href: "javascript:1" }, c: [{ t: "text", text: "x" }] }],
          },
        ],
      },
      { v: 1, blocks: [{ t: "ul", items: [] }] },
      { v: 1, blocks: [{ t: "ul", items: [[{ t: "ul", items: [] }]] }] },
      { v: 1, blocks: [{ t: "p", c: [], style: "color:red" }] },
      { v: 1, blocks: Array.from({ length: 201 }, () => ({ t: "p", c: [] })) },
      { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "x".repeat(5001) }] }] },
    ];
    for (const b of bad)
      expect(textDocSchema.safeParse(b).success, JSON.stringify(b).slice(0, 80)).toBe(false);
  });

  it("limita a soma a 20.000 caracteres", () => {
    const run = { t: "text" as const, text: "x".repeat(5000) };
    const at = { v: 1 as const, blocks: [{ t: "p" as const, c: [run, run, run, run] }] };
    expect(textDocLength(at)).toBe(20_000);
    expect(textDocSchema.safeParse(at).success).toBe(true);
    const over = { v: 1, blocks: [{ t: "p", c: [run, run, run, run, { t: "text", text: "x" }] }] };
    expect(textDocSchema.safeParse(over).success).toBe(false);
  });

  it("normaliza o texto em NFC", () => {
    const parsed = textDocSchema.parse({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "café" }] }] });
    const first = parsed.blocks[0];
    expect(first?.t === "p" && first.c[0]?.t === "text" ? first.c[0].text : "").toBe("café");
  });

  it("sabe se há conteúdo visível", () => {
    expect(textDocHasContent({ v: 1, blocks: [] })).toBe(false);
    expect(
      textDocHasContent({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "  " }, { t: "br" }] }] }),
    ).toBe(false);
    expect(textDocHasContent(sample)).toBe(true);
  });
});

describe("pmToAst / astToPm", () => {
  it("ida e volta preserva a AST canônica", () => {
    expect(pmToAst(astToPm(sample))).toEqual(normalizeTextDoc(sample));
    expect(normalizeTextDoc(normalizeTextDoc(sample))).toEqual(normalizeTextDoc(sample));
    // A amostra já está na forma canônica, a não ser pelo parágrafo vazio final, que continua.
    expect(normalizeTextDoc(sample)).toEqual(sample);
  });

  it("monta o JSON do esquema espelhado", () => {
    const pm = astToPm(sample);
    expect(pm.type).toBe("doc");
    expect(pm.content?.[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Horários" }],
    });
    const p = pm.content?.[1]?.content ?? [];
    expect(p[1]).toEqual({ type: "text", text: "de segunda", marks: [{ type: "strong" }] });
    expect(p[3]).toEqual({ type: "text", text: "sexta", marks: [{ type: "link", attrs: { link } }] });
    expect(p[5]).toEqual({ type: "hard_break" });
    expect(pm.content?.[2]?.type).toBe("bullet_list");
    expect(pm.content?.[2]?.content?.[0]?.type).toBe("list_item");
    expect(astToPm({ v: 1, blocks: [] })).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });

  it("documento vazio do editor vira blocks: []", () => {
    expect(pmToAst({ type: "doc", content: [{ type: "paragraph" }] })).toEqual({ v: 1, blocks: [] });
  });

  it("junta trechos e links vizinhos iguais", () => {
    const pm = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a", marks: [{ type: "strong" }] },
            { type: "text", text: "b", marks: [{ type: "strong" }] },
            { type: "text", text: "c", marks: [{ type: "link", attrs: { link } }] },
            { type: "text", text: "d", marks: [{ type: "link", attrs: { link } }] },
            { type: "text", text: "e", marks: [{ type: "link", attrs: { link: page } }] },
          ],
        },
      ],
    };
    expect(pmToAst(pm).blocks[0]).toEqual({
      t: "p",
      c: [
        { t: "text", text: "ab", b: true },
        { t: "link", link, c: [{ t: "text", text: "cd" }] },
        { t: "link", link: page, c: [{ t: "text", text: "e" }] },
      ],
    });
  });

  it("descarta o que não existe no esquema (colar de outros programas)", () => {
    const pm = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "T" }] },
        { type: "image", attrs: { src: "x" } },
        { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "q" }] }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a\tb\nc\u0007", marks: [{ type: "underline" }, { type: "em" }] },
            { type: "image" },
            "lixo",
          ],
        },
        {
          type: "bullet_list",
          content: [
            {
              type: "list_item",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "1" }] },
                { type: "paragraph", content: [{ type: "text", text: "2" }] },
                { type: "bullet_list", content: [] },
              ],
            },
          ],
        },
      ],
    };
    const ast = pmToAst(pm);
    expect(ast.blocks).toEqual([
      { t: "h", level: 2, c: [{ t: "text", text: "T" }] },
      { t: "p", c: [{ t: "text", text: "a b", i: true }, { t: "br" }, { t: "text", text: "c", i: true }] },
      { t: "ul", items: [[{ t: "text", text: "1" }, { t: "br" }, { t: "text", text: "2" }]] },
    ]);
    expect(textDocSchema.safeParse(ast).success).toBe(true);
    expect(pmToAst(null)).toEqual({ v: 1, blocks: [] });
    expect(pmToAst({ type: "paragraph" })).toEqual({ v: 1, blocks: [] });
  });

  it("limpa o que safeText recusa e divide trechos longos (colar texto grande)", () => {
    const long = `${"x".repeat(4999)}😀${"y".repeat(5005)}`;
    const pm = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a\u2028b\r\nc\u202ed\u2066", marks: [{ type: "strong" }] },
            { type: "text", text: long, marks: [{ type: "link", attrs: { link } }] },
          ],
        },
      ],
    };
    const ast = pmToAst(pm);
    const p = ast.blocks[0];
    expect(p?.t).toBe("p");
    if (p?.t !== "p") return;
    expect(p.c.slice(0, 5)).toEqual([
      { t: "text", text: "a", b: true },
      { t: "br" },
      { t: "text", text: "b", b: true },
      { t: "br" },
      { t: "text", text: "cd", b: true },
    ]);
    const lk = p.c[5];
    expect(lk?.t).toBe("link");
    if (lk?.t !== "link") return;
    expect(lk.c.map((r) => r.text.length)).toEqual([4999, 5000, 7]);
    expect(lk.c.map((r) => r.text).join("")).toBe(long);
    expect(textDocSchema.safeParse(ast).success).toBe(true);
    expect(pmToAst(astToPm(ast))).toEqual(ast);
  });

  it("normaliza em NFC antes de dividir (o servidor grava em NFC)", () => {
    // U+0958 vira dois códigos em NFC: sem normalizar antes, o trecho passaria de 5.000 no servidor.
    const pm = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "क़".repeat(4000) }] }],
    };
    const ast = pmToAst(pm);
    expect(textDocSchema.safeParse(ast).success).toBe(true);
    expect(
      pmToAst({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "café" }] }] }),
    ).toEqual({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "café" }] }] });
  });

  it("propriedade: canônica é ponto fixo e válida (500 documentos com semente fixa)", () => {
    const r = rng(20261204);
    for (let n = 0; n < 500; n++) {
      const doc = randomDoc(r);
      const canon = normalizeTextDoc(doc);
      expect(pmToAst(astToPm(canon))).toEqual(canon);
      expect(textDocLength(canon)).toBe(textDocLength(doc));
      expect(textDocSchema.safeParse(canon).success).toBe(true);
    }
  });
});
