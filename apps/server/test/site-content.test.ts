import { describe, expect, it } from "vitest";
import { createLogger, type Logger } from "../src/core/log/index.ts";
import { createSiteContent } from "../src/modules/site/content.ts";
import { caseDoc, HOSTILE_CASES, loadDoc, readDocText, SERVED_HOSTILE_FILE } from "./fixtures/docs/index.ts";

/**
 * T037: conteúdo fora da lista fechada (US1-6, FR-010b, FR-011, FR-012, FR-014, FR-047; SC-007;
 * research R5; quickstart, cenário 7). Escrito antes de `content.ts` (T038) e define o contrato
 * que ele cumpre:
 *
 * - `createSiteContent({ log })` devolve o serviço de conteúdo do `site` (outras dependências,
 *   como o tema publicado e a existência de imagens, são opcionais e têm padrão).
 * - `validateDraft(doc, { scope })` e `validatePublish(doc, { scope })` → `{ ok: true, doc,
 *   warnings }` ou `{ ok: false, reason, fields: [{ path, field?, message }] }` (síncronos ou
 *   `Promise`; uma recusa lançada como erro com `reason` e `fields` também é aceita).
 * - `registerBlockValidator(type, fn)`: `fn(node, { path, scope, level })` devolve `null`/
 *   `undefined` (aceito), uma mensagem, ou uma lista `{ field?, message }` (pode ser `async`).
 * - `readForDisplay(raw, { kind, id })`: lê o texto cru gravado no banco, migra, revalida, retira
 *   os nós inválidos, descarta só os valores de estilo inválidos e registra um aviso por nó no
 *   log com **apenas** `kind`, `id`, `path` e `reason` (Constituição V).
 */

type Field = { path: string; field?: string; message?: string };
type Outcome =
  | { ok: true; doc: { nodes: unknown[] }; warnings: Array<{ path: string; kind: string; field?: string }> }
  | { ok: false; reason: string; fields: Field[] };

/** Normaliza o resultado: devolvido ou lançado (erro com `reason`/`fields`). */
async function outcome(run: () => unknown): Promise<Outcome> {
  try {
    return (await run()) as Outcome;
  } catch (err) {
    const e = err as { reason?: unknown; fields?: unknown };
    if (typeof e?.reason !== "string") throw err;
    const fields = Array.isArray(e.fields)
      ? (e.fields as Field[])
      : Object.keys((e.fields as Record<string, string> | undefined) ?? {}).map((path) => ({ path }));
    return { ok: false, reason: e.reason, fields };
  }
}

/**
 * O caminho aponta para o nó esperado: igual, ou um campo dele (ex.: `nodes[0].props.__proto__`),
 * nunca um filho (`nodes[0].children[1]` é outro nó).
 */
function pointsTo(f: Field, path: string): boolean {
  if (f.path === path) return true;
  if (path === "") return false;
  const rest = f.path.startsWith(`${path}.`) ? f.path.slice(path.length + 1) : null;
  return rest !== null && !rest.startsWith("children");
}

function captureLog(): { log: Logger; lines: string[] } {
  const lines: string[] = [];
  const log = createLogger({ level: "debug", stdout: false, sink: (line) => lines.push(line) });
  return { log, lines };
}

const text = (s: string) => ({ v: 1, blocks: s ? [{ t: "p", c: [{ t: "text", text: s }] }] : [] });

