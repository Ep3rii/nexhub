import { describe, expect, it } from "vitest";
import { NODE_TYPES, nodeRegistry } from "./index.ts";

// T023: blocos da v1 (contracts/blocks.md, "Blocos"; FR-008a, FR-015).

const parse = (type: keyof typeof nodeRegistry, props: unknown) => nodeRegistry[type].props.safeParse(props);
const ok = (type: keyof typeof nodeRegistry, props: unknown) => parse(type, props).success;

describe("registro", () => {
  it("valores iniciais valem no rascunho e os exemplos valem na publicação", () => {
    for (const t of NODE_TYPES) {
      const def = nodeRegistry[t];
      expect(def.type).toBe(t);
      expect(def.label.length).toBeGreaterThan(0);
      expect(ok(t, def.defaultProps()), `${t} default`).toBe(true);
      const ex = parse(t, def.exampleProps());
      expect(ex.success, `${t} exemplo`).toBe(true);
      if (ex.success) expect(def.incomplete(ex.data), `${t} exemplo completo`).toEqual([]);
    }
  });

  it("textBearing com os exemplos preenchidos (contraste, D2)", () => {
    const bearing = NODE_TYPES.filter((t) => nodeRegistry[t].textBearing(nodeRegistry[t].exampleProps()));
    expect(bearing.sort()).toEqual(
      ["Button", "Directory", "FooterContacts", "Image", "LinkBar", "SiteLogo", "Table", "Text"].sort(),
    );
  });

  it("lugares permitidos seguem a tabela do contrato", () => {
    const table = Object.fromEntries(
      NODE_TYPES.map((t) => {
        const d = nodeRegistry[t];
        return [t, [d.scopes.page, d.scopes.header, d.scopes.footer, d.root, d.nested]];
      }),
    );
    expect(table).toEqual({
      Section: [true, true, true, true, true],
      Column: [true, true, true, false, false],
      Grid: [true, false, false, true, true],
      Text: [true, true, true, true, true],
      Image: [true, false, false, true, true],
      Button: [true, false, false, true, true],
      Table: [true, false, false, true, true],
      LinkBar: [true, true, true, true, true],
      SiteLogo: [true, true, true, true, true],
      FooterContacts: [true, false, true, true, true],
      Directory: [true, false, false, true, true],
    });
  });
});

describe("Image (FR-015)", () => {
  const base = { imageId: 1, alt: "Foto", decorative: false, size: "md" };
  it("alt até 300, decorativa sem alt", () => {
    expect(ok("Image", base)).toBe(true);
    expect(ok("Image", { ...base, alt: "x".repeat(301) })).toBe(false);
    expect(ok("Image", { ...base, decorative: true })).toBe(false);
    expect(ok("Image", { ...base, decorative: true, alt: "" })).toBe(true);
    expect(ok("Image", { ...base, caption: "x".repeat(301) })).toBe(false);
    expect(ok("Image", { ...base, size: "xl" })).toBe(false);
    expect(ok("Image", { ...base, src: "/x.png" })).toBe(false);
    expect(ok("Image", { ...base, imageId: "1" })).toBe(false);
  });
  it("obrigatórios ao publicar", () => {
    const def = nodeRegistry.Image;
    expect(def.incomplete({ ...base, imageId: null, alt: " " }).map((i) => i.field)).toEqual([
      "props.imageId",
      "props.alt",
    ]);
    expect(def.incomplete({ ...base, decorative: true, alt: "" })).toEqual([]);
    expect(def.textBearing({ ...base, caption: "" })).toBe(false);
    expect(def.imageIds?.(base)).toEqual([1]);
  });
});

describe("Button", () => {
  it("rótulo até 80, variante fechada, link tipado", () => {
    expect(ok("Button", { label: "Ir", variant: "primary", link: { kind: "page", pageId: 1 } })).toBe(true);
    expect(ok("Button", { label: "x".repeat(81), variant: "primary" })).toBe(false);
    expect(ok("Button", { label: "Ir", variant: "danger" })).toBe(false);
    expect(
      ok("Button", { label: "Ir", variant: "primary", link: { kind: "url", href: "javascript:1" } }),
    ).toBe(false);
    expect(nodeRegistry.Button.incomplete({ label: "", variant: "primary" }).length).toBe(2);
    expect(nodeRegistry.Button.defaultBackground?.({ label: "", variant: "secondary" })).toBe("secondary");
  });
});

