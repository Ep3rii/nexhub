import { describe, expect, it } from "vitest";
import {
  checkStructure,
  countNodes,
  DOC_LIMITS,
  type DocNode,
  docImageIds,
  docLinks,
  emptyDoc,
  utf8ByteLength,
  validateDoc,
  walkDoc,
} from "./doc.ts";
import { allowedIn, NODE_TYPES, nodeRegistry } from "./nodes/index.ts";
import { STACK_NEVER_MESSAGE } from "./nodes/section.ts";

// T022: documento, lugares permitidos, limites da FR-012 e validação em dois níveis (R5).

/** Nó "cru" (como chega no corpo da requisição): aceita tipos e campos inválidos de propósito. */
type RawNode = { id: string; type: string; props: unknown; children?: RawNode[]; [key: string]: unknown };

let seq = 0;
const nid = () => `n${String(++seq).padStart(9, "0")}`;
const text = (s = "Olá"): RawNode => ({
  id: nid(),
  type: "Text",
  props: { content: { v: 1, blocks: s ? [{ t: "p", c: [{ t: "text", text: s }] }] : [] } },
});
const column = (children: RawNode[] = []): RawNode => ({ id: nid(), type: "Column", props: {}, children });
const section = (layout: string, cols: RawNode[][], extra: Record<string, unknown> = {}): RawNode => ({
  id: nid(),
  type: "Section",
  props: { layout, width: "contained", gap: "4", ...extra },
  children: cols.map((c) => column(c)),
});
const grid = (children: RawNode[]): RawNode => ({
  id: nid(),
  type: "Grid",
  props: { columns: { desktop: 3, tablet: 2, mobile: 1 }, gap: "4" },
  children,
});
const doc = (nodes: RawNode[], scope = "page") => {
  const types: Record<string, number> = {};
  walkDoc({ nodes: nodes as unknown as DocNode[] }, (n) => {
    types[n.type] = 1;
  });
  return { format: 1, scope, types, nodes };
};

describe("validateDoc — estrutura", () => {
  it("aceita um documento válido e normaliza `types`", () => {
    const d = doc([section("1-2", [[text()], [text(), grid([text()])]]), text()]);
    const r = validateDoc({ ...d, types: { ...d.types, Image: 1 } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.doc.types).toEqual({ Section: 1, Column: 1, Grid: 1, Text: 1 });
      expect(r.warnings).toEqual([]);
    }
    expect(validateDoc(emptyDoc("page")).ok).toBe(true);
  });

  it("recusa tipo desconhecido, campos extras e chaves proibidas (FR-011)", () => {
    const cases: unknown[] = [
      doc([{ id: nid(), type: "Script", props: {} }]),
      doc([{ ...text(), extra: 1 }]),
      doc([{ ...text(), props: { content: { v: 1, blocks: [] }, html: "<b>" } }]),
      { ...doc([text()]), extra: true },
      JSON.parse(
        `{"format":1,"scope":"page","types":{"Text":1},"nodes":[{"id":"abcdefgh","type":"Text","props":{"content":{"v":1,"blocks":[]}},"__proto__":{"x":1}}]}`,
      ),
      { ...doc([text()]), format: 2 },
      { ...doc([text()]), scope: "home" },
      { ...doc([text()]), types: { Text: 1, Nope: 1 } },
      { ...doc([text()]), types: { Text: 0 } },
      { ...doc([text()]), nodes: {} },
      doc([{ id: "AB", type: "Text", props: { content: { v: 1, blocks: [] } } }]),
      doc([{ ...text(), props: "x" }]),
      doc([{ ...text(), children: [] }]),
      doc([{ ...text(), style: { css: "x" } }]),
      doc([{ ...text(), responsive: { hide: { mobile: true, tablet: true, desktop: true } } }]),
      null,
      [],
    ];
    for (const c of cases) {
      const r = validateDoc(c);
      expect(r.ok, JSON.stringify(c)?.slice(0, 120)).toBe(false);
      if (!r.ok) expect(r.reason).toBe("content_invalid");
    }
  });

  it("recusa ids repetidos", () => {
    const t = text();
    const r = validateDoc(doc([t, { ...text(), id: t.id }]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fields[0]).toMatchObject({ path: "nodes[1]", field: "id" });
  });

  it("confere a versão de cada tipo usado (FR-013)", () => {
    const d = doc([text()]);
    const newer = validateDoc({ ...d, types: { Text: 2 } });
    expect(newer.ok).toBe(false);
    if (!newer.ok) expect(newer.fields[0]?.message).toMatch(/mais nova/);
    expect(validateDoc({ ...d, types: {} }).ok).toBe(false);
  });

  it("dá o caminho do nó inválido", () => {
    const bad = { id: nid(), type: "Image", props: { imageId: 1, alt: "x", decorative: false, size: "xxl" } };
    const r = validateDoc(doc([text(), section("1-1", [[], [text(), bad]])]));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("content_invalid");
      expect(r.fields[0]).toMatchObject({ path: "nodes[1].children[1].children[1]", field: "props.size" });
    }
  });
});

