import { describe, expect, it } from "vitest";
import { type DocNode, validateDoc, walkDoc } from "./doc.ts";
import { V1_FIXTURES } from "./fixtures/index.ts";
import {
  checkMigrations,
  type MigratableNode,
  type MigrationRegistry,
  migrateDoc,
  nodeMigrations,
} from "./migrations.ts";
import { NODE_TYPES, type NodeType } from "./nodes/index.ts";

// T027: migrações de formato aplicadas ao ler (FR-013; contracts/blocks.md, "Versões de formato e
// migrações"). As migrações de exemplo abaixo existem só neste teste: no registro real todos os
// tipos estão na versão 1.

/** Exemplo só de teste: o `Button` v2 renomeia `label` para `text`. */
const buttonV2 = {
  from: 1,
  to: 2,
  up: (n: MigratableNode): MigratableNode => {
    const { label, ...rest } = n.props;
    return { ...n, props: { ...rest, text: label } };
  },
};
/** Exemplo só de teste: o `Button` v3 guarda a variante dentro de `look`. */
const buttonV3 = {
  from: 2,
  to: 3,
  up: (n: MigratableNode): MigratableNode => {
    const { variant, ...rest } = n.props;
    return { ...n, props: { ...rest, look: { variant } } };
  },
};
const TEST_MIGRATIONS: MigrationRegistry = { Button: [buttonV2] };
const TEST_VERSIONS = { Button: 2 };

type RawDoc = { format: 1; scope: string; types: Record<string, number>; nodes: DocNode[] };
const fixture = (t: NodeType) => JSON.parse(JSON.stringify(V1_FIXTURES[t])) as RawDoc;

const typesIn = (doc: RawDoc) => {
  const seen = new Set<string>();
  walkDoc(doc, (n) => seen.add(n.type));
  return seen;
};

describe("documentos v1 (fixtures)", () => {
  it("há um documento v1 para cada tipo registrado", () => {
    expect(Object.keys(V1_FIXTURES).sort()).toEqual([...NODE_TYPES].sort());
    for (const t of NODE_TYPES) expect(typesIn(fixture(t)).has(t)).toBe(true);
  });

  it.each(NODE_TYPES)("o documento v1 de %s é válido e não muda com o registro real", (t) => {
    const doc = fixture(t);
    const before = JSON.stringify(doc);
    const r = migrateDoc(doc);
    expect(r).toEqual({ ok: true, doc, changed: false, omitted: [] });
    if (r.ok) expect(r.doc).toBe(doc);
    expect(JSON.stringify(doc)).toBe(before);
    const v = validateDoc(doc);
    expect(v.ok, JSON.stringify(v)).toBe(true);
    if (v.ok) expect(v.doc).toEqual(doc);
  });
});

describe("registro de migrações", () => {
  it("o registro real está coerente com as versões do nodeRegistry", () => {
    expect(checkMigrations(nodeMigrations)).toEqual([]);
  });

  it("aponta passos faltando, repetidos, fora de sequência e tipo desconhecido", () => {
    expect(checkMigrations(TEST_MIGRATIONS, TEST_VERSIONS)).toEqual([]);
    expect(checkMigrations({ Button: [buttonV2, buttonV3] }, { Button: 3 })).toEqual([]);
    expect(checkMigrations({}, { Button: 2 })).toEqual(["Button: 0 passos da versão 1 (esperado 1)."]);
    expect(checkMigrations({ Button: [buttonV2, buttonV2] }, { Button: 2 })).toHaveLength(1);
    expect(checkMigrations({ Button: [{ ...buttonV2, to: 3 }] }, { Button: 3 }).length).toBeGreaterThan(0);
    expect(checkMigrations({ Button: [buttonV2] })).toEqual([
      "Button: passo inválido 1 → 2 (versão atual 1).",
    ]);
    expect(checkMigrations({ Nada: [] } as unknown as MigrationRegistry)).toEqual([
      "Migrações para um tipo desconhecido: Nada.",
    ]);
  });
});