describe("Table (FR-008a)", () => {
  const table = (over: Record<string, unknown> = {}) => ({
    table: { v: 1, caption: "Ramais", header: ["Setor", "Ramal"], rows: [], rowHeaders: false, ...over },
  });
  const cell = (text = "x") => ({ text });

  it("até 8 colunas e 100 linhas, cada linha com o número de colunas", () => {
    expect(ok("Table", table())).toBe(true);
    expect(ok("Table", table({ header: Array(8).fill("c") }))).toBe(true);
    expect(ok("Table", table({ header: Array(9).fill("c") }))).toBe(false);
    expect(ok("Table", table({ header: [] }))).toBe(false);
    expect(ok("Table", table({ rows: Array.from({ length: 100 }, () => [cell(), cell()]) }))).toBe(true);
    expect(ok("Table", table({ rows: Array.from({ length: 101 }, () => [cell(), cell()]) }))).toBe(false);
    expect(ok("Table", table({ rows: [[cell()]] }))).toBe(false);
  });

  it("células só com texto e um link", () => {
    expect(
      ok("Table", table({ rows: [[cell(), { text: "y", link: { kind: "tel", number: "1234" } }]] })),
    ).toBe(true);
    expect(ok("Table", table({ rows: [[cell("a\nb"), cell()]] }))).toBe(false);
    expect(ok("Table", table({ rows: [[cell("x".repeat(501)), cell()]] }))).toBe(false);
    expect(ok("Table", table({ rows: [[{ text: "x", html: "<b>" }, cell()]] }))).toBe(false);
    expect(
      ok("Table", table({ rows: [[{ text: "x", link: { kind: "url", href: "data:x" } }, cell()]] })),
    ).toBe(false);
    expect(ok("Table", table({ caption: "x".repeat(201) }))).toBe(false);
    expect(ok("Table", table({ v: 2 }))).toBe(false);
  });

  it("rowHeaders tem padrão false", () => {
    const r = parse("Table", { table: { v: 1, caption: "c", header: ["a"], rows: [] } });
    expect(r.success && (r.data as { table: { rowHeaders: boolean } }).table.rowHeaders).toBe(false);
  });

  it("legenda obrigatória ao publicar", () => {
    const p = table({ caption: "" }) as never;
    expect(nodeRegistry.Table.incomplete(p)).toEqual([
      { field: "props.table.caption", message: "Escreva a legenda da tabela." },
    ]);
  });
});

describe("LinkBar, SiteLogo e FooterContacts", () => {
  it("LinkBar: até 20 itens; ao publicar, 1–20 com rótulo e link", () => {
    const item = { label: "RH", link: { kind: "page", pageId: 1 } };
    expect(ok("LinkBar", { items: Array(20).fill(item) })).toBe(true);
    expect(ok("LinkBar", { items: Array(21).fill(item) })).toBe(false);
    expect(nodeRegistry.LinkBar.incomplete({ items: [] }).length).toBe(1);
    expect(nodeRegistry.LinkBar.incomplete({ items: [{ label: "" }] }).map((i) => i.field)).toEqual([
      "props.items[0].label",
      "props.items[0].link",
    ]);
  });

  it("SiteLogo: padrões e texto só com o nome", () => {
    const r = parse("SiteLogo", { size: "sm" });
    expect(r.success && r.data).toEqual({ showName: true, size: "sm", linkHome: true });
    expect(nodeRegistry.SiteLogo.textBearing({ showName: false, size: "sm", linkHome: true })).toBe(false);
    expect(ok("SiteLogo", { size: "xl" })).toBe(false);
  });

  it("FooterContacts: endereço com quebra de linha, telefones e e-mails válidos", () => {
    const base = { phones: [], emails: [] };
    expect(ok("FooterContacts", { ...base, address: "Rua A\nCentro" })).toBe(true);
    expect(ok("FooterContacts", { ...base, hours: "8h\n18h" })).toBe(false);
    expect(ok("FooterContacts", { ...base, phones: [{ label: "x", number: "abc" }] })).toBe(false);
    expect(ok("FooterContacts", { ...base, emails: [{ label: "x", address: "y" }] })).toBe(false);
    expect(ok("FooterContacts", { ...base, phones: Array(11).fill({ label: "x", number: "1234" }) })).toBe(
      false,
    );
    expect(nodeRegistry.FooterContacts.textBearing(base)).toBe(false);
  });
});

