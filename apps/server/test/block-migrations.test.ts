import type { Doc } from "@nexhub/shared/site/doc";
import { V1_FIXTURES } from "@nexhub/shared/site/fixtures/index";
import type { MigratableNode, MigrationRegistry } from "@nexhub/shared/site/migrations";
import { NODE_TYPES, type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { afterEach, describe, expect, it, vi } from "vitest";
import { siteInternals } from "../src/modules/site/index.ts";
import { createTestApp, type TestApp, type TestSession } from "./helpers/app.ts";

/**
 * T060: migrações de formato dos blocos no servidor (FR-013; contracts/blocks.md, "Versões de
 * formato e migrações"; quickstart, cenário 47). Os documentos v1 reais de
 * `packages/shared/src/site/fixtures/` ficam gravados no banco (rascunho e versão publicada) e
 * depois o Nexhub "é atualizado": o `Button` passa para a versão 2, com uma migração de exemplo
 * que só existe neste teste.
 *
 * - A leitura (painel e exibição pública) devolve o documento migrado, sem regravar
 *   `site_pages.draft_doc` nem `site_page_versions.doc`.
 * - A regravação no formato novo só acontece no `PUT /site/pages/:id/draft` seguinte; as versões
 *   publicadas nunca mudam.
 * - Sem perda: o HTML do `renderDoc` (o mesmo renderizador do site e do canvas) é idêntico antes
 *   e depois da migração.
 *
 * A exibição pública é conferida pelo `content.readForDisplay` da versão publicada, o mesmo
 * caminho que o `GET /public/pages/:slug` (T104, US2) usa; a chamada HTTP entra com a rota.
 */

/**
 * Migração de exemplo, só de teste: o `Button` v2 grava o telefone dos links `tel` só com dígitos
 * e `+` (o `href` já era montado assim). Continua válida no esquema atual e é exibida igual (sem
 * perda). `vi.hoisted`: o `vi.mock` abaixo sobe para o topo do arquivo junto com ela.
 */
const { TEST_MIGRATIONS } = vi.hoisted(() => {
  const buttonV2 = {
    from: 1,
    to: 2,
    up: (n: MigratableNode): MigratableNode => {
      const link = n.props.link as { kind?: unknown; number?: unknown } | undefined;
      if (link?.kind !== "tel" || typeof link.number !== "string") return n;
      return {
        ...n,
        props: { ...n.props, link: { kind: "tel", number: link.number.replace(/[^+0-9]/g, "") } },
      };
    },
  };
  return { TEST_MIGRATIONS: { Button: [buttonV2] } as MigrationRegistry };
});

/** O registro real não tem migrações (tudo na v1): o servidor passa a usar a de exemplo. */
vi.mock("@nexhub/shared/site/migrations", async (importOriginal) => {
  const real = await importOriginal<typeof import("@nexhub/shared/site/migrations")>();
  return {
    ...real,
    migrateDoc: (input: unknown, opts: Parameters<typeof real.migrateDoc>[1] = {}) =>
      real.migrateDoc(input, { migrations: TEST_MIGRATIONS, ...opts }),
  };
});

/** "Atualiza" o Nexhub: a versão atual do `Button` passa a 2 (desfeito depois de cada teste). */
const buttonDef = nodeRegistry.Button as { version: number };
const upgrade = () => {
  buttonDef.version = 2;
};
afterEach(() => {
  buttonDef.version = 1;
});

// O renderizador é do `web` (React, TSX): ele e o `react-dom/server` são importados em tempo de
// execução, para o `tsc` do servidor não percorrer o código nem os tipos do navegador.
interface RenderModule {
  renderDoc(doc: unknown, ctx: { siteName: string }): unknown;
}
interface ReactDomServer {
  renderToStaticMarkup(element: unknown): string;
}
const RENDER_DOC = new URL("../../web/src/site/render/renderDoc.tsx", import.meta.url).href;
const REACT_DOM_SERVER = "react-dom/server";
async function renderHtml(doc: unknown): Promise<string> {
  const { renderDoc } = (await import(/* @vite-ignore */ RENDER_DOC)) as RenderModule;
  const { renderToStaticMarkup } = (await import(/* @vite-ignore */ REACT_DOM_SERVER)) as ReactDomServer;
  return renderToStaticMarkup(renderDoc(doc, { siteName: "Nexhub" }));
}

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
type RawDoc = { types: Record<string, number>; nodes: Array<{ type: string; props: unknown }> };

/** Documentos v1 de página (os de cabeçalho e rodapé são globais, US3). */
const PAGE_FIXTURES = NODE_TYPES.filter((t) => (V1_FIXTURES[t] as { scope: string }).scope === "page");
const WITH_BUTTON: NodeType[] = PAGE_FIXTURES.filter((t) =>
  JSON.stringify(V1_FIXTURES[t]).includes('"Button"'),
);

interface Stored {
  t: TestApp;
  admin: TestSession;
  pageId: number;
  versionId: number;
  /** Texto cru gravado (rascunho e versão publicada). */
  raw: string;
}

/** Grava o documento v1 como rascunho e versão publicada, como uma instalação antiga deixaria. */
async function storeV1(type: NodeType): Promise<Stored> {
  const t = await createTestApp();
  const admin = t.loginAs(await t.createUser({ role: "admin" }));
  const { repo } = siteInternals(t.ctx);
  const raw = JSON.stringify(V1_FIXTURES[type]);
  const now = t.ctx.clock().toISOString();
  const pageId = repo.insertPage(
    {
      slug: `fixture-${type.toLowerCase()}`,
      ownerId: admin.user.id,
      areaId: null,
      title: `Fixture ${type}`,
      loginOnly: false,
      doc: raw,
      createdFromTemplate: null,
    },
    admin.user.id,
    now,
    [],
  );
  const published = repo.publishPage(pageId, { version: 1, draftRev: 1 }, admin.user.id, now, []);
  if (!published.ok) throw new Error(`publicação da fixture falhou (${published.reason})`);
  const versionId = repo.pageVersions(pageId).map((v) => repo.pageVersion(pageId, v.number))[0]?.id;
  if (versionId === undefined) throw new Error("versão publicada ausente");
  return { t, admin, pageId, versionId, raw };
}

const storedDraft = (s: Stored) =>
  (
    s.t.db.get().prepare("SELECT draft_doc FROM site_pages WHERE id = ?").get(s.pageId) as {
      draft_doc: string;
    }
  ).draft_doc;
const storedVersions = (s: Stored) =>
  (
    s.t.db
      .get()
      .prepare("SELECT doc FROM site_page_versions WHERE page_id = ? ORDER BY number")
      .all(s.pageId) as {
      doc: string;
    }[]
  ).map((r) => r.doc);

async function editorRead(s: Stored): Promise<Json> {
  const res = await s.t.request("GET", `/site/pages/${s.pageId}`, { session: s.admin });
  expect(res.status).toBe(200);
  return (await res.json()) as Json;
}

const displayRead = (s: Stored): Doc =>
  siteInternals(s.t.ctx).content.readForDisplay(
    (
      s.t.db.get().prepare("SELECT doc FROM site_page_versions WHERE id = ?").get(s.versionId) as {
        doc: string;
      }
    ).doc,
    { kind: "page", id: s.versionId, scope: "page" },
  );

/**
 * Documento resolvido de volta ao formato gravado, como o editor faz antes de salvar: tira o
 * `slug`/`home` dos links `page` e o `image` das imagens (contracts/blocks.md, "Documento resolvido").
 */
function unresolve(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unresolve);
  if (typeof value !== "object" || value === null) return value;
  const o = value as Record<string, unknown>;
  if (o.kind === "unavailable") throw new Error("link indisponível: a fixture precisa do destino publicado");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "image" && Object.hasOwn(o, "imageId")) continue;
    if ((k === "slug" || k === "home") && o.kind === "page") continue;
    out[k] = unresolve(v);
  }
  return out;
}