/** Seção 1-1 com um texto na coluna 1 e uma tabela na coluna 2. */
function sectionWithTable(caption: string) {
  return {
    format: 1,
    scope: "page",
    types: { Section: 1, Column: 1, Text: 1, Table: 1 },
    nodes: [
      {
        id: "sec1a2b3c4d",
        type: "Section",
        props: { layout: "1-1", width: "contained", gap: "4", stackOn: "mobile" },
        children: [
          {
            id: "col1a2b3c4d",
            type: "Column",
            props: {},
            children: [{ id: "txt1a2b3c4d", type: "Text", props: { content: text("Ramais") } }],
          },
          {
            id: "col2a2b3c4d",
            type: "Column",
            props: {},
            children: [
              {
                id: "tbl1a2b3c4d",
                type: "Table",
                props: {
                  table: {
                    v: 1,
                    caption,
                    header: ["Setor", "Ramal"],
                    rows: [[{ text: "RH" }, { text: "201" }]],
                    rowHeaders: false,
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("site: documentos hostis (SC-007)", () => {
  for (const level of ["draft", "publish"] as const) {
    describe(level === "draft" ? "gravação do rascunho" : "publicação", () => {
      it.each(HOSTILE_CASES.map((c) => [c.name, c] as const))(
        "%s → código e caminho exatos",
        async (_n, c) => {
          const { log } = captureLog();
          const content = createSiteContent({ log });
          const doc = caseDoc(c);
          const r = await outcome(() =>
            level === "draft"
              ? content.validateDraft(doc, { scope: "page" })
              : content.validatePublish(doc, { scope: "page" }),
          );
          // `__proto__`/`constructor` nunca poluem o protótipo, nem depois da validação
          expect(({} as Record<string, unknown>).polluted).toBeUndefined();
          expect(r.ok).toBe(false);
          if (r.ok) return;
          expect(r.reason).toBe(c.reason);
          expect(r.fields.length).toBeGreaterThan(0);
          expect(
            r.fields.some((f) => pointsTo(f, c.path)),
            `caminho ${JSON.stringify(c.path)} em ${JSON.stringify(r.fields.map((f) => f.path))}`,
          ).toBe(true);
        },
      );
    });
  }

  it("a chave __proto__ do arquivo chega como chave própria (o caso testa o que diz testar)", () => {
    const doc = loadDoc("proto.json") as { nodes: Array<{ props: object }> };
    expect(Object.hasOwn(doc.nodes[0]?.props ?? {}, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("um documento válido passa nos dois níveis", async () => {
    const content = createSiteContent({ log: captureLog().log });
    for (const run of [content.validateDraft, content.validatePublish]) {
      const r = await outcome(() => run.call(content, sectionWithTable("Ramais"), { scope: "page" }));
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
  });
});

describe("site: obrigatórios vazios (research R5, R25)", () => {
  const incomplete = {
    format: 1,
    scope: "page",
    types: { Text: 1, Button: 1 },
    nodes: [
      { id: "txt1a2b3c4d", type: "Text", props: { content: text("") } },
      { id: "btn1a2b3c4d", type: "Button", props: { label: "", variant: "primary" } },
    ],
  };

  it("o rascunho aceita obrigatório vazio com aviso `incomplete` no caminho do nó", async () => {
    const content = createSiteContent({ log: captureLog().log });
    const r = await outcome(() => content.validateDraft(incomplete, { scope: "page" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const warned = r.warnings.filter((w) => w.kind === "incomplete").map((w) => w.path);
    expect(warned).toContain("nodes[0]");
    expect(warned).toContain("nodes[1]");
  });

  it("a publicação recusa com `content_invalid` e o caminho de cada nó", async () => {
    const content = createSiteContent({ log: captureLog().log });
    const r = await outcome(() => content.validatePublish(incomplete, { scope: "page" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("content_invalid");
    expect(r.fields.some((f) => pointsTo(f, "nodes[0]"))).toBe(true);
    expect(r.fields.some((f) => pointsTo(f, "nodes[1]"))).toBe(true);
  });
});

describe("site: registerBlockValidator (FR-014)", () => {
  const TABLE_PATH = "nodes[0].children[1].children[0]";

  function withValidator() {
    const content = createSiteContent({ log: captureLog().log });
    const calls: Array<{ type: string; id: string; path: string }> = [];
    content.registerBlockValidator(
      "Table",
      (node: { id: string; type: string; props: unknown }, info: { path: string }) => {
        calls.push({ type: node.type, id: node.id, path: info.path });
        const caption = (node.props as { table: { caption: string } }).table.caption;
        return caption === "Proibida" ? "Legenda recusada pelo validador de teste." : null;
      },
    );
    return { content, calls };
  }

  it("é chamado só para o tipo registrado, com o caminho do nó", async () => {
    const { content, calls } = withValidator();
    const r = await outcome(() => content.validateDraft(sectionWithTable("Permitida"), { scope: "page" }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(calls).toEqual([{ type: "Table", id: "tbl1a2b3c4d", path: TABLE_PATH }]);
  });

  it.each(["draft", "publish"] as const)(
    "a recusa vira `content_invalid` com o caminho do nó (%s)",
    async (level) => {
      const { content, calls } = withValidator();
      const doc = sectionWithTable("Proibida");
      const r = await outcome(() =>
        level === "draft"
          ? content.validateDraft(doc, { scope: "page" })
          : content.validatePublish(doc, { scope: "page" }),
      );
      expect(calls.length).toBeGreaterThan(0);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.reason).toBe("content_invalid");
      expect(r.fields.some((f) => pointsTo(f, TABLE_PATH))).toBe(true);
    },
  );
});

describe("site: exibição de versão gravada direto no banco (FR-047, research R5)", () => {
  /** Valores recusados e conteúdo do documento que nunca podem ir para o log. */
  const FORBIDDEN_IN_LOG = [
    "red;}body{x:y",
    "9999px",
    "SEGREDO",
    "javascript:",
    "<script>",
    "Html",
    "valor-recusado",
    "Conteúdo público visível",
    "Segundo texto válido",
    "Rótulo confidencial",
  ];
  const ALLOWED_KEYS = new Set(["at", "level", "msg", "module", "kind", "id", "path", "reason"]);

  async function serve() {
    const { log, lines } = captureLog();
    const content = createSiteContent({ log });
    // texto cru, como está na coluna `doc` de `site_page_versions`
    const doc = (await content.readForDisplay(readDocText(SERVED_HOSTILE_FILE), {
      kind: "page",
      id: 42,
    })) as {
      nodes: Array<{ id: string; type: string; style?: Record<string, unknown> }>;
    };
    return { doc, lines };
  }

  it("retira os nós inválidos e descarta só os valores de estilo inválidos", async () => {
    const { doc } = await serve();
    expect(doc.nodes.map((n) => n.id)).toEqual(["txt1a2b3c4d", "txt2a2b3c4d"]);
    const style = doc.nodes[0]?.style ?? {};
    expect(style.bg).toBeUndefined();
    expect(style.radius).toBeUndefined();
    expect(style.padding).toEqual({ y: "4" });
    expect(JSON.stringify(doc)).not.toContain("red;}body{x:y");
    expect(JSON.stringify(doc)).not.toContain("javascript:");
    expect(JSON.stringify(doc)).not.toContain("SEGREDO");
  });

  it("o aviso no log traz só tipo do documento, id, caminho do nó e código do motivo", async () => {
    const { lines } = await serve();
    const warns = lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((e) => e.level === "warn");
    expect(warns.length).toBeGreaterThan(0);
    expect(new Set(warns.map((w) => w.path))).toEqual(new Set(["nodes[0]", "nodes[1]", "nodes[2]"]));
    for (const w of warns) {
      expect(w.kind).toBe("page");
      expect(w.id).toBe(42);
      expect(w.reason).toBe("content_invalid");
      for (const key of Object.keys(w))
        expect(ALLOWED_KEYS.has(key), `chave inesperada no log: ${key}`).toBe(true);
    }
    for (const line of lines)
      for (const bad of FORBIDDEN_IN_LOG)
        expect(line.includes(bad), `o log contém ${JSON.stringify(bad)}`).toBe(false);
  });
});