describe("lugares permitidos", () => {
  it("Column só como filho direto de Section, e Section só aceita Column", () => {
    expect(validateDoc(doc([column([text()])])).ok).toBe(false);
    const sec = section("1", [[text()]]);
    sec.children = [text()];
    expect(validateDoc(doc([sec])).ok).toBe(false);
    expect(validateDoc(doc([grid([column()])])).ok).toBe(false);
  });

  it("seção precisa ter exatamente as colunas do layout", () => {
    expect(validateDoc(doc([section("1-2-1", [[], []])])).ok).toBe(false);
    expect(validateDoc(doc([section("1-2-1", [[], [], []])])).ok).toBe(true);
  });

  it("cabeçalho e rodapé só aceitam os blocos da FR-025", () => {
    const logo = { id: nid(), type: "SiteLogo", props: { showName: true, size: "md", linkHome: true } };
    const bar = { id: nid(), type: "LinkBar", props: { items: [] } };
    const contacts = { id: nid(), type: "FooterContacts", props: { phones: [], emails: [] } };
    const button = { id: nid(), type: "Button", props: { label: "x", variant: "primary" } };
    expect(validateDoc(doc([section("1-1", [[logo], [bar]])], "header")).ok).toBe(true);
    expect(validateDoc(doc([text(), contacts], "footer")).ok).toBe(true);
    expect(validateDoc(doc([contacts], "header")).ok).toBe(false);
    expect(validateDoc(doc([button], "header")).ok).toBe(false);
    expect(validateDoc(doc([section("1", [[button]])], "footer")).ok).toBe(false);
    expect(validateDoc(doc([grid([text()])], "header")).ok).toBe(false);
    expect(validateDoc(doc([contacts], "page")).ok).toBe(true);
  });

  it("seção salva tem exatamente uma Section na raiz (`section_root`)", () => {
    expect(validateDoc(doc([section("1", [[text()]])], "section")).ok).toBe(true);
    for (const nodes of [[], [text()], [section("1", [[]]), section("1", [[]])]]) {
      const r = validateDoc(doc(nodes, "section"));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("section_root");
    }
  });

  it("`allowedIn` segue a tabela de lugares do contrato", () => {
    // [raiz de página, raiz de cabeçalho, raiz de rodapé, coluna/grade em página, coluna em cabeçalho, coluna em rodapé]
    const table: Record<string, boolean[]> = {
      Section: [true, true, true, true, true, true],
      Column: [false, false, false, false, false, false],
      Grid: [true, false, false, true, false, false],
      Text: [true, true, true, true, true, true],
      Image: [true, false, false, true, false, false],
      Button: [true, false, false, true, false, false],
      Table: [true, false, false, true, false, false],
      LinkBar: [true, true, true, true, true, true],
      SiteLogo: [true, true, true, true, true, true],
      FooterContacts: [true, false, true, true, false, true],
      Directory: [true, false, false, true, false, false],
    };
    for (const t of NODE_TYPES) {
      const got = [
        allowedIn(t, "root", "page"),
        allowedIn(t, "root", "header"),
        allowedIn(t, "root", "footer"),
        allowedIn(t, "Column", "page") && allowedIn(t, "Grid", "page"),
        allowedIn(t, "Column", "header"),
        allowedIn(t, "Column", "footer"),
      ];
      expect(got, t).toEqual(table[t]);
      expect(allowedIn(t, "Section", "page"), t).toBe(t === "Column");
      // seção salva segue as regras do corpo de página
      expect(allowedIn(t, "root", "section"), t).toBe(allowedIn(t, "root", "page"));
    }
  });

  it("confere o escopo esperado pela rota", () => {
    expect(validateDoc(doc([text()], "header"), { scope: "page" }).ok).toBe(false);
  });

  it('`stackOn: "never"` só em layouts de até 2 colunas (FR-010b)', () => {
    expect(validateDoc(doc([section("1-1", [[], []], { stackOn: "never" })])).ok).toBe(true);
    const r = validateDoc(doc([section("1-1-1", [[], [], []], { stackOn: "never" })]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fields[0]).toMatchObject({ field: "props.stackOn", message: STACK_NEVER_MESSAGE });
    expect(validateDoc(doc([section("1-1", [[], []], { mobileOrder: [1, 0] })])).ok).toBe(true);
    expect(validateDoc(doc([section("1-1", [[], []], { mobileOrder: [1, 1] })])).ok).toBe(false);
  });
});

describe("limites da FR-012 (`content_limits`)", () => {
  it("200 nós, sem contar Column", () => {
    const at = doc([section("1", [Array.from({ length: 199 }, () => text())])]);
    const r = validateDoc(at);
    expect(r.ok).toBe(true);
    expect(countNodes(at.nodes as unknown as DocNode[])).toBe(DOC_LIMITS.nodes);
    const over = validateDoc(doc([section("1", [Array.from({ length: 200 }, () => text())])]));
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toBe("content_limits");
  });

  it("4 níveis de aninhamento", () => {
    const four = doc([section("1", [[grid([section("1", [[text()]])])]])]);
    expect(validateDoc(four).ok).toBe(true); // Text no nível 4
    const five = doc([section("1", [[grid([section("1", [[grid([text()])]])])]])]);
    const r = validateDoc(five);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("content_limits");
      expect(r.fields[0]?.message).toMatch(/nível 5/);
    }
  });

  it("48 filhos numa Grid", () => {
    expect(validateDoc(doc([grid(Array.from({ length: 48 }, () => text()))])).ok).toBe(true);
    const r = validateDoc(doc([grid(Array.from({ length: 49 }, () => text()))]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("content_limits");
  });

  it("1 MiB de JSON", () => {
    const big = "x".repeat(5000);
    const blocks = Array.from({ length: 4 }, () => ({ t: "p", c: [{ t: "text", text: big }] }));
    const nodes = Array.from({ length: 60 }, () => ({
      id: nid(),
      type: "Text",
      props: { content: { v: 1, blocks } },
    }));
    const r = validateDoc(doc(nodes));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("content_limits");
      expect(r.fields[0]?.message).toMatch(/1\.048\.576/);
    }
  });

  it("conta bytes UTF-8 como o `Buffer.byteLength` do servidor", () => {
    const nodeBuffer = (globalThis as unknown as { Buffer: { byteLength(s: string, e: string): number } })
      .Buffer;
    for (const s of ["", "abc", "ação", "€", "😀", "a\ud800b", "\udc00", "x\ud83d", "Serviços 😀 gerais"])
      expect(utf8ByteLength(s), JSON.stringify(s)).toBe(nodeBuffer.byteLength(s, "utf8"));
  });

  it("limites têm prioridade sobre conteúdo inválido", () => {
    const bad = { id: nid(), type: "Nope", props: {} };
    const d = doc([bad, grid(Array.from({ length: 49 }, () => text()))]);
    const r = validateDoc({ ...d, types: { Grid: 1, Text: 1 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("content_limits");
  });
});

describe("dois níveis: rascunho e publicação (R5)", () => {
  const image = (props: Record<string, unknown>) => ({
    id: nid(),
    type: "Image",
    props: { imageId: null, alt: "", decorative: false, size: "md", ...props },
  });

  it("obrigatórios vazios: aviso no rascunho, erro na publicação", () => {
    const d = doc([text(""), image({})]);
    const draft = validateDoc(d);
    expect(draft.ok).toBe(true);
    if (draft.ok)
      expect(draft.warnings.map((w) => [w.path, w.field, w.kind])).toEqual([
        ["nodes[0]", "props.content", "incomplete"],
        ["nodes[1]", "props.imageId", "incomplete"],
        ["nodes[1]", "props.alt", "incomplete"],
      ]);
    const pub = validateDoc(d, { level: "publish" });
    expect(pub.ok).toBe(false);
    if (!pub.ok) {
      expect(pub.reason).toBe("content_invalid");
      expect(pub.fields.map((f) => f.message)).toContain(
        "Informe o texto alternativo ou marque a imagem como decorativa.",
      );
    }
  });

  it("imagem inexistente: `image_missing` no rascunho, erro na publicação", () => {
    const d = doc([
      image({ imageId: 9, alt: "Foto" }),
      {
        ...text(),
        style: {
          bg: {
            image: {
              imageId: 8,
              fit: "cover",
              position: "center",
              overlay: { color: { token: "black" }, opacity: 75 },
            },
          },
        },
      },
    ]);
    const exists = (id: number) => id === 8;
    const draft = validateDoc(d, { imageExists: exists });
    expect(draft.ok && draft.warnings).toEqual([
      {
        path: "nodes[0]",
        field: "props.imageId",
        kind: "image_missing",
        message: "Imagem não encontrada; escolha outra.",
      },
    ]);
    const pub = validateDoc(d, { level: "publish", imageExists: exists });
    expect(pub.ok).toBe(false);
    expect(validateDoc(d, { level: "publish", imageExists: () => true }).ok).toBe(true);
  });

  it("decorativa exige texto alternativo vazio (FR-015)", () => {
    expect(validateDoc(doc([image({ imageId: 1, decorative: true, alt: "x" })])).ok).toBe(false);
    expect(validateDoc(doc([image({ imageId: 1, decorative: true })]), { level: "publish" }).ok).toBe(true);
  });
});

describe("estrutura e percursos", () => {
  it("checkStructure ignora props e confere lugares e limites", () => {
    const d = doc([{ ...text(), props: { anything: true } }]) as never;
    expect(checkStructure(d).ok).toBe(true);
    expect(checkStructure(doc([column()]) as never).ok).toBe(false);
  });

  it("coleta imagens e links", () => {
    const d = doc([
      { id: nid(), type: "Image", props: { imageId: 4, alt: "a", decorative: false, size: "md" } },
      { ...text(), style: { bg: { image: { imageId: 5, fit: "cover", position: "top" } } } },
      {
        id: nid(),
        type: "Button",
        props: { label: "x", variant: "primary", link: { kind: "page", pageId: 2 } },
      },
    ]);
    expect(docImageIds(d as never)).toEqual([4, 5]);
    expect(docLinks(d as never)).toEqual([{ path: "nodes[2]", link: { kind: "page", pageId: 2 } }]);
  });

  it("todos os tipos do registro estão na tabela de lugares", () => {
    expect(NODE_TYPES).toEqual([
      "Section",
      "Column",
      "Grid",
      "Text",
      "Image",
      "Button",
      "Table",
      "LinkBar",
      "SiteLogo",
      "FooterContacts",
      "Directory",
    ]);
    for (const t of NODE_TYPES) expect(nodeRegistry[t].version).toBe(1);
  });
});