describe("contêineres", () => {
  it("Section: layouts e opções fechadas", () => {
    expect(ok("Section", { layout: "2-1", width: "full", gap: "0" })).toBe(true);
    expect(ok("Section", { layout: "2-2", width: "full", gap: "0" })).toBe(false);
    expect(ok("Section", { layout: "1", width: "wide", gap: "0" })).toBe(false);
    expect(ok("Section", { layout: "1", width: "full", gap: "5" })).toBe(false);
    expect(ok("Section", { layout: "1", width: "full", gap: "0", label: "x".repeat(81) })).toBe(false);
  });

  it("Grid: colunas por tamanho de tela", () => {
    const g = (columns: unknown) => ({ columns, gap: "4" });
    expect(ok("Grid", g({ desktop: 4, tablet: 3, mobile: 2 }))).toBe(true);
    expect(ok("Grid", g({ desktop: 5, tablet: 3, mobile: 2 }))).toBe(false);
    expect(ok("Grid", g({ desktop: 4, tablet: 4, mobile: 2 }))).toBe(false);
    expect(ok("Grid", g({ desktop: 4, tablet: 3, mobile: 3 }))).toBe(false);
  });

  it("Column não tem props", () => {
    expect(ok("Column", {})).toBe(true);
    expect(ok("Column", { width: 1 })).toBe(false);
  });
});

describe("textos e links seguros nos blocos", () => {
  it("cabeçalho da tabela até 120, sem controles, e texto normalizado em NFC", () => {
    const t = (over: Record<string, unknown>) => ({
      table: { v: 1, caption: "c", header: ["a"], rows: [], rowHeaders: false, ...over },
    });
    expect(ok("Table", t({ header: ["x".repeat(121)] }))).toBe(false);
    expect(ok("Table", t({ caption: "a\u0000b" }))).toBe(false);
    expect(ok("Table", t({ rows: [[{ text: "a‮b" }]] }))).toBe(false);
    const r = parse("Table", t({ caption: "Café" }));
    expect(r.success && (r.data as { table: { caption: string } }).table.caption).toBe("Café");
  });

  it("links perigosos são recusados em Image e LinkBar", () => {
    const img = { imageId: 1, alt: "a", decorative: false, size: "md" };
    expect(ok("Image", { ...img, link: { kind: "url", href: "javascript:alert(1)" } })).toBe(false);
    expect(ok("LinkBar", { items: [{ label: "x", link: { kind: "url", href: "vbscript:x" } }] })).toBe(false);
    expect(ok("LinkBar", { title: "x".repeat(81), items: [] })).toBe(false);
  });

  it("Text: props fechadas e texto vazio fica incompleto", () => {
    const def = nodeRegistry.Text;
    expect(ok("Text", { ...def.defaultProps(), align: "center" })).toBe(false);
    expect(def.incomplete(def.defaultProps()).map((i) => i.field)).toEqual(["props.content"]);
  });

  it("FooterContacts: rótulos até 40 e listas fechadas", () => {
    const base = { phones: [], emails: [] };
    expect(ok("FooterContacts", { ...base, phones: [{ label: "x".repeat(41), number: "1234" }] })).toBe(
      false,
    );
    expect(ok("FooterContacts", { ...base, emails: [{ label: "x", address: "a@b.gov.br", extra: 1 }] })).toBe(
      false,
    );
    expect(
      ok("FooterContacts", { ...base, emails: Array(11).fill({ label: "x", address: "a@b.gov.br" }) }),
    ).toBe(false);
  });
});

describe("Directory (FR-028)", () => {
  const base = { kinds: ["department"], categoryIds: [] };
  it("tipos da lista fechada, até 100 categorias e textos até 80", () => {
    expect(ok("Directory", base)).toBe(true);
    expect(ok("Directory", { ...base, kinds: ["system"] })).toBe(true);
    expect(ok("Directory", { ...base, kinds: ["department", "system"] })).toBe(true);
    for (const kinds of [[], ["system", "department"], ["department", "department"], ["area"], "system"])
      expect(ok("Directory", { ...base, kinds }), JSON.stringify(kinds)).toBe(false);
    expect(ok("Directory", { ...base, categoryIds: Array(100).fill(1) })).toBe(true);
    expect(ok("Directory", { ...base, categoryIds: Array(101).fill(1) })).toBe(false);
    for (const id of [0, -1, 1.5, "1"]) expect(ok("Directory", { ...base, categoryIds: [id] })).toBe(false);
    expect(ok("Directory", { ...base, title: "x".repeat(81) })).toBe(false);
    expect(ok("Directory", { ...base, searchPlaceholder: "x".repeat(81) })).toBe(false);
    expect(ok("Directory", { ...base, items: [] })).toBe(false);
  });
});