const buttonsOf = (doc: RawDoc): unknown[] => {
  const out: unknown[] = [];
  const walk = (nodes: Array<{ type: string; props: unknown; children?: unknown }>) => {
    for (const n of nodes) {
      if (n.type === "Button") out.push(n.props);
      if (Array.isArray(n.children)) walk(n.children as typeof nodes);
    }
  };
  walk(doc.nodes);
  return out;
};

/** Props dos botões depois da migração de exemplo (telefone só com dígitos e `+`). */
const migratedButtons = (doc: RawDoc): unknown[] =>
  buttonsOf(doc).map((p) => {
    const props = p as { link?: { kind: string; number?: string } };
    return props.link?.kind === "tel"
      ? { ...props, link: { kind: "tel", number: props.link.number?.replace(/[^+0-9]/g, "") } }
      : props;
  });

describe("migrações de bloco no servidor (T060, FR-013, quickstart 47)", () => {
  it("há documentos v1 de página com Button para exercitar a migração", () => {
    expect(WITH_BUTTON).toEqual(expect.arrayContaining(["Button", "Grid"]));
  });

  it.each(WITH_BUTTON)(
    "%s v1: leitura migrada no painel e na exibição, sem regravar e sem perda",
    async (type) => {
      const s = await storeV1(type);
      // antes da atualização: referência do que o painel e o site exibem
      const editorBefore = await editorRead(s);
      const displayBefore = displayRead(s);
      expect(editorBefore.draft.doc.types.Button).toBe(1);
      const htmlEditorBefore = await renderHtml(editorBefore.draft.doc);
      const htmlDisplayBefore = await renderHtml(displayBefore);

      upgrade();

      // painel: documento convertido para o editor (formato atual)
      const editor = await editorRead(s);
      const doc = editor.draft.doc as RawDoc;
      expect(doc.types.Button).toBe(2);
      expect(buttonsOf(doc)).toEqual(migratedButtons(editorBefore.draft.doc));
      expect(editor.draft.rev).toBe(1);

      // exibição (o que `GET /public/pages/:slug` serve): documento migrado
      const display = displayRead(s) as unknown as RawDoc;
      expect(display.types.Button).toBe(2);
      expect(buttonsOf(display)).toEqual(migratedButtons(displayBefore as unknown as RawDoc));

      // a leitura não regravou nada
      expect(storedDraft(s)).toBe(s.raw);
      expect(storedVersions(s)).toEqual([s.raw]);

      // sem perda: o HTML exibido é idêntico ao do original
      expect(await renderHtml(editor.draft.doc)).toBe(htmlEditorBefore);
      expect(await renderHtml(display)).toBe(htmlDisplayBefore);
    },
  );

  it("a regravação no formato novo só acontece no PUT …/draft seguinte; as versões publicadas não mudam", async () => {
    // a página da fixture é a 2 (a semente tem só a inicial): os links `page` dela apontam para
    // ela mesma, publicada, e saem resolvidos com o `slug`
    const s = await storeV1("Grid");
    const htmlBefore = await renderHtml(displayRead(s));
    upgrade();
    const editor = await editorRead(s);
    // ler de novo não grava
    await editorRead(s);
    expect(storedDraft(s)).toBe(s.raw);

    const res = await s.t.request("PUT", `/site/pages/${s.pageId}/draft`, {
      session: s.admin,
      body: {
        title: editor.draft.title,
        loginOnly: false,
        doc: unresolve(editor.draft.doc),
        version: editor.version,
      },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = JSON.parse(storedDraft(s)) as RawDoc;
    expect(saved.types).toEqual({ Grid: 1, Button: 2 });
    expect(buttonsOf(saved)).toContainEqual(
      expect.objectContaining({ label: "Central", link: { kind: "tel", number: "6133334444" } }),
    );
    // a versão publicada continua no formato v1, byte a byte
    expect(storedVersions(s)).toEqual([s.raw]);
    // e continua exibida migrada, igual ao rascunho regravado
    expect(await renderHtml(displayRead(s))).toBe(htmlBefore);
    expect(JSON.stringify(unresolve((await editorRead(s)).draft.doc))).toBe(storedDraft(s));
  });

  it("documentos v1 sem Button não mudam com a atualização", async () => {
    for (const type of PAGE_FIXTURES.filter((t) => !WITH_BUTTON.includes(t))) {
      const s = await storeV1(type);
      const before = await editorRead(s);
      upgrade();
      const after = await editorRead(s);
      expect(after.draft.doc, type).toEqual(before.draft.doc);
      expect(storedDraft(s)).toBe(s.raw);
      buttonDef.version = 1;
    }
  });
});