describe("migrateDoc com uma migração de exemplo", () => {
  it("converte os nós do tipo, atualiza `types` e preserva id, posição, estilo e os outros tipos", () => {
    const doc = fixture("Grid");
    const before = JSON.stringify(doc);
    const r = migrateDoc(doc, { migrations: TEST_MIGRATIONS, versions: TEST_VERSIONS });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.changed).toBe(true);
    expect(r.omitted).toEqual([]);
    const out = r.doc as RawDoc;
    expect(out.types).toEqual({ Grid: 1, Button: 2 });
    const grid = out.nodes[0] as DocNode;
    expect(grid.id).toBe("grd1a2b3c4d");
    expect(grid.props).toEqual(doc.nodes[0]?.props);
    expect(grid.children?.map((c) => c.id)).toEqual(["gbt1a2b3c4d", "gbt2a2b3c4d", "gbt3a2b3c4d"]);
    expect(grid.children?.[0]?.props).toEqual({
      text: "Protocolo",
      link: { kind: "page", pageId: 2 },
      variant: "primary",
    });
    // a leitura não altera o documento gravado
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("mantém style e responsive e é determinística", () => {
    const doc = fixture("Button");
    const opts = { migrations: TEST_MIGRATIONS, versions: TEST_VERSIONS };
    const a = migrateDoc(doc, opts);
    const b = migrateDoc(fixture("Button"), opts);
    expect(a).toEqual(b);
    if (!a.ok) throw new Error("falhou");
    const first = (a.doc as RawDoc).nodes[0] as DocNode;
    expect(first.style).toEqual({ margin: { top: "4" } });
    expect(first.responsive).toEqual({ hide: { desktop: true } });
    expect(first.props).toEqual({
      text: "Saiba mais",
      link: { kind: "page", pageId: 2 },
      variant: "primary",
    });
  });

  it("aplica as migrações em sequência até a versão atual", () => {
    const r = migrateDoc(fixture("Button"), {
      migrations: { Button: [buttonV3, buttonV2] },
      versions: { Button: 3 },
    });
    if (!r.ok) throw new Error("falhou");
    const out = r.doc as RawDoc;
    expect(out.types).toEqual({ Button: 3 });
    expect(out.nodes[1]?.props).toEqual({
      text: "Portal externo",
      link: { kind: "url", href: "https://exemplo.gov.br" },
      look: { variant: "secondary" },
    });
  });

  it("parte da versão gravada: um documento já na v2 só recebe o passo 2 → 3", () => {
    const doc = fixture("Button");
    doc.types.Button = 2;
    for (const n of doc.nodes) {
      const { label, ...rest } = n.props;
      n.props = { ...rest, text: label };
    }
    const r = migrateDoc(doc, { migrations: { Button: [buttonV2, buttonV3] }, versions: { Button: 3 } });
    if (!r.ok) throw new Error("falhou");
    expect((r.doc as RawDoc).nodes[0]?.props).toEqual({
      text: "Saiba mais",
      link: { kind: "page", pageId: 2 },
      look: { variant: "primary" },
    });
  });

  it("a migração não muda id, tipo, filhos nem posição, mesmo se tentar", () => {
    const hostile: MigrationRegistry = {
      Grid: [
        {
          from: 1,
          to: 2,
          up: (n) =>
            ({ ...n, id: "outro1234", type: "Text", children: [], props: { ...n.props, gap: "8" } }) as never,
        },
      ],
    };
    const r = migrateDoc(fixture("Grid"), { migrations: hostile, versions: { Grid: 2 } });
    if (!r.ok) throw new Error("falhou");
    const grid = (r.doc as RawDoc).nodes[0] as DocNode;
    expect(grid.id).toBe("grd1a2b3c4d");
    expect(grid.type).toBe("Grid");
    expect(grid.children).toHaveLength(3);
    expect(grid.props.gap).toBe("8");
  });

  it("a migração recebe uma cópia: alterar a entrada não afeta o documento lido", () => {
    const mutating: MigrationRegistry = {
      Button: [
        {
          from: 1,
          to: 2,
          up: (n) => {
            n.props.label = "alterado";
            if (n.style) delete (n.style as Record<string, unknown>).margin;
            return n;
          },
        },
      ],
    };
    const doc = fixture("Button");
    const before = JSON.stringify(doc);
    migrateDoc(doc, { migrations: mutating, versions: { Button: 2 } });
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("migra nós aninhados em seções e colunas", () => {
    const r = migrateDoc(fixture("Section"), {
      migrations: {
        Text: [{ from: 1, to: 2, up: (n) => ({ ...n, props: { body: n.props.content } }) }],
      },
      versions: { Text: 2 },
    });
    if (!r.ok) throw new Error("falhou");
    const out = r.doc as RawDoc;
    expect(out.types).toEqual({ Section: 1, Column: 1, Text: 2 });
    const texts: DocNode[] = [];
    walkDoc(out, (n) => n.type === "Text" && texts.push(n));
    expect(texts.map((t) => Object.keys(t.props))).toEqual([["body"], ["body"]]);
  });

  it("passo faltando na cadeia vira content_invalid com o caminho do nó", () => {
    const r = migrateDoc(fixture("Button"), { migrations: {}, versions: { Button: 2 } });
    expect(r).toEqual({
      ok: false,
      reason: "content_invalid",
      newer: [],
      fields: [{ path: "nodes[0]", message: "Não há conversão do bloco Botão da versão 1 para a 2." }],
    });
  });

  it("saída malformada da migração vira content_invalid", () => {
    const r = migrateDoc(fixture("Button"), {
      migrations: { Button: [{ from: 1, to: 2, up: () => ({ props: null }) as never }] },
      versions: { Button: 2 },
    });
    expect(r.ok).toBe(false);
  });
});

describe("versão maior que a conhecida (backup de instalação mais nova)", () => {
  const newerDoc = () => {
    const doc = fixture("Section");
    doc.types.Text = 5;
    return doc;
  };

  it("edição: recusada com content_invalid e mensagem", () => {
    const r = migrateDoc(newerDoc());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("content_invalid");
    expect(r.newer).toEqual([{ type: "Text", version: 5, known: 1 }]);
    expect(r.fields[0]?.field).toBe("types.Text");
    expect(r.fields[0]?.message).toContain("versão mais nova (5)");
  });

  it("exibição: os nós desse tipo são omitidos e o restante segue", () => {
    const doc = newerDoc();
    const before = JSON.stringify(doc);
    const r = migrateDoc(doc, { mode: "display" });
    if (!r.ok) throw new Error("falhou");
    expect(r.changed).toBe(true);
    expect(r.omitted).toEqual([{ type: "Text", version: 5, known: 1 }]);
    const out = r.doc as RawDoc;
    expect(out.types).toEqual({ Section: 1, Column: 1 });
    expect(typesIn(out).has("Text")).toBe(false);
    expect(out.nodes[0]?.children?.map((c) => c.children)).toEqual([[], []]);
    expect(validateDoc(out).ok).toBe(true);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("o validateDoc também recusa o documento sem migrar", () => {
    expect(validateDoc(newerDoc()).ok).toBe(false);
  });
});

describe("entrada malformada", () => {
  it.each([
    null,
    "texto",
    [],
    { format: 1, scope: "page", nodes: [] },
    { format: 1, scope: "page", types: {}, nodes: "x" },
  ])("volta como está para o validateDoc recusar: %j", (input) => {
    expect(migrateDoc(input)).toEqual({ ok: true, doc: input, changed: false, omitted: [] });
  });

  it("`__proto__` no documento não polui protótipos e continua recusado pelo validateDoc", () => {
    const doc = JSON.parse(
      '{"format":1,"scope":"page","types":{"Button":1,"__proto__":{"x":1}},"nodes":[{"id":"btn1a2b3c4d","type":"Button","props":{"label":"a","variant":"primary","__proto__":{"y":1}}}],"__proto__":{"z":1}}',
    );
    const r = migrateDoc(doc, { migrations: TEST_MIGRATIONS, versions: TEST_VERSIONS });
    if (!r.ok) throw new Error("falhou");
    expect(
      ({} as Record<string, unknown>).x ??
        ({} as Record<string, unknown>).y ??
        ({} as Record<string, unknown>).z,
    ).toBeUndefined();
    expect(Object.hasOwn(r.doc as object, "__proto__")).toBe(true);
    expect(validateDoc(r.doc).ok).toBe(false);
  });

  it("versões inválidas e tipos desconhecidos em `types` são ignorados (o validateDoc recusa)", () => {
    const doc = { format: 1, scope: "page", types: { Button: 0, Nada: 9, Text: 1.5 }, nodes: [] };
    expect(migrateDoc(doc)).toEqual({ ok: true, doc, changed: false, omitted: [] });
  });

  it("aninhamento absurdo não estoura a pilha", () => {
    let node: Record<string, unknown> = {
      id: "folha12345",
      type: "Button",
      props: { label: "x", variant: "primary" },
    };
    for (let i = 0; i < 5_000; i++)
      node = { id: `c${i}`.padEnd(8, "0"), type: "Column", props: {}, children: [node] };
    const doc = { format: 1, scope: "page", types: { Button: 1 }, nodes: [node] };
    const r = migrateDoc(doc, { migrations: TEST_MIGRATIONS, versions: TEST_VERSIONS });
    expect(r.ok).toBe(true);
  });
});
